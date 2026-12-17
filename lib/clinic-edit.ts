import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { record } from './cal-provider';
import { OFFER_LIFETIME_MS } from './clinic-availability';
import type { CalCallState, CalResult, StoredAppointment, VisitDetails, VisitReview } from './clinic-cal';
import { maskedEmail, normalizeClinicEmail, validClinicContact, type ClinicContact } from './clinic-identity';
import { containsWebAddress, normalizeVisitReason } from './clinic-intake';
import { cancellationReview, prepareBookingReview, prepareMoveReview, updateReview } from './clinic-review';
import { clinicSearchDateRange, type Slot, type SlotSearch } from './clinic-schedule';
import { dateWeekday } from './clinic-dates';
import { clarifyChoice, conflictsWithSpeech, voiceActionConflict } from './clinic-voice';
import { findEditingSlot } from './clinic-slots';
import { withClinicState, type ClinicState } from './clinic-store';

const pending = { status: 'outcome_unknown', message: 'Check the outstanding request before making changes.' };
const changed = { status: 'selection_changed', message: 'The selection changed. Review the current appointment before continuing.' };
const invalid = { status: 'invalid_request', message: 'Check the changed fields and try again.' };

export function canAccessVisit(state: ClinicState, item: StoredAppointment) {
  const grant = state.call.identity?.grant;
  return item.email === state.call.contact?.email && (item.createdHere ||
    (grant?.email === item.email && grant.expiresAt > Date.now()));
}

export function replacementEmailVerified(state: ClinicState, email: string) {
  const grant = state.call.replacementIdentity?.grant;
  return grant?.email === email && grant.expiresAt > Date.now();
}

export function hasUnresolvedWrite(cal?: CalCallState) {
  return cal?.operation?.status === 'pending' || cal?.operation?.status === 'uncertain';
}

export function currentReview(state: ClinicState) {
  const cal = state.call.cal;
  const offer = cal?.offer;
  if (!offer?.review || !cal || offer.expires <= Date.now() || cal.editing || state.call.availabilityPending !== undefined) return;
  const reference = offer.previousReference;
  if (reference && (cal.selected !== reference || !cal.appointments[reference] ||
    !canAccessVisit(state, cal.appointments[reference]))) return;
  return offer.review;
}

function selectedVisit(cal?: CalCallState) {
  const selected = cal?.selected ? cal.appointments[cal.selected] : undefined;
  return selected?.appointment.status === 'cancelled' ? undefined : selected;
}

function editDefaults(state: ClinicState) {
  const { cal, slotChoice, contact } = state.call;
  const saved = selectedVisit(cal);
  const offer = cal?.offer;
  const review = offer?.review;
  const edit = review?.edit;
  const selection = slotChoice ?? offer?.options.find(slot => slot.id === review?.slotId);
  const target = edit?.target ?? selection ?? saved?.appointment;
  const fields = edit?.details ?? saved?.appointment ?? offer?.search;
  const reasonForVisit = edit ? edit.details.reasonForVisit : saved ? saved.appointment.reasonForVisit
    : offer?.reasonForVisit ?? review?.reasonForVisit;
  return {
    saved, target, reasonForVisit,
    department: fields?.department, visitType: fields?.visitType,
    patientName: edit?.contact.patientName ?? saved?.appointment.patientName ?? contact?.patientName,
    email: edit?.contact.email ?? contact?.email,
  };
}

// Only the signed browser snapshot gets form defaults. The agent never receives email addresses.
export function editSnapshot(state: ClinicState) {
  const { saved, target, patientName, email, department, visitType, reasonForVisit } = editDefaults(state);
  if (!patientName || !email || (saved && !canAccessVisit(state, saved))) return;
  if (!saved && (state.call.cal?.changingAppointment || (state.call.cal?.foundReferences?.length && !state.call.cal.selected))) return;
  return {
    editing: !!state.call.cal?.editing, patientName, maskedEmail: maskedEmail(email),
    reference: saved?.appointment.reference, slotId: target?.id,
    date: target?.date, time: target?.time, department, visitType, reasonForVisit,
    version: state.call.availabilityRequest ?? 0,
  };
}

function invalidate(state: ClinicState) {
  state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
  delete state.call.availabilityPending;
}

function reviewResult(review: VisitReview): CalResult {
  return {
    status: 'confirmation_required', reviewId: review.id, readBack: review.readBack,
    message: 'Say exactly the complete readBack, including the patient name, the change and the question. Wait for consent. Nothing has been submitted.',
  };
}

