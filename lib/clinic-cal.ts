import { prepareBookingReview, prepareMoveReview } from './clinic-review';
import { availableSlots, dayFormatter, slot, checkReplacementSlot } from './clinic-slots';
import { claimClinicChange, releaseClinicChange, replaceVisit } from './clinic-replacement';
import { prepareVisitEdit, prepareCancellation, discardChanges, currentReview, editSnapshot, canAccessVisit, hasUnresolvedWrite, replacementEmailVerified } from './clinic-edit';
import { voiceSearch, clarifyChoice, conflictsWithSpeech, reviseTentativeOffer, voiceActionConflict } from './clinic-voice';
import { clinicWorkspaceSnapshot, narrowVoiceOpening } from './clinic-workspace';
import { BOOKING_QUESTION, spokenWords, matchesClinicReview, needsConsentClarification, type ClinicReviewFacts } from './clinic-consent';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { calConfig, calRequest, CalError, createCalVisit, listOwnCalBookings, savedReason, savedDetailsMatch, ownedCalBooking, record, type CalBooking } from './cal-provider';
import { withClinicState } from './clinic-store';
import { formatSlot, fitsClinicHours, CLINIC_TIME_ZONE, CLINIC_AVAILABILITY_WINDOW_DAYS, CLINIC_CAL_MAX_SEARCH_DAYS, type Appointment, type Slot, type SlotSearch, type ClinicDepartment, type VisitType } from './clinic-schedule';
import { getVerifiedClinicEmail, type ClinicContact } from './clinic-identity';
import { containsWebAddress, normalizeVisitReason } from './clinic-intake';
import { MAX_WORKSPACE_SLOTS, OFFER_LIFETIME_MS, summarizeClinicAvailability, type ClinicAvailability } from './clinic-availability';

export type StoredAppointment = {
  uid: string;
  email: string;
  appointment: Appointment;
  notesRecorded?: boolean;
  createdHere: boolean;
};

