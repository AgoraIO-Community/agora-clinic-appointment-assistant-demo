import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { CLINIC_DEPARTMENTS, CLINIC_TIME_ZONE, CLINIC_AVAILABILITY_WINDOW_DAYS, VISIT_TYPES, type Appointment, type ClinicDepartment, type Slot, type SlotResults, type SlotSearch } from './clinic-schedule';
import { normalizeVisitReason } from './clinic-intake';
import { MAX_WORKSPACE_SLOTS, OFFER_LIFETIME_MS, summarizeClinicAvailability } from './clinic-availability';
import { SESSION_MS, withClinicState, type ClinicState, type BookingSelection, type BookingResult, type BookingContact } from './clinic-store';

const TIMES: Record<ClinicDepartment, readonly string[]> = {
  adult: ['09:30', '11:00', '14:00', '15:00'],
  pediatrics: ['10:00', '11:00', '14:00', '15:30'],
};
const APPOINTMENT_MINUTES = 30;
const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: CLINIC_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
const offsetFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: CLINIC_TIME_ZONE, timeZoneName: 'longOffset',
});

function signature(value: string) {
  const secret = process.env.NEXT_AGORA_APP_CERTIFICATE?.trim();
  if (!secret) throw new Error('Missing required environment variable: NEXT_AGORA_APP_CERTIFICATE');
  return createHmac('sha256', secret).update('clinic-booking:' + value).digest('hex');
}

export function createClinicSession() {
  const value = randomUUID() + '.' + (Date.now() + SESSION_MS);
  return value + '.' + signature(value);
}

export function getClinicSession(token: string) {
  const [id, expires, hash, extra] = token.split('.');
  if (extra !== undefined || !id || !expires || !hash || !/^[a-f0-9]{64}$/.test(hash) || Number(expires) <= Date.now()) return null;
  const expected = Buffer.from(signature(id + '.' + expires), 'hex');
  return timingSafeEqual(expected, Buffer.from(hash, 'hex')) ? id : null;
}

function selectedAppointment(state: ClinicState) {
  const reference = state.call.selected?.reference;
  return reference ? state.appointments[reference] : undefined;
}

function showAppointment(state: ClinicState, appointment: Appointment, now = Date.now()) {
  state.call.selected = { reference: appointment.reference, shownAt: now };
  delete state.call.frontDeskUntil;
}

function availableSlots(state: ClinicState, department: ClinicDepartment, now: Date) {
  const dayOne = Date.parse(dateFormatter.format(now) + 'T00:00:00Z');
  const reserved = new Set<string>();
  for (const [reference, appointment] of Object.entries(state.appointments)) {
    if (Date.parse(appointment.endsAt) <= now.getTime()) delete state.appointments[reference];
    else if (appointment.status !== 'cancelled') reserved.add(appointment.id);
  }

  const slots: Slot[] = [];
  for (let day = 0; day < CLINIC_AVAILABILITY_WINDOW_DAYS; day += 1) {
    const utcDay = new Date(dayOne + day * 86400000);
    if (utcDay.getUTCDay() === 0 || utcDay.getUTCDay() === 6) continue;
    const date = utcDay.toISOString().slice(0, 10);
    const offset = offsetFormatter.formatToParts(new Date(date + 'T16:00:00Z'))
      .find((part) => part.type === 'timeZoneName')!.value.slice(3);
    for (const time of TIMES[department]) {
      const start = Date.parse(date + 'T' + time + ':00' + offset);
      const startsAt = new Date(start).toISOString();
      const id = department + ':' + startsAt;
      if (start <= now.getTime() || reserved.has(id)) continue;
      slots.push({ id, department, date, time, startsAt, endsAt: new Date(start + APPOINTMENT_MINUTES * 60000).toISOString() });
    }
  }
  return slots;
}

function findSlots(state: ClinicState, search: SlotSearch, now: Date): SlotResults {
  const withinPeriod = (slot: Slot) => search.period === 'any' || (slot.time < '12:00' ? search.period === 'morning' : search.period === 'afternoon');
  const candidates = availableSlots(state, search.department, now)
    .filter((slot) => (!search.date || slot.date >= search.date) && !search.avoidTimes.includes(slot.time));
  const matches = candidates.filter((slot) =>
    (!search.date || search.date === slot.date) && withinPeriod(slot) &&
    (!search.preferredTime || slot.time === search.preferredTime),
  );
  const sameDay = candidates.filter((slot) => (!search.date || slot.date === search.date) && withinPeriod(slot));
  const alternatives = sameDay.length ? sameDay : candidates.filter(withinPeriod);
  const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const preferred = search.preferredTime ? toMinutes(search.preferredTime) : undefined;
  const ranked = preferred === undefined ? alternatives : [...alternatives].sort((a, b) =>
    a.date.localeCompare(b.date) || Math.abs(toMinutes(a.time) - preferred) - Math.abs(toMinutes(b.time) - preferred),
  );
  const allOptions = matches.length ? matches : ranked;
  const options = allOptions.slice(0, MAX_WORKSPACE_SLOTS);
  const truncated = allOptions.length > options.length;
  delete state.call.slotChoice;
  state.call.offer = { search, options, expires: now.getTime() + OFFER_LIFETIME_MS, truncated, previousSlotId: selectedAppointment(state)?.id };
  if (state.call.request?.status === 'complete' && state.call.request.result.status === 'search_again') delete state.call.request;
  return { options: options.slice(0, 3), matches: matches.length > 0, availability: summarizeClinicAvailability(options, truncated) };
}