export function discardChanges(session: string, body: Record<string, unknown>) {
  return withClinicState(session, state => {
    const cal = state.call.cal;
    if (hasUnresolvedWrite(cal)) return pending;
    const conflict = voiceActionConflict(state, body);
    if (conflict) return conflict;
    if (body.reviewId && cal?.offer?.review?.id !== body.reviewId) return changed;
    if (body.version !== undefined && body.version !== (state.call.availabilityRequest ?? 0)) return changed;
    if (body.action === 'close_editor' && cal?.editing) {
      delete cal.editing;
      const review = cal.offer?.review;
      if (review) {
        review.id = randomUUID();
        review.preparedAt = Date.now();
        delete review.heardReply;
        delete review.decision;
        review.approved = false;
      }
      invalidate(state);
      return { status: 'editing_closed' };
    }
    if (body.action === 'close_editor') return changed;
    if (cal) {
      delete cal.offer;
      delete cal.editing;
      delete cal.draftReason;
      delete cal.changingAppointment;
      if (!cal.selected) delete cal.foundReferences;
    }
    delete state.call.slotChoice;
    delete state.call.replacementIdentity;
    const facts = state.call.preferences;
    if (facts) state.call.preferences = { turnId: facts.turnId, visitType: facts.visitType };
    invalidate(state);
    return { status: 'discarded', message: 'The proposed changes were discarded. No calendar change was made. Stop scheduling and wait.' };
  });
}

function offerFor(target: Slot, details: VisitDetails, original?: StoredAppointment): NonNullable<CalCallState['offer']> {
  const search: SlotSearch = {
    date: target.date, preferredTime: target.time, department: details.department, visitType: details.visitType,
    period: 'any', avoidTimes: [],
  };
  return {
    search, options: [], expires: Date.now() + OFFER_LIFETIME_MS,
    previousReference: original?.appointment.reference, reasonForVisit: details.reasonForVisit,
  };
}

export function prepareCancellation(session: string, body: Record<string, unknown>) {
  const input = record(body.input);
  return withClinicState(session, state => {
    const cal = state.call.cal;
    if (!cal?.selected || input.reference !== cal.selected) return { status: 'select_existing_appointment' };
    const original = cal.appointments[cal.selected];
    if (!original || !canAccessVisit(state, original)) return { status: 'verification_required' };
    if (hasUnresolvedWrite(cal)) return pending;
    const item = original.appointment;
    if (item.status === 'cancelled') return { status: 'cancelled', appointment: item };
    if (Date.parse(item.startsAt) <= Date.now()) return { status: 'appointment_changed' };
    const conflict = voiceActionConflict(state, body, item);
    if (conflict) return conflict;
    const existing = currentReview(state);
    if (existing?.cancel?.reference === item.reference && existing.cancel.originalSlotId === item.id) return reviewResult(existing);
    invalidate(state);
    delete state.call.slotChoice;
    delete cal.editing;
    delete cal.changingAppointment;
    cal.offer = offerFor(item, item, original);
    cal.offer.review = cancellationReview(item);
    return reviewResult(cal.offer.review);
  });
}

function updateContact(state: ClinicState, contact: ClinicContact) {
  if (state.call.contact?.email !== contact.email) {
    state.call.identity = state.call.replacementIdentity;
    delete state.call.replacementIdentity;
    if (state.call.cal) {
      delete state.call.cal.foundReferences;
      delete state.call.cal.selected;
      delete state.call.cal.operation;
      state.call.cal.appointments = {};
    }
  }
  state.call.contact = contact;
}

