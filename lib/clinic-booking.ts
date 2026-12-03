import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { CLINIC_DEPARTMENTS, CLINIC_TIME_ZONE, VISIT_TYPES, type Appointment, type ClinicDepartment, type Slot, type SlotResults, type SlotSearch } from './clinic-schedule';

const TIMES: Record<ClinicDepartment, readonly string[]> = {
  adult: ['09:30', '11:00', '14:00', '15:00'],
  pediatrics: ['10:00', '11:00', '14:00', '15:30'],
};
const APPOINTMENT_MINUTES = 30;
const SESSION_MS = 60 * 60 * 1000;
const offeredSlots = new Map<string, { search: SlotSearch; options: Slot[]; previousSlotId?: string }>();
type PatientContact = { patientName: string; phone?: string };
const appointments = new Map<string, Appointment>();
const selectedAppointments = new Map<string, { reference: string; shownAt: number }>();
type BookingResult = ReturnType<typeof bookClinicSlot>;
type PendingBooking = { status: 'pending'; requestId: string };
type BookingSelection = Pick<SlotSearch, 'department' | 'visitType'> & { slotId: string };
type BookingRequest = BookingSelection & { result: PendingBooking | BookingResult; expiresAt: number };
const bookingRequests = new Map<string, BookingRequest>();
const frontDeskRequests = new Map<string, number>();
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

function selectedAppointment(session: string) {
  const reference = selectedAppointments.get(session)?.reference;
  return reference ? appointments.get(reference) : undefined;
}

function showAppointment(session: string, appointment: Appointment, now = Date.now()) {
  selectedAppointments.set(session, { reference: appointment.reference, shownAt: now });
  frontDeskRequests.delete(session);
}