function bookClinicSlot(state: ClinicState, request: BookingSelection & { contact: BookingContact }, now: Date): BookingResult {
  const { department, visitType, slotId, contact } = request;
  if (state.call.slotChoice && state.call.slotChoice.id !== slotId) return { status: 'selection_changed' } as const;
  const existing = selectedAppointment(state);
  if (existing && existing.status !== 'cancelled') {
    const sameRequest = existing.id === slotId && existing.department === department && existing.visitType === visitType
      && normalizeName(existing.patientName) === normalizeName(contact.patientName) && existing.phoneLastFour === contact.phoneLastFour
      && existing.reasonForVisit === contact.reasonForVisit;
    return sameRequest ? { status: 'booked', appointment: existing } as const : { status: 'booking_conflict' } as const;
  }
  const offer = state.call.offer;
  const slot = offer?.options.find((option) => option.id === slotId);
  if (!offer || offer.expires <= now.getTime() || !slot || offer.search.department !== department || offer.search.visitType !== visitType) return { status: 'search_again' } as const;
  if (!availableSlots(state, department, now).some((option) => option.id === slotId)) {
    return { status: 'slot_taken', ...findSlots(state, offer.search, now) } as const;
  }
  const appointment = {
    ...slot, visitType, reference: 'APPT-' + randomUUID().slice(0, 8).toUpperCase(),
    bookedAt: now.getTime(), patientName: contact.patientName, phoneLastFour: contact.phoneLastFour, reasonForVisit: contact.reasonForVisit,
  };
  state.appointments[appointment.reference] = appointment;
  showAppointment(state, appointment, now.getTime());
  delete state.call.offer;
  delete state.call.slotChoice;
  return { status: 'booked', appointment } as const;
}

function finishPending(state: ClinicState, now: Date) {
  const request = state.call.request;
  if (request?.status === 'pending') {
    const result = bookClinicSlot(state, request, now);
    state.call.request = { department: request.department, visitType: request.visitType, slotId: request.slotId, status: 'complete', result };
  }
}

export function findClinicSlots(session: string, search: SlotSearch, now = new Date()) {
  return withClinicState(session, state => {
    finishPending(state, now);
    return findSlots(state, search, now);
  });
}

export async function submitClinicBooking(session: string, selection: BookingSelection, contact: { patientName: string; phone?: string; reasonForVisit?: string }, now?: Date) {
  const reasonForVisit = normalizeVisitReason(contact.reasonForVisit);
  if (reasonForVisit === null) return { status: 'invalid_request' } as const;
  const ack = await withClinicState(session, state => {
    const previous = state.call.request;
    const sameSelection = previous?.slotId === selection.slotId && previous.department === selection.department && previous.visitType === selection.visitType;
    const patientName = contact.patientName.trim().replace(/\s+/g, ' ');
    const phoneLastFour = contact.phone?.replace(/\D/g, '').slice(-4);
    const sameContact = (saved: BookingContact) => normalizeName(saved.patientName) === normalizeName(patientName)
      && saved.phoneLastFour === phoneLastFour && saved.reasonForVisit === reasonForVisit;
    if (previous?.status === 'pending') {
      if (!sameSelection || !sameContact(previous.contact)) return { status: 'booking_conflict' } as const;
      return { status: 'pending', requestId: previous.requestId } as const;
    }
    if (state.call.slotChoice && state.call.slotChoice.id !== selection.slotId) return { status: 'selection_changed' } as const;
    if (previous?.status === 'complete' && sameSelection) {
      if ('appointment' in previous.result && !sameContact(previous.result.appointment)) return { status: 'booking_conflict' } as const;
      return previous.result;
    }
    const requestId = randomUUID();
    state.call.request = { ...selection, status: 'pending', requestId,
      contact: { patientName, phoneLastFour, reasonForVisit } };
    return { status: 'pending', requestId } as const;
  });
  if (ack.status === 'pending') {
    // Polling also completes the durable request if this process exits after the acknowledgement.
    setImmediate(() => {
      withClinicState(session, state => {
        if (state.call.request?.status === 'pending' && state.call.request.requestId === ack.requestId) {
          finishPending(state, now ?? new Date());
        }
      }).catch(() => console.error('Clinic booking completion deferred to the next status or receipt read.'));
    });
  }
  return ack;
}