function readEdit(state: ClinicState, input: Record<string, unknown>, voice: boolean) {
  const { cal, contact } = state.call;
  const base = editDefaults(state);
  const { saved } = base;
  const correction = cal?.offer?.supersededReviewId;
  // A proposal ID echoed by the model can only identify this unsaved draft.
  // It never grants access to an appointment or authorizes confirmation.
  if (voice && !saved && correction && input.reference === correction) delete input.reference;
  if (!contact || !base.email || !base.patientName) return { error: { status: 'contact_required' } };
  if (hasUnresolvedWrite(cal)) return { error: pending };
  if (saved && !canAccessVisit(state, saved)) return { error: { status: 'verification_required' } };
  if (!saved && (cal?.changingAppointment || (cal?.foundReferences?.length && !cal.selected))) {
    return { error: { status: 'select_existing_appointment' } };
  }
  if ((!voice || input.reference !== undefined) && input.reference !== saved?.appointment.reference || (input.version !== undefined &&
    input.version !== (state.call.availabilityRequest ?? 0))) return { error: changed };
  if (input.slotId && input.slotId !== base.target?.id) return { error: changed };
  if (voice && ('patientName' in input || 'newEmail' in input)) return { error: invalid };
  const patientName = input.patientName ?? base.patientName;
  const newEmail = input.newEmail ?? base.email;
  if (typeof patientName !== 'string' || typeof newEmail !== 'string' || !/\p{L}/u.test(patientName)
    || containsWebAddress(patientName) || !validClinicContact({ patientName, email: newEmail })) return { error: invalid };
  const proposed = { patientName: patientName.trim().replace(/\s+/g, ' '), email: normalizeClinicEmail(newEmail) };
  if (proposed.email !== contact.email && !replacementEmailVerified(state, proposed.email)) {
    return { error: { status: 'verify_new_email', message: 'Verify the new email privately on screen.' } };
  }
  return { base, proposed };
}

