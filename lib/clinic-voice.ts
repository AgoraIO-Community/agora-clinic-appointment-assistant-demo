import { record } from './cal-provider';
import { dateWeekday } from './clinic-dates';
import { containsWebAddress, normalizeVisitReason } from './clinic-intake';
import type { VoicePreferences } from './clinic-preferences';
import type { Appointment, Slot, SlotSearch } from './clinic-schedule';
import type { ClinicState } from './clinic-store';


function when(input: Record<string, unknown>) {
  const date = typeof input.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(input.date) ? input.date : undefined;
  const weekday = typeof input.weekday === 'string' && /^(?:mon|tues|wednes|thurs|fri|satur|sun)day$/.test(input.weekday) ? input.weekday : undefined;
  return { date, weekday, time: clock(input.time) };
}

function clock(value: unknown) {
  return typeof value === 'string' && /^(?:09|1[0-6]):[0-5]\d$/.test(value) ? value : undefined;
}

export function recordPreferences(state: ClinicState, body: Record<string, unknown>) {
  const { preferences: previous, cal } = state.call;
  if (!previous || typeof body.turnId !== 'number' || previous.turnId >= body.turnId) return;
  const visitType = body.visitType === 'general_consultation' || body.visitType === 'follow_up' ? body.visitType : undefined;
  const reason = normalizeVisitReason(body.reasonForVisit);
  const facts: VoicePreferences = {
    turnId: body.turnId, visitType: visitType ?? previous.visitType, statedVisit: !!visitType,
    department: body.department === 'adult' || body.department === 'pediatrics' ? body.department : undefined,
    ...when(body), original: body.original ? when(record(body.original)) : undefined,
    earliest: body.earliest === true, excludedTime: clock(body.excludedTime),
    after: clock(body.after), before: clock(body.before),
    period: body.period === 'morning' || body.period === 'afternoon' ? body.period : undefined,
    sameTime: body.sameTime === true, ambiguous: body.ambiguous === true, stop: body.stop === true,
    request: body.request === 'cancel' || body.request === 'reset_intake' || body.request === 'discard_changes' ? body.request : undefined,
    reasonForVisit: reason && !containsWebAddress(reason) && !reason.includes('@') ? reason : body.reasonForVisit === '' ? '' : undefined,
  };
  state.call.preferences = facts;
  if (cal?.operation?.status === 'pending' || cal?.operation?.status === 'uncertain' || cal?.editing) return;
  if (facts.stop) {
    if (cal) {
      delete cal.offer;
      delete cal.changingAppointment;
      delete cal.draftReason;
    }
    delete state.call.slotChoice;
    delete state.call.availabilityPending;
    state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
    return;
  }
  const selected = cal?.selected && cal.appointments[cal.selected];
  const revised = reviseTentativeOffer(state, facts);
  if ((!selected || selected.appointment.status === 'cancelled') && facts.reasonForVisit !== undefined) {
    const draft = state.call.cal ??= { appointments: {} };
    draft.draftReason = facts.reasonForVisit || undefined;
    if (draft.offer) draft.offer.reasonForVisit = draft.draftReason;
  }
  return revised;
}

// A model change can arrive before the final browser turn. In that case block
// the old review now, but wait for the caller's actual scheduling facts.
export function reviseTentativeOffer(state: ClinicState, facts?: VoicePreferences) {
  const { cal } = state.call;
  const offer = cal?.offer;
  const previousId = offer?.review?.id ?? offer?.supersededReviewId;
  if (!cal || !offer || !previousId || offer.previousReference || cal.changingAppointment ||
      cal.foundReferences?.length || cal.editing || (cal.selected && cal.appointments[cal.selected]?.appointment.status !== 'cancelled') ||
      cal.operation?.status === 'pending' || cal.operation?.status === 'uncertain') return false;

  const slot = offer.options.find(item => item.id === offer.review?.slotId);
  const date = slot?.date ?? offer.search.date;
  const time = slot?.time ?? offer.search.preferredTime;
  const visitType = facts?.statedVisit ? facts.visitType : undefined;
  const incompatible = facts && (facts.ambiguous || facts.excludedTime === time ||
    (facts.after && time <= facts.after) || (facts.before && time >= facts.before) ||
    (facts.period && time && facts.period !== (time < '12:00' ? 'morning' : 'afternoon')));
  if (facts && !incompatible && (!facts.date || facts.date === date) && (!facts.time || facts.time === time) &&
      (!facts.department || facts.department === offer.search.department) && (!visitType || visitType === offer.search.visitType) &&
      (facts.reasonForVisit === undefined || facts.reasonForVisit === (offer.reasonForVisit ?? ''))) return false;

  // No selectable slots survive a correction, including a failed recheck.
  if (!facts && state.call.preferences) {
    // A change decision can precede the new transcript. Do not let a search
    // use the old turn's exact time as evidence for a fresh proposal.
    const { turnId, visitType } = state.call.preferences;
    state.call.preferences = { turnId, visitType };
  }
  offer.supersededReviewId = previousId;
  offer.search = {
    date: facts?.date ?? date, preferredTime: facts?.time ?? (facts && !incompatible ? time : ''),
    department: facts?.department ?? offer.search.department, visitType: visitType ?? offer.search.visitType,
    period: facts?.period ?? 'any', avoidTimes: facts?.excludedTime ? [facts.excludedTime] : [],
  };
  offer.options = [];
  if (facts?.time && !facts.date && date) facts.date = date;
  delete offer.review;
  delete state.call.slotChoice;
  delete state.call.availabilityPending;
  state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
  return true;
}