function availableSlots(department: ClinicDepartment, now: Date) {
  const dayOne = Date.parse(dateFormatter.format(now) + 'T00:00:00Z');
  const reserved = new Set<string>();
  for (const [reference, appointment] of appointments) {
    if (Date.parse(appointment.endsAt) <= now.getTime()) appointments.delete(reference);
    else reserved.add(appointment.id);
  }

  const slots: Slot[] = [];
  for (let day = 0; day < 14; day += 1) {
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

export function findClinicSlots(session: string, search: SlotSearch, now = new Date()): SlotResults {
  const withinPeriod = (slot: Slot) => search.period === 'any' || (slot.time < '12:00' ? search.period === 'morning' : search.period === 'afternoon');
  const candidates = availableSlots(search.department, now)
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
  const options = (matches.length ? matches : ranked).slice(0, 3);
  for (const [id, offer] of offeredSlots) {
    if (!offer.options.some((slot) => Date.parse(slot.startsAt) > now.getTime())) offeredSlots.delete(id);
  }
  if (options.length) offeredSlots.set(session, { search, options, previousSlotId: selectedAppointment(session)?.id });
  else offeredSlots.delete(session);
  if (bookingRequests.get(session)?.result.status === 'search_again') bookingRequests.delete(session);
  return { options, matches: matches.length > 0 };
}

function bookClinicSlot(session: string, { department, visitType, slotId }: BookingSelection, contact: PatientContact, now: Date) {
  const existing = selectedAppointment(session);
  if (existing) return { status: existing.id === slotId && existing.department === department && existing.visitType === visitType ? 'booked' : 'already_booked', appointment: existing } as const;
  const offer = offeredSlots.get(session);
  const slot = offer?.options.find((option) => option.id === slotId);
  if (!offer || !slot || offer.search.department !== department || offer.search.visitType !== visitType) return { status: 'search_again' } as const;
  if (!availableSlots(department, now).some((option) => option.id === slotId)) {
    return { status: 'slot_taken', ...findClinicSlots(session, offer.search, now) } as const;
  }
  const appointment = {
    ...slot, visitType, reference: 'APPT-' + randomUUID().slice(0, 8).toUpperCase(),
    bookedAt: now.getTime(), patientName: contact.patientName, phoneLastFour: contact.phone?.slice(-4),
  };
  appointments.set(appointment.reference, appointment);
  showAppointment(session, appointment, now.getTime());
  for (const [id, selection] of selectedAppointments) {
    if (selection.shownAt + SESSION_MS <= now.getTime() || !appointments.has(selection.reference)) {
      selectedAppointments.delete(id);
    }
  }
  offeredSlots.delete(session);
  return { status: 'booked', appointment } as const;
}

export function submitClinicBooking(session: string, selection: BookingSelection, contact: PatientContact, now?: Date) {
  const submittedAt = now ?? new Date();
  for (const [id, request] of bookingRequests) {
    if (request.expiresAt <= submittedAt.getTime()) bookingRequests.delete(id);
  }
  const existing = bookingRequests.get(session);
  const sameSelection = existing?.slotId === selection.slotId && existing.department === selection.department && existing.visitType === selection.visitType;
  if (existing && (existing.result.status === 'pending' || sameSelection)) {
    return existing.result;
  }
  const requestId = randomUUID();
  const request: BookingRequest = {
    ...selection, result: { status: 'pending', requestId }, expiresAt: submittedAt.getTime() + SESSION_MS,
  };
  bookingRequests.set(session, request);
  setImmediate(() => {
    request.result = bookClinicSlot(session, selection, contact, now ?? new Date());
  });
  return request.result;
}

export function getClinicBookingStatus(session: string, slotId?: string) {
  const request = bookingRequests.get(session);
  return request && (!slotId || request.slotId === slotId) ? request.result : { status: 'idle' } as const;
}

export function showClinicFrontDesk(session: string) {
  const now = Date.now();
  for (const [id, expires] of frontDeskRequests) {
    if (expires <= now) frontDeskRequests.delete(id);
  }
  frontDeskRequests.set(session, now + SESSION_MS);
}

type AppointmentLookup = { reference: string; lastName: string } | { patientName: string; date: string; time: string };

function normalizeName(name: string) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function lookupClinicAppointment(session: string, lookup?: AppointmentLookup) {
  if (getClinicBookingStatus(session).status === 'pending') return { status: 'booking_pending' } as const;
  const now = Date.now();
  let appointment: Appointment | undefined;
  if (lookup && 'patientName' in lookup) {
    const name = normalizeName(lookup.patientName);
    for (const candidate of appointments.values()) {
      if (candidate.date !== lookup.date || candidate.time !== lookup.time ||
          Date.parse(candidate.endsAt) <= now || normalizeName(candidate.patientName) !== name) continue;
      if (appointment) return { status: 'needs_reference' } as const;
      appointment = candidate;
    }
    if (!appointment) return { status: 'needs_reference' } as const;
  } else {
    appointment = lookup ? appointments.get(lookup.reference.trim().toUpperCase()) : selectedAppointment(session);
    if (!appointment || Date.parse(appointment.endsAt) <= now) return { status: 'not_found' } as const;
    const lastName = normalizeName(appointment.patientName).split(' ').at(-1);
    if (lookup && normalizeName(lookup.lastName) !== lastName) return { status: 'not_found' } as const;
  }
  if (selectedAppointment(session)?.reference !== appointment.reference) {
    bookingRequests.delete(session);
    offeredSlots.delete(session);
  }
  showAppointment(session, appointment);
  return { status: 'found', appointment } as const;
}

export function rescheduleClinicAppointment(session: string, reference: string, slotId: string, now = new Date()) {
  if (getClinicBookingStatus(session).status === 'pending') return { status: 'booking_pending' } as const;
  const appointment = selectedAppointment(session);
  if (!appointment || appointment.reference !== reference.trim().toUpperCase() ||
      Date.parse(appointment.startsAt) <= now.getTime()) return { status: 'not_found' } as const;
  if (appointment.id === slotId) return { status: 'rescheduled', appointment } as const;
  const offer = offeredSlots.get(session);
  const slot = offer?.options.find(option => option.id === slotId);
  if (!offer || !slot || offer.previousSlotId !== appointment.id ||
      offer.search.department !== appointment.department || offer.search.visitType !== appointment.visitType) {
    return { status: 'search_again' } as const;
  }
  if (!availableSlots(appointment.department, now).some(option => option.id === slotId)) {
    return { status: 'slot_taken', ...findClinicSlots(session, offer.search, now) } as const;
  }
  const updated = { ...appointment, ...slot };
  appointments.set(appointment.reference, updated);
  showAppointment(session, updated, now.getTime());
  offeredSlots.delete(session);
  bookingRequests.delete(session);
  return { status: 'rescheduled', appointment: updated } as const;
}

export function resetClinicIntake(session: string) {
  if (getClinicBookingStatus(session).status === 'pending') return { status: 'booking_pending' } as const;
  selectedAppointments.delete(session);
  offeredSlots.delete(session);
  bookingRequests.delete(session);
  frontDeskRequests.delete(session);
  return { status: 'ready' } as const;
}

export function getClinicReceipt(session: string) {
  return {
    appointment: selectedAppointment(session) ?? null,
    shownAt: selectedAppointments.get(session)?.shownAt,
    checking: getClinicBookingStatus(session).status === 'pending',
    frontDesk: (frontDeskRequests.get(session) ?? 0) > Date.now(),
  };
}

export function validVisitType(value: unknown): value is Appointment['visitType'] {
  return typeof value === 'string' && Object.hasOwn(VISIT_TYPES, value);
}

export function validClinicDepartment(value: unknown): value is ClinicDepartment {
  return typeof value === 'string' && Object.hasOwn(CLINIC_DEPARTMENTS, value);
}
