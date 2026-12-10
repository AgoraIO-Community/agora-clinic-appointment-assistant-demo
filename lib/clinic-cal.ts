import { BOOKING_QUESTION, agreesToBook, spokenWords } from './clinic-consent';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { calConfig, calRequest, CalError, listOwnCalBookings, ownedCalBooking, record, type CalBooking } from './cal-provider';
import { withClinicState } from './clinic-store';
import { fitsClinicHours, CLINIC_DEPARTMENTS, VISIT_TYPES, CLINIC_TIME_ZONE, CLINIC_AVAILABILITY_WINDOW_DAYS, CLINIC_CAL_MAX_SEARCH_DAYS, type Appointment, type Slot, type SlotSearch, type ClinicDepartment, type VisitType } from './clinic-schedule';
import { getVerifiedClinicEmail } from './clinic-identity';
import { clinicBookingNotes, normalizeVisitReason } from './clinic-intake';
import { MAX_WORKSPACE_SLOTS, OFFER_LIFETIME_MS, summarizeClinicAvailability, type ClinicAvailability } from './clinic-availability';

type StoredAppointment = { uid: string; email: string; appointment: Appointment; createdHere: boolean; notesRecorded?: boolean };
type Operation = { id: string; kind: 'book' | 'reschedule' | 'cancel'; slotId?: string; reference?: string; status: 'pending' | 'uncertain' | 'complete'; result?: CalResult; startedAt: number; bookingDetails?: Pick<Appointment, 'department' | 'visitType' | 'reasonForVisit'> };
export type CalResult = { status: string; appointment?: Appointment; appointments?: Appointment[]; options?: Slot[]; matches?: boolean; message?: string; readBack?: string; availability?: ClinicAvailability };
export type CalCallState = {
  appointments: Record<string, StoredAppointment>;
  selected?: string;
  foundReferences?: string[];
  offer?: { search: SlotSearch; options: Slot[]; expires: number; truncated?: boolean; previousReference?: string; review?: { slotId: string; readBack: string; approved: boolean } };
  operation?: Operation;
};
const initial = (): CalCallState => ({ appointments: {} });
const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: CLINIC_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: CLINIC_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function slot(start: string, end: string, department: ClinicDepartment): Slot {
  return { id: 'cal:' + new Date(start).toISOString(), department, startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), date: dayFormatter.format(new Date(start)), time: timeFormatter.format(new Date(start)) };
}
function savedReason(booking: CalBooking, department: ClinicDepartment, visitType: VisitType) {
  const reason = normalizeVisitReason(booking.metadata?.clinicReasonForVisit);
  return reason && booking.bookingNotes === clinicBookingNotes(department, visitType, reason) ? reason : undefined;
}
function savedDetailsMatch(booking: CalBooking, details: Pick<Appointment, 'department' | 'visitType' | 'reasonForVisit'>) {
  return booking.metadata?.clinicDepartment === details.department && booking.metadata?.clinicVisitType === details.visitType
    && normalizeVisitReason(booking.metadata?.clinicReasonForVisit) === details.reasonForVisit
    && booking.bookingNotes === clinicBookingNotes(details.department, details.visitType, details.reasonForVisit);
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
    if (state.call.contact?.email !== booking.attendees[0].email || (operationId && cal.operation?.id !== operationId)) throw new CalError(409, true);
    const item = appointment(booking, department, visitType, reference);
    let invalidateOffer = true;
    if ('refresh' in update) {
      const previous = update.refresh;
      const grant = state.call.identity?.grant;
      if (!previous.createdHere && (grant?.email !== previous.email || grant.expiresAt <= Date.now())) throw new CalError(403);
      if (cal.selected !== reference || !isDeepStrictEqual(cal.appointments[item.reference], previous)) throw new CalError(409);
      // A read of the same visit must preserve the replacement offer and any search in flight.
      invalidateOffer = booking.uid !== previous.uid || item.id !== previous.appointment.id
        || item.endsAt !== previous.appointment.endsAt || item.status !== previous.appointment.status
        || item.reasonForVisit !== previous.appointment.reasonForVisit;
    }
    cal.appointments[item.reference] = { uid: booking.uid, email: booking.attendees[0].email, appointment: item, notesRecorded: savedDetailsMatch(booking, { department, visitType, reasonForVisit: normalizeVisitReason(booking.metadata?.clinicReasonForVisit) || undefined }), createdHere: cal.appointments[item.reference]?.createdHere ?? (Boolean(operationId) && cal.operation?.kind === 'book') };
    cal.selected = item.reference;
    if (invalidateOffer) {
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
  try { return await withClinicState(session, state => {
    const operation = state.call.cal?.operation;
    if (operation?.id === id) {
      operation.status = result.status === 'outcome_unknown' ? 'uncertain' : 'complete';
      operation.result = result;
    }
    return result;
  }); } catch {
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
async function search(session: string, body: Record<string, unknown>): Promise<CalResult> {
  const search = normalizedSearch(body);
  if (!search) return { status: 'invalid_request', message: 'Choose a supported visit and valid date/time preferences.' };
  const now = Date.now();
  const start = search.date ? Math.max(now, Date.parse(search.date + 'T00:00:00Z')) : now;
  if (start > now + CLINIC_CAL_MAX_SEARCH_DAYS * 86400000) return { status: 'invalid_request', message: `Search within the next ${CLINIC_CAL_MAX_SEARCH_DAYS} days.` };
  const requestId = await withClinicState(session, state => {
    if (state.call.cal?.operation && ['pending', 'uncertain'].includes(state.call.cal.operation.status)) return null;
    state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
    state.call.availabilityPending = state.call.availabilityRequest;
    if (state.call.cal) delete state.call.cal.offer;
    delete state.call.slotChoice;
    return state.call.availabilityRequest;
  });
  if (requestId === null) return { status: 'outcome_unknown', message: 'Check the original operation before searching for another time.' };
  try {
    const query = new URLSearchParams({ eventTypeId: String(calConfig().eventTypeId), start: new Date(start).toISOString(), end: new Date(start + CLINIC_AVAILABILITY_WINDOW_DAYS * 86400000).toISOString(), timeZone: CLINIC_TIME_ZONE, format: 'range' });
    const prior = await current(session);
    if (prior?.appointment.status !== 'cancelled' && prior?.uid) query.set('bookingUidToReschedule', prior.uid);
    const result = await calRequest('slots?' + query, { version: '2024-09-04' });
    const candidates: Slot[] = [];
    if (!result.data || typeof result.data !== 'object' || Array.isArray(result.data)) throw new CalError(502);
    for (const list of Object.values(record(result.data))) {
      if (!Array.isArray(list)) throw new CalError(502);
      for (const value of list) {
        const raw = record(value);
        if (typeof raw.start !== 'string' || typeof raw.end !== 'string' || !Number.isFinite(Date.parse(raw.start)) || !Number.isFinite(Date.parse(raw.end)) || Date.parse(raw.end) <= Date.parse(raw.start)) throw new CalError(502);
        const option = slot(raw.start, raw.end, search.department);
        if (fitsClinicHours(option) && Date.parse(option.startsAt) > now && !search.avoidTimes.includes(option.time) && !candidates.some(existing => existing.id === option.id)) candidates.push(option);
      }
    }
    candidates.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    const periodMatches = (s: Slot) => search.period === 'any' || (s.time < '12:00' ? search.period === 'morning' : search.period === 'afternoon');
    const matches = candidates.filter(s => (!search.date || s.date === search.date) && periodMatches(s) && (!search.preferredTime || s.time === search.preferredTime));
    const alternatives = candidates.filter(periodMatches);
    const allOptions = matches.length ? matches : alternatives;
    const options = allOptions.slice(0, MAX_WORKSPACE_SLOTS);
    const truncated = allOptions.length > options.length;
    const saved = await withClinicState(session, state => {
      if (state.call.availabilityRequest !== requestId) return false;
      const cal = state.call.cal ??= initial();
      if (cal.operation && ['pending', 'uncertain'].includes(cal.operation.status)) return false;
      cal.offer = { search, options, expires: Date.now() + OFFER_LIFETIME_MS, truncated, previousReference: cal.selected };
      delete state.call.slotChoice;
      return true;
    });
    if (!saved) return { status: 'search_superseded', message: 'A newer availability request or booking operation replaced this search. Do not describe the old result.' };
    return { status: 'available', options: options.slice(0, 3), matches: matches.length > 0, availability: summarizeClinicAvailability(options, truncated) };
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
  if (reasonForVisit === null) return { status: 'invalid_request', message: 'Use a short reason for the visit, up to 240 characters, or leave it blank.' };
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
    if (existing && existing.appointment.status !== 'cancelled') {
      const sameRequest = existing.appointment.id === body.slotId && existing.appointment.department === body.department
        && existing.appointment.visitType === body.visitType && existing.appointment.reasonForVisit === reasonForVisit;
      return { result: sameRequest ? { status: existing.appointment.status === 'pending' ? 'awaiting_confirmation' : 'already_booked', appointment: existing.appointment } : { status: 'booking_conflict' } };
    }
    const offer = cal.offer;
    const selected = offer?.options.find(s => s.id === body.slotId);
    if (!offer || !selected || !fitsClinicHours(selected) || Date.parse(selected.startsAt) <= Date.now() || offer.expires < Date.now() || offer.search.department !== body.department || offer.search.visitType !== body.visitType) return { result: { status: 'search_again' } };
    const when = new Intl.DateTimeFormat('en-US', {
      timeZone: CLINIC_TIME_ZONE, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit',
    }).format(new Date(selected.startsAt));
    const readBack = `For ${contact.patientName}, I have your ${VISIT_TYPES[offer.search.visitType].toLowerCase()} with ${CLINIC_DEPARTMENTS[offer.search.department]} on ${when} Boston time. `
      + (reasonForVisit ? `The reason is ${reasonForVisit}. ` : '') + BOOKING_QUESTION;
    if (!body.confirmed || offer.review?.slotId !== selected.id || offer.review.readBack !== readBack || !offer.review.approved) {
      offer.review = { slotId: selected.id, readBack, approved: false };
      return { result: { status: 'confirmation_required', readBack, message: 'Read readBack verbatim and wait for the caller to answer.' } };
    }
    delete offer.review;
    const id = randomUUID();
    const bookingDetails = { department: offer.search.department, visitType: offer.search.visitType, reasonForVisit };
    cal.operation = { id, kind: 'book', slotId: selected.id, status: 'pending', startedAt: Date.now(), bookingDetails };
    state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
    return { id, selected, contact, search: offer.search, bookingDetails };
  });
  if ('result' in start) return start.result!;
  try {
    const response = await calRequest('bookings', { method: 'POST', body: {
      eventTypeId: calConfig().eventTypeId, start: start.selected.startsAt,
      attendee: { name: start.contact.patientName, email: start.contact.email, timeZone: CLINIC_TIME_ZONE, language: 'en' },
      bookingFieldsResponses: { notes: clinicBookingNotes(start.search.department, start.search.visitType, reasonForVisit) },
      metadata: { clinicRequestId: start.id, clinicDepartment: start.search.department, clinicVisitType: start.search.visitType, ...(reasonForVisit ? { clinicReasonForVisit: reasonForVisit } : {}) },
    } });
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
async function checkBooking(session: string): Promise<CalResult> {
  const context = await withClinicState(session, state => ({ operation: state.call.cal?.operation, contact: state.call.contact }));
  const { operation, contact } = context;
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
  return finish(session, operation.id, { status: operation.kind === 'cancel' ? 'cancelled' : 'rescheduled', appointment: item });
}
async function showCurrent(session: string): Promise<CalResult> {
  const selected = await current(session);
  if (!selected) return { status: 'not_found' };
  const response = await calRequest('bookings/' + encodeURIComponent(selected.uid));
  const booking = ownedCalBooking(response.data, selected.email);
  if (!booking) return { status: 'not_found' };
  const item = await storeBooking(session, booking, selected.appointment.department, selected.appointment.visitType, selected.appointment.reference, { refresh: selected });
  return { status: 'found', appointment: item };
}
async function lookupOwn(session: string): Promise<CalResult> {
  const email = await getVerifiedClinicEmail(session);
  if (!email) return { status: 'verification_required', message: 'Verify the email entered for this call before looking up appointments.' };
  const blocked = await withClinicState(session, state => Boolean(state.call.cal?.operation && ['pending', 'uncertain'].includes(state.call.cal.operation.status)));
  if (blocked) return { status: 'outcome_unknown' };
  const bookings = await listOwnCalBookings(email);
  const appointments = await withClinicState(session, state => {
    if (state.call.contact?.email !== email || state.call.identity?.grant?.email !== email || state.call.identity.grant.expiresAt <= Date.now()) return null;
    const cal = state.call.cal ??= initial();
    if (cal.operation && ['pending', 'uncertain'].includes(cal.operation.status)) return 'operation_pending' as const;
    const found = bookings.slice(0, 10).map(booking => {
      const existing = Object.values(cal.appointments).find(v => v.uid === booking.uid);
      const department = booking.metadata?.clinicDepartment === 'pediatrics' ? 'pediatrics' : 'adult';
      const visitType = booking.metadata?.clinicVisitType === 'follow_up' ? 'follow_up' : 'general_consultation';
      const item = appointment(booking, department, visitType, existing?.appointment.reference);
      cal.appointments[item.reference] = { uid: booking.uid, email, appointment: item, notesRecorded: savedDetailsMatch(booking, { department, visitType, reasonForVisit: normalizeVisitReason(booking.metadata?.clinicReasonForVisit) || undefined }), createdHere: existing?.createdHere ?? false };
      return item;
    });
    cal.foundReferences = found.map(item => item.reference);
    if (found.length === 1 && cal.selected !== found[0].reference) {
      cal.selected = found[0].reference;
      delete cal.offer;
      delete state.call.slotChoice;
      state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
    }
    return found;
  });
  if (!appointments) return { status: 'verification_required' };
  if (appointments === 'operation_pending') return { status: 'outcome_unknown' };
  return { status: appointments.length ? 'found' : 'not_found', message: appointments.length ? 'Upcoming or awaiting-confirmation appointments for the verified contact.' : 'No upcoming or awaiting-confirmation appointments were found for the verified contact. This does not search past or cancelled history.', appointments, ...(appointments.length === 1 ? { appointment: appointments[0] } : {}) };
}
async function change(session: string, body: Record<string, unknown>, kind: 'reschedule' | 'cancel'): Promise<CalResult> {
  const input = record(body.input);
  if (input.confirmed !== true || typeof input.reference !== 'string' || (kind === 'reschedule' && typeof input.slotId !== 'string')) return { status: 'confirmation_required' };
  const verified = await getVerifiedClinicEmail(session);
  const start = await withClinicState(session, state => {
    const cal = state.call.cal ??= initial();
    const selected = cal.selected ? cal.appointments[cal.selected] : undefined;
    if (!selected || selected.appointment.reference !== input.reference) return { result: { status: 'not_found' } };
    if (!selected.createdHere && selected.email !== verified) return { result: { status: 'verification_required' } };
    if (cal.operation && ['pending', 'uncertain'].includes(cal.operation.status)) return { result: { status: 'outcome_unknown' } };
    if (kind === 'reschedule' && state.call.slotChoice && state.call.slotChoice.id !== input.slotId) return { result: { status: 'selection_changed', message: 'The selected opening changed. Read the current selection and confirm it again.' } };
    if (selected.appointment.status === 'cancelled') return { result: { status: 'cancelled', appointment: selected.appointment } };
    if (kind === 'reschedule' && selected.appointment.id === input.slotId) return { result: { status: 'rescheduled', appointment: selected.appointment } };
    const offer = cal.offer;
    const replacement = offer?.options.find(s => s.id === input.slotId);
    if (kind === 'reschedule' && (!offer || offer.expires < Date.now() || !replacement || !fitsClinicHours(replacement) || offer.previousReference !== selected.appointment.reference || offer.search.department !== selected.appointment.department || offer.search.visitType !== selected.appointment.visitType)) return { result: { status: 'search_again' } };
    const id = randomUUID();
    cal.operation = { id, kind, reference: selected.appointment.reference, slotId: replacement?.id, status: 'pending', startedAt: Date.now(),
      ...(kind === 'reschedule' && selected.notesRecorded ? { bookingDetails: { department: selected.appointment.department, visitType: selected.appointment.visitType, reasonForVisit: selected.appointment.reasonForVisit } } : {}) };
    state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
    return { id, selected, replacement };
  });
  if ('result' in start) return start.result!;
  let writeStarted = false;
  try {
    const fresh = ownedCalBooking((await calRequest('bookings/' + encodeURIComponent(start.selected.uid))).data, start.selected.email);
    if (!fresh) return finish(session, start.id, { status: 'not_found' });
    if (fresh.status === 'cancelled') {
      const item = await storeBooking(session, fresh, start.selected.appointment.department, start.selected.appointment.visitType, start.selected.appointment.reference, { operationId: start.id });
      return finish(session, start.id, { status: 'cancelled', appointment: item });
    }
    if (Date.parse(fresh.start) !== Date.parse(start.selected.appointment.startsAt)
      || (kind === 'reschedule' && start.selected.notesRecorded && !savedDetailsMatch(fresh, start.selected.appointment))) {
      const item = await storeBooking(session, fresh, start.selected.appointment.department, start.selected.appointment.visitType, start.selected.appointment.reference, { operationId: start.id });
      return finish(session, start.id, { status: 'appointment_changed', appointment: item, message: 'The appointment changed outside this call. Read the updated details and get confirmation again.' });
    }
    writeStarted = true;
    const response = await calRequest('bookings/' + encodeURIComponent(start.selected.uid) + '/' + kind, { method: 'POST', body: kind === 'cancel' ? { cancellationReason: 'Caller confirmed cancellation in the clinic demo.' } : { start: start.replacement!.startsAt, rescheduledBy: start.selected.email, reschedulingReason: 'Caller confirmed a replacement time in the clinic demo.' } });
    const booking = ownedCalBooking(response.data, start.selected.email);
    if (!booking || (kind === 'cancel' ? booking.status !== 'cancelled' : Date.parse(booking.start) !== Date.parse(start.replacement!.startsAt))
      || (kind === 'reschedule' && start.selected.notesRecorded && !savedDetailsMatch(booking, start.selected.appointment))) throw new CalError(502, true);
    const item = await storeBooking(session, booking, start.selected.appointment.department, start.selected.appointment.visitType, start.selected.appointment.reference, { operationId: start.id });
    return finish(session, start.id, { status: kind === 'cancel' ? 'cancelled' : item.status === 'pending' ? 'awaiting_confirmation' : 'rescheduled', appointment: item });
  } catch (error) {
    return finish(session, start.id, writeStarted ? writeFailure(error) : safeFailure(error));
  }
}
// Called by the signed browser session with the completed RTC turns. No calendar write here.
export function recordClinicBookingReply(session: string, body: Record<string, unknown>) {
  const { readBack, reply, turnId } = body;
  if (typeof readBack !== 'string' || readBack.length > 1500 || typeof reply !== 'string' || reply.length > 500 ||
      typeof turnId !== 'number' || !Number.isSafeInteger(turnId) || turnId < 0) return { status: 'invalid_request' };
  return withClinicState(session, state => {
    const offer = state.call.cal?.offer;
    if (!offer?.review || offer.expires <= Date.now() || turnId <= (state.call.lastBookingReplyTurn ?? -1)) return { status: 'review_required' };
    if (spokenWords(readBack) !== spokenWords(offer.review.readBack)) return { status: 'review_required' };
    state.call.lastBookingReplyTurn = turnId;
    offer.review.approved = agreesToBook(reply);
    return { status: offer.review.approved ? 'confirmed' : 'review_required' };
  });
}

export async function calClinicAction(session: string, body: Record<string, unknown>): Promise<CalResult> {
  try {
    switch (body.action) {
      case 'search': return await search(session, body);
      case 'book': return await book(session, body);
      case 'booking_status': return await checkBooking(session);
      case 'current_appointment': return await showCurrent(session);
      case 'find_my_appointments': return await lookupOwn(session);
      case 'lookup_appointment':
      case 'lookup_appointment_by_time': return { status: 'verification_required', message: 'Names and booking references do not verify identity. Use verified email lookup.' };
      case 'select_appointment': {
        const reference = body.reference;
        const verified = await getVerifiedClinicEmail(session);
        return withClinicState(session, state => {
          const cal = state.call.cal;
          if (typeof reference !== 'string' || !cal?.appointments[reference]) return { status: 'not_found' };
          if (!cal.appointments[reference].createdHere && cal.appointments[reference].email !== verified) return { status: 'verification_required' };
          if (cal.operation && ['pending', 'uncertain'].includes(cal.operation.status)) return { status: 'outcome_unknown' };
          cal.selected = reference;
          delete cal.offer;
          delete state.call.slotChoice;
          state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
          return { status: 'found', appointment: cal.appointments[reference].appointment };
        });
      }
      case 'reschedule': return await change(session, body, 'reschedule');
      case 'cancel': return await change(session, body, 'cancel');
      case 'reset_intake': return withClinicState(session, state => {
        const cal = state.call.cal;
        if (cal?.operation && ['pending', 'uncertain'].includes(cal.operation.status)) return { status: 'outcome_unknown' };
        if (cal) { delete cal.selected; delete cal.offer; delete cal.operation; }
        delete state.call.slotChoice;
        state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
        return { status: 'ready' };
      });
      default: return { status: 'invalid_request' };
    }
  } catch (error) { return safeFailure(error); }
}
export async function getCalReceipt(session: string) {
  const verified = await getVerifiedClinicEmail(session);
  return withClinicState(session, state => {
    const cal = state.call.cal;
    const selected = cal?.selected ? cal.appointments[cal.selected] : undefined;
    const item = selected && (selected.createdHere || selected.email === verified) ? selected.appointment : undefined;
    const appointments = (cal?.foundReferences ?? []).flatMap(reference => {
      const entry = cal?.appointments[reference];
      return entry && (entry.createdHere || entry.email === verified) ? [entry.appointment] : [];
    });
    return { appointment: item ?? null, appointments, shownAt: item?.bookedAt, checking: cal?.operation?.status === 'pending' || cal?.operation?.status === 'uncertain', frontDesk: (state.call.frontDeskUntil || 0) > Date.now(), options: cal?.offer?.options ?? [], revision: state.call.rtm?.revision ?? 0, provider: 'cal' as const };
  });
}