export type VisitDetails = Pick<Appointment, 'department' | 'visitType' | 'reasonForVisit'>;
export type Replacement = {
  original: StoredAppointment;
  target: Slot;
  contact: ClinicContact;
  details: VisitDetails;
  replacementUid?: string;
  cancelling?: 'original' | 'replacement';
};
export type Operation = {
  id: string;
  reviewId?: string;
  replyTurn?: number;
  kind: 'book' | 'reschedule' | 'cancel' | 'update';
  slotId?: string;
  reference?: string;
  status: 'pending' | 'uncertain' | 'complete';
  result?: CalResult;
  startedAt: number;
  bookingDetails?: VisitDetails;
  replacement?: Replacement;
  originalUid?: string;
};
export type CalResult = {
  status: string;
  selectedSlot?: Slot;
  appointment?: Appointment;
  appointments?: Appointment[];
  options?: Slot[];
  matches?: boolean;
  message?: string;
  readBack?: string;
  reviewId?: string;
  availability?: ClinicAvailability;
};
export type VisitReview = {
  move?: { reference: string; originalSlotId: string };
  cancel?: { reference: string; originalSlotId: string };
  edit?: Replacement;
  id?: string;
  preparedAt?: number;
  slotId: string;
  readBack: string;
  facts?: ClinicReviewFacts;
  reasonForVisit?: string;
  heardReply?: string;
  decision?: { reply: string; confirmed: boolean };
  approved: boolean;
};
export type CalCallState = {
  appointments: Record<string, StoredAppointment>;
  selected?: string;
  changingAppointment?: boolean;
  foundReferences?: string[];
  offer?: {
    search: SlotSearch;
    options: Slot[];
    expires: number;
    truncated?: boolean;
    requiresExplicitTime?: boolean;
    previousReference?: string;
    review?: VisitReview;
    // An unbooked correction retains the requested details, never the old consent.
    supersededReviewId?: string;
    reasonForVisit?: string;
  };
  operation?: Operation;
  editing?: boolean;
  draftReason?: string;
};
const initial = (): CalCallState => ({ appointments: {} });
function appointmentWeekday(value: Slot) {
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: CLINIC_TIME_ZONE }).format(new Date(value.startsAt)).toLowerCase();
}
function appointment(booking: CalBooking, department: ClinicDepartment, visitType: VisitType, reference = 'APPT-' + randomUUID().slice(0, 8).toUpperCase()): Appointment {
  if (!['accepted', 'pending', 'cancelled'].includes(booking.status)) throw new CalError(502);
  return { ...slot(booking.start, booking.end, department), reference, visitType, patientName: booking.attendees[0].name,
    reasonForVisit: savedReason(booking, department, visitType), bookedAt: Date.now(), provider: 'cal', status: booking.status === 'accepted' ? 'booked' : booking.status === 'cancelled' ? 'cancelled' : 'pending',
    intakeRecorded: ['adult', 'pediatrics'].includes(String(booking.metadata?.clinicDepartment)) && ['general_consultation', 'follow_up'].includes(String(booking.metadata?.clinicVisitType)),
    timeZone: CLINIC_TIME_ZONE, location: booking.location || 'Agora Demo Clinic — fictional location' };
}
function safeFailure(error: unknown): CalResult {
  if (error instanceof CalError && error.uncertain) return { status: 'outcome_unknown', message: 'The calendar may have saved the request. Check its status; do not submit another booking.' };
  return { status: 'provider_unavailable', message: 'The calendar service could not complete the request. No success is confirmed.' };
}
function writeFailure(error: unknown): CalResult {
  return error instanceof CalError && !error.uncertain && error.status < 500
    ? safeFailure(error) : safeFailure(new CalError(503, true));
}
async function storeBooking(session: string, booking: CalBooking, department: ClinicDepartment, visitType: VisitType, reference: string | undefined, update: { operationId: string } | { refresh: StoredAppointment }) {
  return withClinicState(session, state => {
    const cal = state.call.cal ??= initial();
    const operationId = 'operationId' in update ? update.operationId : undefined;
    if (operationId && cal.operation?.id !== operationId) throw new CalError(409, true);
    const edit = operationId && cal.operation?.kind === 'update' ? cal.operation.replacement : undefined;
    if (edit && state.call.contact?.email === edit.original.email && booking.attendees[0].email === edit.contact.email) {
      if (edit.contact.email !== edit.original.email) {
        state.call.identity = state.call.replacementIdentity;
        delete state.call.replacementIdentity;
        delete cal.foundReferences;
        cal.appointments = {};
      }
      state.call.contact = edit.contact;
    }
    if (state.call.contact?.email !== booking.attendees[0].email) throw new CalError(409, true);
    const item = appointment(booking, department, visitType, reference);
    let invalidateOffer = true;
    if ('refresh' in update) {
      const previous = update.refresh;
      if (hasUnresolvedWrite(cal)) throw new CalError(409, true);
      const grant = state.call.identity?.grant;
      if (!previous.createdHere && (grant?.email !== previous.email || grant.expiresAt <= Date.now())) throw new CalError(403);
      if (cal.selected !== reference || !isDeepStrictEqual(cal.appointments[item.reference], previous)) throw new CalError(409);
      // A read of the same visit must preserve the replacement offer and any search in flight.
      invalidateOffer = booking.uid !== previous.uid || item.id !== previous.appointment.id
        || item.endsAt !== previous.appointment.endsAt || item.status !== previous.appointment.status
        || item.reasonForVisit !== previous.appointment.reasonForVisit
        || item.patientName !== previous.appointment.patientName || item.visitType !== previous.appointment.visitType
        || item.department !== previous.appointment.department;
    }
    cal.appointments[item.reference] = { uid: booking.uid, email: booking.attendees[0].email, appointment: item, notesRecorded: savedDetailsMatch(booking, { department, visitType, reasonForVisit: normalizeVisitReason(booking.metadata?.clinicReasonForVisit) || undefined }), createdHere: !!edit || (cal.appointments[item.reference]?.createdHere ?? (!!operationId && cal.operation?.kind === 'book')) };
    cal.selected = item.reference;
    if (invalidateOffer) {
      delete cal.editing;
      delete cal.draftReason;
      delete cal.offer;
      delete state.call.slotChoice;
      state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
    }
    return item;
  });
}
async function current(session: string, reference?: string) {
  const verified = await getVerifiedClinicEmail(session);
  return withClinicState(session, state => {
    const cal = state.call.cal;
    const selectedReference = reference ?? cal?.selected;
    const selected = selectedReference ? cal?.appointments[selectedReference] : undefined;
    return selected && (selected.createdHere || selected.email === verified) ? selected : undefined;
  });
}
async function finish(session: string, id: string, result: CalResult) {
  try {
    const releasedUid = await withClinicState(session, state => {
      const cal = state.call.cal;
      const operation = cal?.operation;
      if (!cal || operation?.id !== id || operation.status === 'complete') return;
      if (['rescheduled', 'awaiting_confirmation', 'cancelled', 'updated'].includes(result.status) || operation.kind === 'update') {
        delete cal.changingAppointment;
      }
      operation.status = result.status === 'outcome_unknown' ? 'uncertain' : 'complete';
      operation.result = result;
      if (operation.status === 'complete') {
        delete operation.replacement;
        return operation.originalUid;
      }
    });
    if (releasedUid) await releaseClinicChange(releasedUid, id);
    return result;
  } catch {
    return { status: 'outcome_unknown', message: 'The calendar result could not be recorded. Check the original request before taking further action.' };
  }
}
function normalizedSearch(body: Record<string, unknown>): SlotSearch | null {
  const input = body.input === undefined ? body : record(body.input);
  const { department, visitType, date = '', period = 'any', preferredTime = '', avoidTimes = [] } = input;
  if (!['adult', 'pediatrics'].includes(String(department)) || !['general_consultation', 'follow_up'].includes(String(visitType)) ||
      typeof date !== 'string' || (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) ||
      !['any', 'morning', 'afternoon'].includes(String(period)) || typeof preferredTime !== 'string' ||
      (preferredTime && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(preferredTime)) || !Array.isArray(avoidTimes) || avoidTimes.length > 24 ||
      !avoidTimes.every(v => typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v))) return null;
  if (date && (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) return null;
  return { department: department as ClinicDepartment, visitType: visitType as VisitType, date, period: String(period), preferredTime, avoidTimes };
}
async function search(session: string, body: Record<string, unknown>, originalReference?: string, expectedRequest?: number): Promise<CalResult> {
  const requested = normalizedSearch(body);
  if (!requested) return { status: 'invalid_request', message: 'Choose a supported visit and valid date/time preferences.' };
  const now = Date.now();
  const request = await withClinicState(session, state => {
    const cal = state.call.cal;
    const facts = state.call.preferences;
    const voice = body.audience === 'voice' || originalReference !== undefined;
    if (hasUnresolvedWrite(cal)) return null;
    let search = requested;
    if (facts && voice) {
      const original = cal?.selected ? cal.appointments[cal.selected]?.appointment : undefined;
      if ((!original || original.status === 'cancelled') && facts.visitType !== search.visitType) return 'visit_required' as const;
      const resolved = voiceSearch(requested, facts, cal?.offer?.options ?? []);
      if (!resolved) return 'choice_required' as const;
      search = resolved;
    }
    const start = search.date ? Math.max(now, Date.parse(search.date + 'T00:00:00Z')) : now;
    if (!Number.isFinite(start) || start > now + CLINIC_CAL_MAX_SEARCH_DAYS * 86400000) return 'invalid_date' as const;
    if (expectedRequest !== undefined && state.call.availabilityRequest !== expectedRequest) return 'superseded' as const;
    if (originalReference && cal?.selected !== originalReference) return 'select_first' as const;
    if ((cal?.changingAppointment || cal?.foundReferences?.length) && !cal.selected) return 'select_first' as const;
    if (cal?.selected && cal.appointments[cal.selected]?.appointment.status !== 'cancelled') cal.changingAppointment = true;
    state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
    state.call.availabilityPending = state.call.availabilityRequest;
    if (cal) {
      delete cal.editing;
      // A failed lookup must not discard the caller's unsaved correction.
      if (!cal.offer?.supersededReviewId) delete cal.offer;
    }
    delete state.call.slotChoice;
    return { requestId: state.call.availabilityRequest, search, start, facts: voice ? facts : undefined };
  });
  if (request === 'superseded') return { status: 'search_superseded' };
  if (request === 'invalid_date') return { status: 'invalid_request', message: `Search within the next ${CLINIC_CAL_MAX_SEARCH_DAYS} days.` };
  if (request === 'visit_required') return { status: 'clarification_required', message: 'Confirm whether this is an initial or follow-up visit before searching. Keep the scheduling preference.' };
  if (request === 'choice_required') return clarifyChoice;
  if (request === 'select_first') return { status: 'clarification_required', message: 'Select the original appointment by its local date or weekday before searching replacement times.' };
  if (request === null) return { status: 'outcome_unknown', message: 'Check the original operation before searching for another time.' };
  const { requestId, search, start, facts } = request;
  try {
    const query = new URLSearchParams({ eventTypeId: String(calConfig().eventTypeId), start: new Date(start).toISOString(), end: new Date(start + CLINIC_AVAILABILITY_WINDOW_DAYS * 86400000).toISOString(), timeZone: CLINIC_TIME_ZONE, format: 'range' });
    const prior = await current(session);
    if (prior?.appointment.status !== 'cancelled' && prior?.uid) query.set('bookingUidToReschedule', prior.uid);
    const moving = prior && prior.appointment.status !== 'cancelled' ? prior.appointment : undefined;
    if (originalReference && moving?.reference !== originalReference) return { status: 'select_existing_appointment' };
    if (moving) {
      search.department = moving.department;
      search.visitType = moving.visitType;
    }
    const result = await calRequest('slots?' + query, { version: '2024-09-04' });
    const candidates = availableSlots(result.data, search.department, now, search.avoidTimes)
      .filter(slot => (!facts?.after || slot.time > facts.after) && (!facts?.before || slot.time < facts.before));
    const periodMatches = (s: Slot) => search.period === 'any' || (s.time < '12:00' ? search.period === 'morning' : search.period === 'afternoon');
    const matches = candidates.filter(s => (!search.date || s.date === search.date) && periodMatches(s) && (!search.preferredTime || s.time === search.preferredTime));
    const alternatives = candidates.filter(s => periodMatches(s) && (!moving || !search.date || s.date === search.date));
    const allOptions = matches.length ? matches : alternatives;
    const options = allOptions.slice(0, MAX_WORKSPACE_SLOTS);
    const truncated = allOptions.length > options.length;
    const saved = await withClinicState(session, state => {
      if (state.call.availabilityRequest !== requestId) return false;
      const cal = state.call.cal ??= initial();
      if (cal.operation && ['pending', 'uncertain'].includes(cal.operation.status)) return false;
      const stored = moving && cal.appointments[moving.reference];
      if (stored && !stored.createdHere) {
        const grant = state.call.identity?.grant;
        if (grant?.email !== stored.email || grant.expiresAt <= Date.now() || state.call.contact?.email !== stored.email) return { status: 'verification_required' };
      }
      if (moving && (cal.selected !== moving.reference || cal.appointments[moving.reference]?.appointment.id !== moving.id)) return false;
      cal.offer = { search, options, expires: Date.now() + OFFER_LIFETIME_MS, truncated,
        requiresExplicitTime: !matches.length && (allOptions.length > 1 || !!facts),
        reasonForVisit: moving ? undefined : cal.draftReason,
        previousReference: moving?.reference };
      delete state.call.slotChoice;
      if (!moving && body.audience === 'voice' && state.call.preferences && state.call.contact &&
        search.date && search.preferredTime && matches.length === 1) {
        const target = matches[0];
        state.call.slotChoice = target;
        const review = prepareBookingReview(cal.offer, target, state.call.contact.patientName, cal.draftReason);
        return { status: 'confirmation_required', options, matches: true, selectedSlot: target, reviewId: review.id,
          readBack: review.readBack, message: 'Available. Say only readBack, starting with the patient name, including the note and question. Wait.' };
      }
      if (moving && (originalReference || body.audience === 'voice') && search.date && search.preferredTime && matches.length === 1) {
        const target = matches[0];
        if (target.id === moving.id) return { status: 'already_scheduled', appointment: moving };
        const review = prepareMoveReview(cal.offer, moving, target);
        state.call.slotChoice = target;
        return { status: 'confirmation_required', reviewId: review.id, readBack: review.readBack, selectedSlot: target,
          message: 'The original is unchanged. Ask the returned question exactly. After consent submit this reviewId to respond_to_clinic_appointment_review.' };
      }
      return true;
    });
    if (!saved) return { status: 'search_superseded', message: 'A newer availability request or booking operation replaced this search. Do not describe the old result.' };
    if (typeof saved === 'object') return saved;
    if (moving && (originalReference || body.audience === 'voice') && search.date && search.preferredTime && !matches.length) {
      return { status: 'replacement_unavailable', appointment: moving, matches: false, options: options.slice(0, 3), availability: summarizeClinicAvailability(options, truncated),
        message: 'Your original appointment is unchanged. Ask for another time. Call prepare_clinic_reschedule again for the new choice, even if an example list omitted it.' };
    }
    let message;
    if (!matches.length) {
      message = options.length ? 'The requested time is unavailable. These are other returned Boston openings.' : 'No openings were returned. Ask for another date.';
    } else if (moving) {
      message = 'Keep the original appointment. Ask for an exact replacement, then call prepare_clinic_reschedule. No move has been made.';
    } else if (options.length > 1 && body.audience === 'voice') {
      message = 'Summarize the start times using spokenStartTimes. Ask which time the caller wants. Once they choose, use search_clinic_schedule with date and preferredTime to narrow the selection.';
    }
    return { status: 'available', message, options: body.audience === 'voice' && search.date && matches.length ? options : options.slice(0, 3),
      matches: matches.length > 0, availability: summarizeClinicAvailability(options, truncated) };
  } catch (error) {
    const superseded = await withClinicState(session, state => state.call.availabilityRequest !== requestId);
    if (superseded) return { status: 'search_superseded', message: 'A newer search replaced this request. Use its result.' };
    throw error;
  } finally {
    await withClinicState(session, state => {
      if (state.call.availabilityPending === requestId) delete state.call.availabilityPending;
    });
  }
}
async function book(session: string, body: Record<string, unknown>): Promise<CalResult> {
  if (typeof body.confirmed !== 'boolean' || typeof body.slotId !== 'string') return { status: 'confirmation_required' };
  const reasonForVisit = normalizeVisitReason(body.reasonForVisit);
  if (reasonForVisit === null || (reasonForVisit && containsWebAddress(reasonForVisit))) return { status: 'invalid_request', message: 'Give a short reason in words without a link, up to 240 characters, or leave it blank.' };
  const verified = await getVerifiedClinicEmail(session);
  const start = await withClinicState(session, state => {
    const cal = state.call.cal ??= initial();
    const contact = state.call.contact;
    if (!contact) return { result: { status: 'contact_required' } };
    if (typeof body.patientName !== 'string' || body.patientName.trim().replace(/\s+/g, ' ').toLowerCase() !== contact.patientName.toLowerCase()) return { result: { status: 'contact_mismatch', message: 'Use the contact entered before this call.' } };
    const operation = cal.operation;
    if (operation && ['pending', 'uncertain'].includes(operation.status)) {
      const sameRequest = operation.kind === 'book' && operation.slotId === body.slotId && operation.bookingDetails?.department === body.department
        && operation.bookingDetails?.visitType === body.visitType && operation.bookingDetails?.reasonForVisit === reasonForVisit;
      return { result: { status: sameRequest ? 'outcome_unknown' : 'booking_conflict' } };
    }
    if (state.call.slotChoice && state.call.slotChoice.id !== body.slotId) return { result: { status: 'selection_changed', message: 'The selected opening changed. Read the current selection and confirm it again.' } };
    const existing = cal.selected ? cal.appointments[cal.selected] : undefined;
    if (existing && !existing.createdHere && existing.email !== verified) return { result: { status: 'verification_required' } };
    if (cal.editing) return { result: { status: 'editing', message: 'Finish editing on screen first.' } };
    if (existing && existing.appointment.status !== 'cancelled') {
      const sameRequest = existing.appointment.id === body.slotId && existing.appointment.department === body.department
        && existing.appointment.visitType === body.visitType && existing.appointment.reasonForVisit === reasonForVisit;
      return { result: sameRequest ? { status: existing.appointment.status === 'pending' ? 'awaiting_confirmation' : 'already_booked', appointment: existing.appointment } : { status: 'booking_conflict' } };
    }
    if (cal.changingAppointment || (cal.foundReferences?.length && !cal.selected)) {
      return { result: { status: 'select_existing_appointment', message: 'Continue the change to the existing appointment. Do not create a new appointment.' } };
    }
    const offer = cal.offer;
    const voice = body.audience === 'voice';
    const choice = voice ? narrowVoiceOpening(state, body.slotId) : body.slotId;
    if (voice && !choice) return { result: clarifyChoice };
    const selected = offer?.options.find(s => s.id === choice);
    if (!offer || !selected || !fitsClinicHours(selected) || Date.parse(selected.startsAt) <= Date.now() || offer.expires < Date.now() || offer.search.department !== body.department || offer.search.visitType !== body.visitType) return { result: { status: 'search_again' } };
    if (body.reviewId !== undefined && (body.reviewId !== offer.review?.id || offer.review.slotId !== selected.id || offer.review.reasonForVisit !== reasonForVisit)) {
      return { result: { status: 'review_required' } };
    }
    if ((offer.requiresExplicitTime || (body.audience === 'voice' && offer.options.length > 1)) && state.call.slotChoice?.id !== selected.id) {
      return { result: { status: 'clarification_required', message: 'Several start times were returned. Ask the caller to click one, or search for their exact date and time before preparing the review.' } };
    }
    const note = voice ? cal.draftReason ?? reasonForVisit : reasonForVisit;
    const review = prepareBookingReview(offer, selected, contact.patientName, note);
    cal.draftReason = note;
    if (voice) state.call.slotChoice = selected;
    if (voice || !body.confirmed || !review.approved) {
      return { result: { status: 'confirmation_required', readBack: review.readBack, reviewId: review.id, message: 'Ask the returned booking question after reading the summary. On the next caller reply, call respond_to_clinic_appointment_review with this reviewId, the entire reply and its meaning.' } };
    }
    delete offer.review;
    const id = randomUUID();
    const bookingDetails = { department: offer.search.department, visitType: offer.search.visitType, reasonForVisit };
    cal.operation = { id, reviewId: review.id, kind: 'book', slotId: selected.id, status: 'pending', startedAt: Date.now(), bookingDetails };
    state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
    return { id, selected, contact, search: offer.search, bookingDetails };
  });
  if ('result' in start) return start.result!;
  try {
    const response = await createCalVisit(start.id, start.selected.startsAt, start.contact, start.bookingDetails);
    const saved = ownedCalBooking(response.data, start.contact.email);
    if (!saved || saved.start !== start.selected.startsAt && Date.parse(saved.start) !== Date.parse(start.selected.startsAt) || !savedDetailsMatch(saved, start.bookingDetails)) throw new CalError(502, true);
    const item = await storeBooking(session, saved, start.search.department, start.search.visitType, undefined, { operationId: start.id });
    return finish(session, start.id, { status: item.status === 'pending' ? 'awaiting_confirmation' : 'booked', appointment: item });
  } catch (error) {
    const result: CalResult = error instanceof CalError && !error.uncertain && [400, 409, 422].includes(error.status)
      ? { status: 'booking_rejected', message: 'The calendar did not accept this request. Recheck availability and appointment setup before trying again.' } : writeFailure(error);
    return finish(session, start.id, result);
  }
}
async function completeEdit(session: string, operation: Operation, recovering = false): Promise<CalResult> {
  const edit = operation.replacement;
  if (!edit) return { status: 'outcome_unknown' };
  try {
    if (!await claimClinicChange(edit.original.uid, operation.id)) {
      return finish(session, operation.id, { status: 'booking_conflict', message: 'Another change is in progress. Check the current appointment.' });
    }
    const result = await replaceVisit(session, operation, checkReplacementSlot, recovering);
    if (result.status !== 'updated') return finish(session, operation.id, result);
    const visit = await storeBooking(session, result.booking, edit.details.department, edit.details.visitType,
      edit.original.appointment.reference, { operationId: operation.id });
    return finish(session, operation.id, { status: 'updated', appointment: visit });
  } catch {
    return finish(session, operation.id, { status: 'outcome_unknown', message: 'Check the replacement before retrying.' });
  }
}