export function fitsPreference(slot: Slot, facts: VoicePreferences) {
  return (!facts.date || slot.date === facts.date) && (!facts.time || slot.time === facts.time)
    && (!facts.period || facts.period === (slot.time < '12:00' ? 'morning' : 'afternoon'))
    && slot.time !== facts.excludedTime && (!facts.after || slot.time > facts.after) && (!facts.before || slot.time < facts.before);
}

// Check inside the same state transaction that would replace or discard a proposal.
export function voiceActionConflict(state: ClinicState, body: Record<string, unknown>, appointment?: Appointment) {
  if (body.audience !== 'voice') return;
  const facts = state.call.preferences;
  const action = body.action === 'booking_decision' ? 'discard_changes' : body.action;
  const requested = facts?.stop ? 'discard_changes' : facts?.request;
  const clarify = {
    status: 'clarification_required',
    message: 'Keep the current appointment and draft. Clarify the requested action before proposing any change.',
  };
  if (!facts || facts.turnId < 0 || facts.ambiguous || requested !== action) return clarify;
  if (appointment && (!fitsPreference(appointment, facts) || facts.reasonForVisit !== undefined ||
      (facts.weekday && facts.weekday !== dateWeekday(appointment.date)) ||
      (facts.statedVisit && facts.visitType !== appointment.visitType) ||
      (facts.department && facts.department !== appointment.department))) return clarify;
}

export function voiceSearch(search: SlotSearch, facts: VoicePreferences, options: Slot[]) {
  const first = options[0];
  const delegated = facts.earliest && first?.time === search.preferredTime && first.date === search.date;
  if (facts.ambiguous || facts.stop || facts.request === 'cancel' || (facts.date && search.date && facts.date !== search.date)
    || (search.preferredTime && search.preferredTime !== facts.time && !delegated)
    || search.avoidTimes.some(time => time !== facts.excludedTime)) return;
  const preferredTime = facts.time || search.preferredTime;
  const period = facts.period ?? search.period;
  if (preferredTime && period !== 'any' && period !== (preferredTime < '12:00' ? 'morning' : 'afternoon')) return;
  const matchingDates = new Set(options.filter(slot => fitsPreference(slot, facts)).map(slot => slot.date));
  const date = facts.date || search.date || (preferredTime && matchingDates.size === 1 ? [...matchingDates][0] : '');
  if (preferredTime && !facts.date && matchingDates.size > 1 && !delegated) return;
  return { ...search, date, period, preferredTime, avoidTimes: facts.excludedTime ? [facts.excludedTime] : [] };
}

export function conflictsWithSpeech(input: Record<string, unknown>, facts: VoicePreferences) {
  const date = input.date || facts.date;
  return facts.stop || facts.ambiguous || facts.request === 'cancel' || (input.date && facts.date && input.date !== facts.date)
    || (input.time && facts.time && input.time !== facts.time)
    || (input.weekday && date && dateWeekday(String(date)) !== String(input.weekday).toLowerCase())
    || (input.visitType && facts.statedVisit && input.visitType !== facts.visitType)
    || (input.department && facts.department && input.department !== facts.department);
}

export const clarifyChoice = {
  status: 'clarification_required',
  message: 'The request is ambiguous or differs from what the caller said. Ask for the intended date or start time. Do not ask for confirmation or report availability.',
};