export async function prepareVisitEdit(session: string, body: Record<string, unknown>): Promise<CalResult> {
  const voice = body.audience === 'voice';
  const draft = await withClinicState(session, state => {
    const input = { ...record(body.input) };
    const edit = readEdit(state, input, voice);
    if (edit.error) return { result: edit.error };
    const cal = state.call.cal ??= { appointments: {} };
    const { base, proposed } = edit;
    const facts = state.call.preferences;
    if (voice && facts && !input.openEditor) {
      const saved = base.saved?.appointment;
      if (conflictsWithSpeech(input, facts) ||
          (facts.original?.date && facts.original.date !== saved?.date) ||
          (facts.original?.time && facts.original.time !== saved?.time) ||
          (facts.original?.weekday && (!saved || dateWeekday(saved.date) !== facts.original.weekday))) {
        return { result: clarifyChoice };
      }
      if (input.time && input.time !== base.target?.time && input.time !== facts.time) return { result: clarifyChoice };
      if (input.date && input.date !== base.target?.date && input.date !== facts.date) return { result: clarifyChoice };
      if (facts.sameTime && saved && ((facts.time && facts.time !== saved.time) || (input.time && input.time !== saved.time))) {
        return { result: clarifyChoice };
      }
      if (facts.statedVisit) input.visitType = facts.visitType;
      if (facts.department) input.department = facts.department;
      if (facts.reasonForVisit !== undefined) input.reasonForVisit = facts.reasonForVisit;
      if (facts.date) input.date = facts.date;
      if (facts.time) input.time = facts.time;
    }
    if (input.openEditor === true) {
      // Freeze the proposal while a patient is editing. Old speech and late clicks cannot approve it.
      cal.editing = true;
      invalidate(state);
      return { result: { status: 'editing', message: 'Ask the patient to make the changes privately on screen.' } };
    }
    if (!base.target && !cal.offer) {
      if (voice || input.department || input.visitType || input.reasonForVisit || input.date || input.time) {
        return { result: { status: 'selection_required', message: 'Choose a time or select an existing visit first.' } };
      }
      updateContact(state, proposed);
      delete cal.editing;
      invalidate(state);
      return { result: { status: 'contact_updated' } };
    }
    const department = input.department ?? base.department;
    const visitType = input.visitType ?? base.visitType;
    const reason = input.reasonForVisit === undefined ? base.reasonForVisit : normalizeVisitReason(input.reasonForVisit);
    if ((department !== 'adult' && department !== 'pediatrics') ||
        (visitType !== 'general_consultation' && visitType !== 'follow_up') ||
        reason === null || (reason && containsWebAddress(reason)) ||
        (input.reasonForVisit !== undefined && typeof input.reasonForVisit !== 'string')) return { result: invalid };
    const details: VisitDetails = { department, visitType, reasonForVisit: reason };
    if (voice && facts && ((visitType !== base.visitType && !facts.statedVisit) ||
        (base.saved && facts.turnId >= 0 && department !== base.department && !facts.department) ||
        (base.saved && facts.turnId >= 0 && reason !== base.reasonForVisit && facts.reasonForVisit === undefined))) {
      return { result: { status: 'clarification_required', message: 'Ask which visit details the caller wants to change.' } };
    }
    const correction = cal.offer?.supersededReviewId ? cal.offer.search : undefined;
    if (!base.target && cal.offer && !correction && input.time === undefined && input.date === undefined) {
      // Both departments share one calendar. Relabel just the existing unreserved candidates.
      updateContact(state, proposed);
      cal.offer.search = { ...cal.offer.search, department, visitType };
      cal.offer.options = cal.offer.options.map(slot => ({ ...slot, department }));
      cal.offer.reasonForVisit = reason;
      cal.draftReason = reason;
      if (facts) facts.visitType = visitType;
      delete cal.editing;
      invalidate(state);
      return { result: { status: 'intake_updated', message: 'Visit details updated. Ask for an opening. Nothing has been booked.' } };
    }
    const date = input.date ?? base.target?.date ?? cal.offer?.search.date;
    const time = input.time ?? base.target?.time ?? correction?.preferredTime;
    if (correction && !time) return { result: clarifyChoice };
    const { min, max } = clinicSearchDateRange();
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < min || date > max ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
        typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return { result: invalid };
    const before = base.saved?.appointment;
    const replacing = before && (before.patientName !== proposed.patientName || base.saved?.email !== proposed.email
      || before.department !== department || before.visitType !== visitType || before.reasonForVisit !== reason);
    if (replacing && (before.status !== 'booked' || before.intakeRecorded === false || !base.saved?.notesRecorded)) {
      return { result: { status: 'staff_required', message: 'Contact the front desk to change these visit details. The original visit is unchanged.' } };
    }
    if (before && !replacing && date === before.date && time === before.time) {
      if (!voice) return { result: { status: 'unchanged', message: 'Those details already match the saved appointment.' } };
      // The agent may retry the edit instead of checking a lost confirmation response.
      // Only replay the receipt for that exact reply and the still-current appointment.
      const operation = cal.operation;
      const hasEdit = ['visitType', 'department', 'reasonForVisit', 'date', 'time'].some(key => input[key] !== undefined);
      if (hasEdit && facts && operation?.replyTurn === facts.turnId && operation.status === 'complete' &&
          operation.result?.status === 'updated' && isDeepStrictEqual(operation.result.appointment, before)) {
        return { result: { ...operation.result, message: 'The confirmed update succeeded. Report the saved appointment. No further action is needed.' } };
      }
      return { result: { status: 'unchanged', appointment: before, message: 'The saved appointment already has the requested details. Describe its current state only.' } };
    }
    invalidate(state);
    const version = state.call.availabilityRequest;
    const previousReview = cal.offer?.review;
    if (previousReview) {
      previousReview.id = randomUUID();
      delete previousReview.heardReply;
      delete previousReview.decision;
      previousReview.approved = false;
    }
    state.call.availabilityPending = version;
    return { base, proposed, details, date, time, version, replacing };
  });
  if (draft.result) return draft.result;
  const { base, proposed, details, date, time, version, replacing } = draft;
  const original = base.saved;
  try {
    const target = await findEditingSlot(date, time, details.department, original?.uid);
    return await withClinicState(session, state => {
      const cal = state.call.cal;
      if (!cal || state.call.availabilityRequest !== version || !isDeepStrictEqual(selectedVisit(cal), original)) return changed;
      if (hasUnresolvedWrite(cal)) return pending;
      if (original && !canAccessVisit(state, original)) return { status: 'verification_required' };
      if (proposed.email !== state.call.contact?.email && !replacementEmailVerified(state, proposed.email)) {
        return { status: 'verify_new_email' };
      }
      if (!target) return { status: 'replacement_unavailable', message: 'That time is unavailable. Choose another time. No calendar change was made.' };
      const offer = offerFor(target, details, original);
      cal.offer = offer;
      delete cal.editing;
      if (!original) {
        updateContact(state, proposed);
        cal.draftReason = details.reasonForVisit;
        if (state.call.preferences) state.call.preferences.visitType = details.visitType;
        offer.options = [target];
        state.call.slotChoice = target;
        return reviewResult(prepareBookingReview(offer, target, proposed.patientName, details.reasonForVisit));
      }
      cal.changingAppointment = true;
      if (replacing) {
        delete state.call.slotChoice;
        offer.review = updateReview({ original, contact: proposed, target, details });
        return reviewResult(offer.review);
      }
      offer.options = [target];
      state.call.slotChoice = target;
      return reviewResult(prepareMoveReview(offer, original.appointment, target));
    });
  } finally {
    await withClinicState(session, state => {
      if (state.call.availabilityPending === version) delete state.call.availabilityPending;
    });
  }
}