export function getClinicBookingStatus(session: string, slotId?: string, now = new Date()) {
  return withClinicState(session, state => {
    if (slotId && state.call.request?.slotId !== slotId) return { status: 'idle' } as const;
    finishPending(state, now);
    return state.call.request?.status === 'complete' ? state.call.request.result : { status: 'idle' } as const;
  });
}

export function showClinicFrontDesk(session: string) {
  return withClinicState(session, state => { state.call.frontDeskUntil = Date.now() + SESSION_MS; });
}

type AppointmentLookup = { reference: string; lastName: string } | { patientName: string; date: string; time: string };

function normalizeName(name: string) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function lookupAppointment(state: ClinicState, lookup?: AppointmentLookup) {
  if (state.call.request?.status === 'pending') {
    finishPending(state, new Date());
    return { status: 'booking_pending' } as const;
  }
  const now = Date.now();
  let appointment: Appointment | undefined;
  if (lookup && 'patientName' in lookup) {
    const name = normalizeName(lookup.patientName);
    for (const candidate of Object.values(state.appointments)) {
      if (candidate.date !== lookup.date || candidate.time !== lookup.time ||
          Date.parse(candidate.endsAt) <= now || normalizeName(candidate.patientName) !== name) continue;
      if (appointment) return { status: 'needs_reference' } as const;
      appointment = candidate;
    }
    if (!appointment) return { status: 'needs_reference' } as const;
  } else {
    appointment = lookup ? state.appointments[lookup.reference.trim().toUpperCase()] : selectedAppointment(state);
    if (!appointment || Date.parse(appointment.endsAt) <= now) return { status: 'not_found' } as const;
    const lastName = normalizeName(appointment.patientName).split(' ').at(-1);
    if (lookup && normalizeName(lookup.lastName) !== lastName) return { status: 'not_found' } as const;
  }
  if (selectedAppointment(state)?.reference !== appointment.reference) {
    delete state.call.request;
    delete state.call.offer;
    delete state.call.slotChoice;
  }
  showAppointment(state, appointment);
  return { status: 'found', appointment } as const;
}

function reschedule(state: ClinicState, reference: string, slotId: string, now: Date) {
  if (state.call.request?.status === 'pending') {
    finishPending(state, new Date());
    return { status: 'booking_pending' } as const;
  }
  const appointment = selectedAppointment(state);
  if (!appointment || appointment.status === 'cancelled' || appointment.reference !== reference.trim().toUpperCase() ||
      Date.parse(appointment.startsAt) <= now.getTime()) return { status: 'not_found' } as const;
  if (state.call.slotChoice && state.call.slotChoice.id !== slotId) return { status: 'selection_changed' } as const;
  if (appointment.id === slotId) return { status: 'rescheduled', appointment } as const;
  const offer = state.call.offer;
  const slot = offer?.options.find(option => option.id === slotId);
  if (!offer || offer.expires <= now.getTime() || !slot || offer.previousSlotId !== appointment.id ||
      offer.search.department !== appointment.department || offer.search.visitType !== appointment.visitType) {
    return { status: 'search_again' } as const;
  }
  if (!availableSlots(state, appointment.department, now).some(option => option.id === slotId)) {
    return { status: 'slot_taken', ...findSlots(state, offer.search, now) } as const;
  }
  const updated = { ...appointment, ...slot };
  state.appointments[appointment.reference] = updated;
  showAppointment(state, updated, now.getTime());
  delete state.call.offer;
  delete state.call.slotChoice;
  delete state.call.request;
  return { status: 'rescheduled', appointment: updated } as const;
}

export function lookupClinicAppointment(session: string, lookup?: AppointmentLookup) {
  return withClinicState(session, state => lookupAppointment(state, lookup));
}

export function rescheduleClinicAppointment(session: string, reference: string, slotId: string, now = new Date()) {
  return withClinicState(session, state => reschedule(state, reference, slotId, now));
}

export function resetClinicIntake(session: string) {
  return withClinicState(session, state => {
    if (state.call.request?.status === 'pending') {
      finishPending(state, new Date());
      return { status: 'booking_pending' } as const;
    }
    state.call = { rtm: state.call.rtm };
    return { status: 'ready' } as const;
  });
}

export function getClinicReceipt(session: string, now = new Date()) {
  return withClinicState(session, state => {
    finishPending(state, now);
    return {
      appointment: selectedAppointment(state) ?? null,
      shownAt: state.call.selected?.shownAt,
      checking: false,
      frontDesk: (state.call.frontDeskUntil ?? 0) > now.getTime(),
    };
  });
}

export function validVisitType(value: unknown): value is Appointment['visitType'] {
  return typeof value === 'string' && Object.hasOwn(VISIT_TYPES, value);
}

export function validClinicDepartment(value: unknown): value is ClinicDepartment {
  return typeof value === 'string' && Object.hasOwn(CLINIC_DEPARTMENTS, value);
}