async function checkBooking(session: string, slotId?: string): Promise<CalResult> {
  const { operation, contact, review } = await withClinicState(session, state => ({
    operation: state.call.cal?.operation, contact: state.call.contact, review: state.call.cal?.offer?.review,
  }));
  if (operation?.kind === 'update' && operation.status !== 'complete') {
    if (!await current(session, operation.reference)) return { status: 'verification_required' };
    const recovery = await withClinicState(session, state => {
      const claim = state.call.cal?.operation;
      if (claim?.id !== operation.id || claim.status === 'complete') return;
      if (claim.status === 'pending' && Date.now() - claim.startedAt < 120000) return;
      claim.startedAt = Date.now();
      claim.status = 'pending';
      return claim;
    });
    return recovery ? completeEdit(session, recovery, true) : { status: 'outcome_unknown' };
  }
  if (review && (!slotId || review.slotId === slotId)) {
    return { status: 'review_required', message: 'This proposal is unconfirmed. Read the current appointment card and ask for explicit consent.' };
  }
  if (slotId && operation?.slotId !== slotId) {
    return { status: 'not_found', message: 'No submission was found for this time. Do not report a booking.' };
  }
  if (!operation) return showCurrent(session);
  if (operation.status === 'complete') {
    if (operation.kind !== 'book' && !await current(session, operation.reference)) return { status: 'verification_required' };
    return operation.result || { status: 'idle' };
  }
  if (!contact) return { status: 'contact_required' };
  // A GET can reconcile an ambiguous write. Never automatically repeat a create POST.
  if (operation.kind === 'book') {
    const candidates = (await listOwnCalBookings(contact.email)).filter(b => b.metadata?.clinicRequestId === operation.id);
    if (candidates.length !== 1) return { status: 'outcome_unknown', message: 'The original request is not yet confirmed. Do not submit another booking; retry status or contact staff.' };
    const candidate = ownedCalBooking((await calRequest('bookings/' + encodeURIComponent(candidates[0].uid))).data, contact.email);
    if (!candidate || candidate.metadata?.clinicRequestId !== operation.id || 'cal:' + new Date(candidate.start).toISOString() !== operation.slotId) return { status: 'outcome_unknown' };
    if (operation.bookingDetails && !savedDetailsMatch(candidate, operation.bookingDetails)) return { status: 'outcome_unknown', message: 'The appointment details are not yet confirmed. Check the original request or contact staff; do not submit another booking.' };
    const department = candidate.metadata?.clinicDepartment === 'pediatrics' ? 'pediatrics' : 'adult';
    const visitType = candidate.metadata?.clinicVisitType === 'follow_up' ? 'follow_up' : 'general_consultation';
    const item = await storeBooking(session, candidate, department, visitType, undefined, { operationId: operation.id });
    return finish(session, operation.id, { status: item.status === 'pending' ? 'awaiting_confirmation' : 'booked', appointment: item });
  }
  const selected = await current(session, operation.reference);
  if (!selected) return { status: 'outcome_unknown' };
  const response = await calRequest('bookings/' + encodeURIComponent(selected.uid));
  let booking = ownedCalBooking(response.data, selected.email);
  // Rescheduling can create a replacement UID; follow only after exact ownership checks.
  if (booking && operation.kind === 'reschedule' && typeof record(response.data).rescheduledToUid === 'string') {
    const uid = String(record(response.data).rescheduledToUid);
    if (/^[A-Za-z0-9_-]{1,200}$/.test(uid)) booking = ownedCalBooking((await calRequest('bookings/' + encodeURIComponent(uid))).data, selected.email);
  }
  if (!booking || (operation.kind === 'cancel' ? booking.status !== 'cancelled' : 'cal:' + new Date(booking.start).toISOString() !== operation.slotId)
    || (operation.kind === 'reschedule' && operation.bookingDetails && !savedDetailsMatch(booking, operation.bookingDetails))) return { status: 'outcome_unknown' };
  const item = await storeBooking(session, booking, selected.appointment.department, selected.appointment.visitType, selected.appointment.reference, { operationId: operation.id });
  return finish(session, operation.id, { status: operation.kind === 'cancel' ? 'cancelled' : item.status === 'pending' ? 'awaiting_confirmation' : 'rescheduled', appointment: item });
}
async function showCurrent(session: string): Promise<CalResult> {
  if (await withClinicState(session, state => hasUnresolvedWrite(state.call.cal))) {
    return { status: 'outcome_unknown', message: 'Check the outstanding request before describing this visit.' };
  }
  const selected = await current(session);
  if (!selected) return { status: 'not_found' };
  const response = await calRequest('bookings/' + encodeURIComponent(selected.uid));
  const booking = ownedCalBooking(response.data, selected.email);
  if (!booking) return { status: 'not_found' };
  const department = booking.metadata?.clinicDepartment;
  const visit = booking.metadata?.clinicVisitType;
  const item = await storeBooking(session, booking,
    department === 'adult' || department === 'pediatrics' ? department : selected.appointment.department,
    visit === 'general_consultation' || visit === 'follow_up' ? visit : selected.appointment.visitType,
    selected.appointment.reference, { refresh: selected });
  return { status: 'found', appointment: item };
}
async function lookupOwn(session: string, rescheduling = false, expectedRequest?: number): Promise<CalResult> {
  const { activeOriginal, requestId } = await withClinicState(session, state => {
    const cal = state.call.cal ??= initial();
    const reference = cal.changingAppointment ? cal.selected : undefined;
    if (rescheduling) cal.changingAppointment = true;
    return { activeOriginal: reference, requestId: expectedRequest ?? state.call.availabilityRequest };
  });
  const email = await getVerifiedClinicEmail(session);
  if (!email) return { status: 'verification_required', message: 'Verify the email entered for this call before looking up appointments.' };
  const blocked = await withClinicState(session, state => Boolean(state.call.cal?.operation && ['pending', 'uncertain'].includes(state.call.cal.operation.status)));
  if (blocked) return { status: 'outcome_unknown' };
  const bookings = await listOwnCalBookings(email);
  const lookup = await withClinicState(session, state => {
    if (state.call.contact?.email !== email || state.call.identity?.grant?.email !== email || state.call.identity.grant.expiresAt <= Date.now()) return null;
    const cal = state.call.cal ??= initial();
    if (cal.operation && ['pending', 'uncertain'].includes(cal.operation.status)) return 'operation_pending' as const;
    if (state.call.availabilityRequest !== requestId) return 'superseded' as const;
    const found = bookings.slice(0, 10).map(booking => {
      const existing = Object.values(cal.appointments).find(v => v.uid === booking.uid);
      const department = booking.metadata?.clinicDepartment === 'pediatrics' ? 'pediatrics' : 'adult';
      const visitType = booking.metadata?.clinicVisitType === 'follow_up' ? 'follow_up' : 'general_consultation';
      const item = appointment(booking, department, visitType, existing?.appointment.reference);
      cal.appointments[item.reference] = { uid: booking.uid, email, appointment: item, notesRecorded: savedDetailsMatch(booking, { department, visitType, reasonForVisit: normalizeVisitReason(booking.metadata?.clinicReasonForVisit) || undefined }), createdHere: existing?.createdHere ?? false };
      return item;
    });
    cal.foundReferences = found.map(item => item.reference);
    // Only a completed, verified empty lookup resolves the missing original.
    if (found.length === 0) delete cal.changingAppointment;
    const retained = found.find(item => item.reference === activeOriginal && cal.selected === activeOriginal);
    const selected = retained ?? (found.length === 1 ? found[0] : undefined);
    if (cal.selected !== selected?.reference || (!selected && cal.offer)) {
      cal.selected = selected?.reference;
      delete cal.offer;
      delete state.call.slotChoice;
      if (expectedRequest === undefined) state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
    }
    return { appointments: found, selected };
  });
  if (lookup === 'superseded') return { status: 'search_superseded' };
  if (!lookup) return { status: 'verification_required' };
  if (lookup === 'operation_pending') return { status: 'outcome_unknown' };
  const { appointments, selected } = lookup;
  if (!appointments.length) {
    return { status: 'not_found', appointments, message: 'No upcoming or pending appointments were found for the verified contact. Ask whether to book a new visit. If the caller agrees, reuse their visit and scheduling preferences and search for openings.' };
  }
  return { status: 'found', message: selected && appointments.length > 1 ? 'Continue with the selected original appointment.' : appointments.length > 1 ? 'Several original visits match. Call select_my_clinic_appointment with the caller’s original weekday or date before searching for a replacement.' : 'Upcoming or awaiting-confirmation appointments for the verified contact.', appointments, ...(selected ? { appointment: selected } : {}) };
}
// Resolve a spoken replacement against Cal before issuing a review. The model never derives a slot ID from a time.
async function prepareReschedule(session: string, body: Record<string, unknown>): Promise<CalResult> {
  const input = body.input === undefined ? body : record(body.input);
  const original = record(input.original);
  const { weekday, reference } = input;
  const facts = body.audience === 'voice' ? await withClinicState(session, state => state.call.preferences) : undefined;
  const date = input.date || facts?.date;
  const time = input.time || facts?.time;
  let selected = await current(session);
  if (reference !== undefined && (!selected || selected.appointment.reference !== reference)) {
    return { status: 'select_existing_appointment', message: 'Look up and select the original appointment first.' };
  }
  // A new proposal invalidates consent for the preceding one, even if we need clarification.
  const requestId = await withClinicState(session, state => {
    const cal = state.call.cal ??= initial();
    if (cal.operation && ['pending', 'uncertain'].includes(cal.operation.status)) return null;
    const activeVisit = cal.selected && cal.appointments[cal.selected]?.appointment.status !== 'cancelled';
    const tentative = !activeVisit && !cal.foundReferences?.length && !!cal.offer;
    delete cal.editing;
    delete cal.offer;
    delete state.call.slotChoice;
    state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
    delete state.call.availabilityPending;
    if (tentative) {
      delete cal.changingAppointment;
      return 'tentative' as const;
    }
    cal.changingAppointment = true;
    return state.call.availabilityRequest;
  });
  if (requestId === null) return { status: 'outcome_unknown' };
  if (requestId === 'tentative') {
    return { status: 'clarification_required', message: 'That time was only proposed. Ask if the caller wants a different opening for this visit or wants to look up an existing booking. For a new time, keep the visit details and search again. For an existing visit use find_my_clinic_appointments with purpose reschedule.' };
  }
  if (facts && conflictsWithSpeech(input, facts)) return clarifyChoice;
  if (facts?.original) {
    for (const [key, value] of Object.entries(facts.original)) {
      if (original[key] && original[key] !== value) return clarifyChoice;
      original[key] = value;
    }
  }
  const hasOriginal = ['weekday', 'date', 'time'].some(key => typeof original[key] === 'string' && original[key] !== '');
  const sameCallOriginal = selected?.createdHere && !await getVerifiedClinicEmail(session) && matchesOriginal(selected.appointment, original);
  if ((hasOriginal && !sameCallOriginal) || !selected) {
    const found = await lookupOwn(session, true, requestId);
    if (found.status !== 'found') return found;
    const choice = hasOriginal ? await selectExistingAppointment(session, { choice: original }, requestId) : found;
    if (choice.status !== 'found') return choice;
    if (!choice.appointment) return { ...choice, status: 'clarification_required', message: 'Ask which original appointment the caller wants to move.' };
    selected = await current(session);
    if (selected?.appointment.reference !== choice.appointment.reference) return { status: 'search_superseded' };
  }
  if (!selected) return { status: 'select_existing_appointment' };
  const appointment = selected.appointment;
  if (appointment.status === 'cancelled') return { status: 'cancelled', appointment };
  if (facts && (facts.statedVisit || facts.reasonForVisit !== undefined || facts.department ||
      input.visitType || input.department || input.reasonForVisit !== undefined)) {
    return prepareVisitEdit(session, { audience: 'voice', input: { ...input, reference: appointment.reference, version: requestId } });
  }
  if (!date || !time) return { status: 'clarification_required', appointment, message: 'Ask for the missing replacement date or time, then call prepare_clinic_reschedule again.' };
  const searchInput = { date, preferredTime: time, department: appointment.department, visitType: appointment.visitType };
  if (!normalizedSearch(searchInput)) return { status: 'invalid_request', message: 'Ask for a valid replacement date and time.' };
  if (String(date) < dayFormatter.format(new Date(Date.now()))) {
    return { status: 'clarification_required', message: 'That replacement date is already past. Ask for the intended future date.' };
  }
  if (weekday && new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(String(date))).toLowerCase() !== String(weekday).toLowerCase()) {
    return { status: 'clarification_required', message: 'The replacement weekday and date disagree. Ask the caller which date they meant before checking the calendar.' };
  }
  return search(session, searchInput, appointment.reference, requestId);
}

async function change(session: string, body: Record<string, unknown>, kind: 'reschedule' | 'cancel'): Promise<CalResult> {
  const input = record(body.input);
  if (typeof input.reference !== 'string') return { status: 'select_existing_appointment', message: 'First look up and select the original appointment.' };
  if (kind === 'reschedule' && typeof input.slotId !== 'string') return { status: 'search_again', message: 'Search for and select a returned replacement opening.' };
  const verified = await getVerifiedClinicEmail(session);
  const start = await withClinicState(session, state => {
    const cal = state.call.cal ??= initial();
    const selected = cal.selected ? cal.appointments[cal.selected] : undefined;
    if (!selected || selected.appointment.reference !== input.reference) return { result: { status: 'not_found', message: 'Use find_my_clinic_appointments with the original weekday/date, then search a replacement. No move was requested.' } };
    if (!selected.createdHere && selected.email !== verified) return { result: { status: 'verification_required' } };
    if (cal.operation && ['pending', 'uncertain'].includes(cal.operation.status)) return { result: { status: 'outcome_unknown' } };
    if (kind === 'reschedule' && state.call.slotChoice && state.call.slotChoice.id !== input.slotId) return { result: { status: 'selection_changed', message: 'The selected opening changed. Read the current selection and confirm it again.' } };
    if (selected.appointment.status === 'cancelled') return { result: { status: 'cancelled', appointment: selected.appointment } };
    if (kind === 'reschedule' && selected.appointment.id === input.slotId) return { result: { status: 'rescheduled', appointment: selected.appointment } };
    const offer = cal.offer;
    const replacement = offer?.options.find(s => s.id === input.slotId);
    const review = currentReview(state);
    const original = kind === 'cancel' ? review?.cancel : review?.move;
    if (input.confirmed === true && (!review?.id || review.id !== body.reviewId || !review.approved ||
      original?.reference !== selected.appointment.reference || original.originalSlotId !== selected.appointment.id ||
      (kind === 'reschedule' && review.slotId !== input.slotId))) return { result: { status: 'review_required' } };
    if (kind === 'reschedule' && (!offer || offer.expires < Date.now() || !replacement || Date.parse(replacement.startsAt) <= Date.now() || !fitsClinicHours(replacement) || offer.previousReference !== selected.appointment.reference || offer.search.department !== selected.appointment.department || offer.search.visitType !== selected.appointment.visitType)) return { result: { status: 'search_again' } };
    if (input.confirmed !== true && kind === 'reschedule' && replacement && offer) {
      const review = prepareMoveReview(offer, selected.appointment, replacement);
      state.call.slotChoice = replacement;
      return { result: { status: 'confirmation_required', reviewId: review.id, readBack: review.readBack, selectedSlot: replacement,
        message: 'This exact replacement is available. Read the old and new Boston times and wait for consent to this review.' } };
    }
    if (input.confirmed !== true) return { result: { status: 'confirmation_required',
      message: replacement ? `Ask permission to move ${formatSlot(selected.appointment)} to ${formatSlot(replacement)}.` : `Ask permission to cancel ${formatSlot(selected.appointment)}.` } };
    const id = randomUUID();
    const reviewId = review?.id;
    if (offer) delete offer.review;
    cal.operation = { id, kind, reviewId, originalUid: selected.uid, reference: selected.appointment.reference, slotId: replacement?.id, status: 'pending', startedAt: Date.now(),
      ...(kind === 'reschedule' && selected.notesRecorded ? { bookingDetails: { department: selected.appointment.department, visitType: selected.appointment.visitType, reasonForVisit: selected.appointment.reasonForVisit } } : {}) };
    state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
    return { id, selected, replacement };
  });
  if ('result' in start) return start.result!;
  let writeStarted = false;
  try {
    if (!await claimClinicChange(start.selected.uid, start.id)) {
      return finish(session, start.id, { status: 'booking_conflict', message: 'This visit is already being changed. Check it again.' });
    }
    const fresh = ownedCalBooking((await calRequest('bookings/' + encodeURIComponent(start.selected.uid))).data, start.selected.email);
    if (!fresh) return finish(session, start.id, { status: 'not_found' });
    if (fresh.status === 'cancelled') {
      const item = await storeBooking(session, fresh, start.selected.appointment.department, start.selected.appointment.visitType, start.selected.appointment.reference, { operationId: start.id });
      return finish(session, start.id, { status: 'cancelled', appointment: item });
    }
    if (fresh.uid !== start.selected.uid) return finish(session, start.id, { status: 'not_found' });
    if (fresh.attendees[0].name !== start.selected.appointment.patientName || Date.parse(fresh.start) !== Date.parse(start.selected.appointment.startsAt)
      || (kind === 'reschedule' && start.selected.notesRecorded && !savedDetailsMatch(fresh, start.selected.appointment))) {
      const item = await storeBooking(session, fresh, start.selected.appointment.department, start.selected.appointment.visitType, start.selected.appointment.reference, { operationId: start.id });
      return finish(session, start.id, { status: 'appointment_changed', appointment: item, message: 'The appointment changed outside this call. Read the updated details and get confirmation again.' });
    }
    writeStarted = true;
    const response = await calRequest('bookings/' + encodeURIComponent(start.selected.uid) + '/' + kind, { method: 'POST', body: kind === 'cancel' ? { cancellationReason: 'Caller confirmed cancellation in the clinic demo.' } : { start: start.replacement!.startsAt, rescheduledBy: start.selected.email, reschedulingReason: 'Caller confirmed a replacement time in the clinic demo.' } });
    const booking = ownedCalBooking(response.data, start.selected.email);
    if (!booking || (kind === 'cancel' ? booking.uid !== start.selected.uid || booking.status !== 'cancelled'
      : !['accepted', 'pending'].includes(booking.status) || Date.parse(booking.start) !== Date.parse(start.replacement!.startsAt))
      || (kind === 'reschedule' && start.selected.notesRecorded && !savedDetailsMatch(booking, start.selected.appointment))) throw new CalError(502, true);
    const item = await storeBooking(session, booking, start.selected.appointment.department, start.selected.appointment.visitType, start.selected.appointment.reference, { operationId: start.id });
    return finish(session, start.id, { status: kind === 'cancel' ? 'cancelled' : item.status === 'pending' ? 'awaiting_confirmation' : 'rescheduled', appointment: item });
  } catch (error) {
    return finish(session, start.id, writeStarted ? writeFailure(error) : safeFailure(error));
  }
}
// The current review binds every voice decision to the browser's final reply.
// Browser and voice callbacks may reach different workers. Wait outside the state transaction
// so the voice tool can return the calendar result even when the model finishes first.
async function waitForBookingTranscript(session: string, reviewId: string) {
  for (const delay of [60, 120, 240, 480]) {
    const waiting = await withClinicState(session, state => {
      const review = state.call.cal?.offer?.review;
      return review?.id === reviewId && review.heardReply === undefined;
    });
    if (!waiting) return;
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}

export async function recordClinicBookingReply(session: string, body: Record<string, unknown>): Promise<CalResult> {
  const { readBack, reply, turnId, reviewId, decision } = body;
  const click = body.action === 'confirm_review';
  const model = body.action === 'booking_decision';
  if ((click || model || body.submit) && (typeof reviewId !== 'string' || !reviewId)) return { status: 'invalid_request' };
  if (!click && (typeof reply !== 'string' || !reply.trim() || reply.length > 500)) return { status: 'invalid_request' };
  if (model && !['confirm', 'decline', 'change', 'unclear'].includes(String(decision))) return { status: 'invalid_request' };
  if (!click && !model && (typeof readBack !== 'string' || readBack.length > 1500 ||
      typeof turnId !== 'number' || !Number.isSafeInteger(turnId) || turnId < 0)) return { status: 'invalid_request' };

  const voiceConfirmation = model && body.audience === 'voice' && decision === 'confirm';
  if (voiceConfirmation) await waitForBookingTranscript(session, String(reviewId));

  const result = await withClinicState(session, state => {
    const cal = state.call.cal;
    const offer = cal?.offer;
    const review = currentReview(state);
    if ((click || model) && cal?.operation?.reviewId === reviewId) return { result: { status: 'check_original' } };
    if (model && decision === 'change' && body.audience === 'voice' && review?.id === reviewId) {
      reviseTentativeOffer(state);
    }
    if (offer?.supersededReviewId && offer.supersededReviewId === reviewId) {
      return { result: { status: decision === 'change' ? 'not_confirmed' : 'review_required',
        message: 'The old choice is no longer valid. Check the requested change before asking for confirmation.' } };
    }
    if (model && decision === 'decline') {
      const conflict = voiceActionConflict(state, body);
      if (conflict) return { result: conflict };
    }
    if (model && decision === 'decline' && !review && !hasUnresolvedWrite(cal)) {
      if (cal && !cal.editing && !offer?.review) {
        delete cal.offer;
        delete cal.draftReason;
        delete state.call.slotChoice;
      }
      return { result: { status: 'not_confirmed', message: 'No change was made. Stop scheduling. Do not ask again.' } };
    }
    if (!cal || !offer || !review || !state.call.contact || offer.expires <= Date.now() ||
        (reviewId !== undefined && review.id !== reviewId)) return { result: { status: 'review_required',
      message: 'Read the current selected opening again for its reviewId and details. An appointment reference is not a reviewId.' } };

    // Retire the exact proposal even when the final transcript has not arrived yet.
    if (model && decision === 'decline') {
      delete offer.review;
      if (state.call.slotChoice?.id === review.slotId) delete state.call.slotChoice;
      if (review.edit || review.cancel || review.move) delete cal.changingAppointment;
      if (review.edit || review.cancel) delete cal.offer;
      if (!review.move) {
        delete cal.draftReason;
        delete offer.reasonForVisit;
      }
      return { result: { status: 'not_confirmed', message: 'No change was made. Stop scheduling and wait.' } };
    }
    if (model && decision === 'confirm' && needsConsentClarification(String(reply))) {
      delete review.heardReply;
      delete review.decision;
      review.approved = false;
      return { result: { status: 'not_confirmed', message: 'No change was made. Ask whether the caller wants these exact details or a different time.' } };
    }
    if (click) {
      // A submitted voice reply can still resolve to a refusal.
      if (review.heardReply !== undefined) return { result: { status: 'review_required' } };
      review.approved = true;
    } else {
      if (model) {
        if (voiceConfirmation && !review.heardReply) {
          // A late transcript or retry must never approve the unanswered proposal.
          review.id = randomUUID();
          review.preparedAt = Date.now();
          delete review.decision;
          review.approved = false;
          return { result: { status: 'review_required', reviewId: review.id, readBack: review.readBack,
            message: 'Not booked. The spoken review or answer could not be verified. Say “I couldn’t confirm that appointment. Please review and confirm it on your screen.” Do not repeat the question.' } };
        }
        review.decision = { reply: spokenWords(String(reply)), confirmed: decision === 'confirm' };
      } else {
        if (body.submit && (typeof body.answerAt !== 'number' || (review.preparedAt && body.answerAt < review.preparedAt))) return { result: { status: 'review_required' } };
        if (Number(turnId) <= (state.call.lastBookingReplyTurn ?? -1)) return { result: { status: 'review_required' } };
        state.call.lastBookingReplyTurn = Number(turnId);
        if (!matchesClinicReview(String(readBack), review.readBack, review.facts)) {
          delete review.heardReply;
          delete review.decision;
          review.approved = false;
          return { result: { status: 'review_required' } };
        }
        review.heardReply = spokenWords(String(reply));
      }
      review.approved = false;
      if (!review.decision) return { result: { status: 'review_required' } };
      if (!review.heardReply) return { result: review.decision.confirmed
        ? { status: 'awaiting_reply', message: 'Awaiting the matching final transcript. Check booking status before reporting success.' }
        : { status: 'not_confirmed' } };

      // Consume both signals even on mismatch. A truncated quote must never approve a later turn.
      const sameReply = review.heardReply === review.decision.reply;
      review.approved = sameReply && review.decision.confirmed;
      delete review.heardReply;
      delete review.decision;
      if (!sameReply) return { result: { status: 'review_required', message: 'Not booked. The quoted answer differs from the final transcript. Ask for clarification or use the appointment card.' } };
      if (!review.approved) return { result: { status: 'not_confirmed' } };
    }
    if (!click && !model && !body.submit) return { result: { status: 'confirmed' } };
    if (review.edit) {
      const edit = review.edit;
      const selected = cal.selected && cal.appointments[cal.selected];
      if (hasUnresolvedWrite(cal) || !selected || !canAccessVisit(state, selected) ||
          selected.uid !== edit.original.uid || selected.appointment.id !== edit.original.appointment.id) {
        return { result: { status: 'selection_changed' } };
      }
      if (edit.contact.email !== selected.email && !replacementEmailVerified(state, edit.contact.email)) {
        return { result: { status: 'verify_new_email' } };
      }
      const operation: Operation = {
        id: randomUUID(), reviewId: review.id, kind: 'update', originalUid: selected.uid, reference: selected.appointment.reference,
        replyTurn: click ? undefined : state.call.lastBookingReplyTurn,
        slotId: edit.target.id, status: 'pending', startedAt: Date.now(), replacement: edit,
      };
      cal.operation = operation;
      delete cal.offer;
      delete state.call.slotChoice;
      state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
      return { edit: operation };
    }
    if (review.cancel) return { cancel: { reviewId: review.id, input: { reference: review.cancel.reference, confirmed: true } } };
    if (review.move) return { move: { reviewId: review.id, input: { reference: review.move.reference, slotId: review.slotId, confirmed: true } } };
    return { booking: { confirmed: true, reviewId: review.id, slotId: review.slotId, department: offer.search.department,
      visitType: offer.search.visitType, reasonForVisit: review.reasonForVisit, patientName: state.call.contact.patientName } };
  });
  if ('edit' in result && result.edit) return completeEdit(session, result.edit);
  if ('cancel' in result && result.cancel) return change(session, result.cancel, 'cancel');
  if ('move' in result && result.move) return change(session, result.move, 'reschedule');
  if ('booking' in result && result.booking) return book(session, result.booking);
  if (result.result?.status === 'check_original') return checkBooking(session);
  return result.result!;
}

function matchesOriginal(appointment: Slot, choice: Record<string, unknown>) {
  return (!choice.weekday || appointmentWeekday(appointment) === String(choice.weekday).toLowerCase()) &&
    (!choice.date || appointment.date === choice.date) && (!choice.time || appointment.time === choice.time);
}

async function selectExistingAppointment(session: string, body: Record<string, unknown>, expectedRequest?: number): Promise<CalResult> {
  const reference = body.reference;
  const verified = await getVerifiedClinicEmail(session);
  return withClinicState(session, state => {
    if (expectedRequest !== undefined && state.call.availabilityRequest !== expectedRequest) return { status: 'search_superseded' };
    const cal = state.call.cal;
    if (!cal) return { status: 'not_found' };
    if (cal.operation && ['pending', 'uncertain'].includes(cal.operation.status)) return { status: 'outcome_unknown' };
    const choice = record(body.choice);
    const hasChoice = ['weekday', 'date', 'time'].some(key => typeof choice[key] === 'string' && choice[key] !== '');
    const entries = (cal.foundReferences ?? []).map(id => cal.appointments[id]).filter(Boolean);
    if (entries.some(entry => !entry.createdHere && entry.email !== verified)) return { status: 'verification_required' };
    const matches = entries.filter(({ appointment }) => matchesOriginal(appointment, choice));
    let chosen: StoredAppointment | undefined;
    if (hasChoice && matches.length === 1) chosen = matches[0];
    if (!hasChoice && entries.length <= 1) {
      chosen = typeof reference === 'string' ? cal.appointments[reference] : entries[0];
    }
    if (!chosen || (hasChoice && reference && reference !== chosen.appointment.reference)) {
      if (entries.length) {
        delete cal.selected;
        delete cal.offer;
        delete state.call.slotChoice;
        if (expectedRequest === undefined) state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
        return { status: 'clarification_required', message: 'Ask which original appointment date and local time the caller means.' };
      }
      return { status: 'not_found' };
    }
    if (!chosen.createdHere && chosen.email !== verified) return { status: 'verification_required' };
    if (cal.selected === chosen.appointment.reference) return { status: 'found', appointment: chosen.appointment };
    cal.selected = chosen.appointment.reference;
    delete cal.offer;
    delete state.call.slotChoice;
    if (expectedRequest === undefined) state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
    return { status: 'found', appointment: chosen.appointment };
  });
}

export async function calClinicAction(session: string, body: Record<string, unknown>): Promise<CalResult> {
  try {
    switch (body.action) {
      case 'search': return await search(session, body);
      case 'book': return await book(session, body);
      case 'booking_status': return await checkBooking(session, typeof body.slotId === 'string' ? body.slotId : undefined);
      case 'current_appointment': return await showCurrent(session);
      case 'find_my_appointments': {
        const input = body.input === undefined ? body : record(body.input);
        const found = await lookupOwn(session, input.purpose === 'reschedule');
        if (found.status === 'found' && Object.keys(record(input.original)).length) {
          return await selectExistingAppointment(session, { choice: input.original });
        }
        return found;
      }
      case 'lookup_appointment':
      case 'lookup_appointment_by_time': return { status: 'verification_required', message: 'Names and booking references do not verify identity. Use verified email lookup.' };
      case 'select_appointment': return await selectExistingAppointment(session, body);
      case 'prepare_reschedule': return await prepareReschedule(session, body);
      case 'change_time': {
        const previous = await withClinicState(session, state => {
          const review = currentReview(state);
          if (!review || review.edit || review.cancel || body.reviewId !== review.id ||
            body.version !== state.call.availabilityRequest || !state.call.cal?.offer) return;
          const offer = state.call.cal.offer;
          const choice = offer.options.find(slot => slot.id === review.slotId);
          if (!choice) return;
          delete offer.review;
          delete state.call.slotChoice;
          return { date: choice.date, department: choice.department, visitType: offer.search.visitType };
        });
        if (!previous) return { status: 'selection_changed' };
        return await search(session, previous, undefined, Number(body.version));
      }
      case 'edit_visit': return await prepareVisitEdit(session, body);
      case 'close_editor':
      case 'discard_changes': return await discardChanges(session, body);
      case 'pending_review': return await withClinicState(session, state => {
        const review = currentReview(state);
        return review ? { status: 'confirmation_required', readBack: review.readBack, reviewId: review.id }
          : { status: 'review_required', message: 'There is no active proposal. Do not ask for confirmation.' };
      });
      case 'reschedule': return await change(session, { input: { ...record(body.input), confirmed: false } }, 'reschedule');
      case 'cancel': return await prepareCancellation(session, body);
      case 'reset_intake': return withClinicState(session, state => {
        const cal = state.call.cal;
        if (cal?.operation && ['pending', 'uncertain'].includes(cal.operation.status)) return { status: 'outcome_unknown' };
        const conflict = voiceActionConflict(state, body);
        if (conflict) return conflict;
        if (cal?.changingAppointment || (cal?.foundReferences?.length && !cal.selected)) return { status: 'continue_existing_appointment', message: 'Resolve the existing appointment first. Do not start a separate booking as a fallback.' };
        if (state.call.preferences) delete state.call.preferences.request;
        if (cal) { delete cal.draftReason; delete cal.editing; delete cal.foundReferences; delete cal.selected; delete cal.offer; delete cal.operation; }
        delete state.call.slotChoice;
        state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
        return { status: 'ready' };
      });
      default: return { status: 'invalid_request' };
    }
  } catch (error) { return safeFailure(error); }
}
export async function getCalReceipt(session: string) {
  return withClinicState(session, state => {
    const cal = state.call.cal;
    const selected = cal?.selected ? cal.appointments[cal.selected] : undefined;
    const item = selected && canAccessVisit(state, selected) ? selected.appointment : undefined;
    const appointments = (cal?.foundReferences ?? []).flatMap(reference => {
      const entry = cal?.appointments[reference];
      if (!entry || !canAccessVisit(state, entry)) return [];
      const visit = entry.appointment;
      return visit.status !== 'cancelled' && Date.parse(visit.startsAt) > Date.now() ? [visit] : [];
    });
    const review = currentReview(state);
    const bookingReview = review?.id ? {
      id: review.id,
      kind: review.edit ? 'update' as const : review.cancel ? 'cancel' as const : review.move ? 'reschedule' as const : 'book' as const,
      summary: review.readBack.endsWith(BOOKING_QUESTION) ? review.readBack.slice(0, -BOOKING_QUESTION.length).trim() : review.readBack,
      awaitingDecision: review.heardReply !== undefined,
    } : null;
    const checking = hasUnresolvedWrite(cal);
    const operationMessage = checking || (!cal?.offer && cal?.operation?.result?.status === 'booking_rejected')
      ? cal?.operation?.result?.message : undefined;
    return {
      ...clinicWorkspaceSnapshot(state, !!selected && !item), edit: editSnapshot(state), appointment: item ?? null,
      bookingReview, appointments, shownAt: item?.bookedAt, checking, operationMessage, contactName: state.call.contact?.patientName,
      frontDesk: (state.call.frontDeskUntil || 0) > Date.now(), provider: 'cal' as const,
    };
  });
}
