import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { CLINIC_TIME_ZONE, VISIT_TYPES, type Appointment, type Slot, type SlotResults, type SlotSearch } from './clinic-schedule';

const TIMES = ['09:30', '11:00', '14:00', '15:00'];
const APPOINTMENT_MINUTES = 30;
const SESSION_MS = 60 * 60 * 1000;
const offeredSlots = new Map<string, { search: SlotSearch; options: Slot[] }>();
const appointments = new Map<string, Appointment>();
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

function availableSlots(now: Date) {
  const dayOne = Date.parse(dateFormatter.format(now) + 'T00:00:00Z');
  const reserved = new Set<string>();
  for (const [session, appointment] of appointments) {
    if (Date.parse(appointment.endsAt) <= now.getTime()) appointments.delete(session);
    else reserved.add(appointment.id);
  }

  const slots: Slot[] = [];
  for (let day = 0; day < 14; day += 1) {
    const utcDay = new Date(dayOne + day * 86400000);
    if (utcDay.getUTCDay() === 0 || utcDay.getUTCDay() === 6) continue;
    const date = utcDay.toISOString().slice(0, 10);
    const offset = offsetFormatter.formatToParts(new Date(date + 'T16:00:00Z'))
      .find((part) => part.type === 'timeZoneName')!.value.slice(3);
    for (const time of TIMES) {
      const start = Date.parse(date + 'T' + time + ':00' + offset);
      const startsAt = new Date(start).toISOString();
      if (start <= now.getTime() || reserved.has(startsAt)) continue;
      slots.push({ id: startsAt, date, time, startsAt, endsAt: new Date(start + APPOINTMENT_MINUTES * 60000).toISOString() });
    }
  }
  return slots;
}

export function findClinicSlots(session: string, search: SlotSearch, now = new Date()): SlotResults {
  const withinPeriod = (slot: Slot) => search.period === 'any' || (slot.time < '12:00' ? search.period === 'morning' : search.period === 'afternoon');
  const candidates = availableSlots(now)
    .filter((slot) => (!search.date || slot.date >= search.date) && !search.avoidTimes.includes(slot.time));
  const matches = candidates.filter((slot) =>
    (!search.date || search.date === slot.date) && withinPeriod(slot) &&
    (!search.preferredTime || slot.time === search.preferredTime),
  );
  const sameDay = candidates.filter((slot) => (!search.date || slot.date === search.date) && withinPeriod(slot));
  const alternatives = sameDay.length ? sameDay : candidates.filter(withinPeriod);
  const options = (matches.length ? matches : alternatives).slice(0, 3);
  for (const [id, offer] of offeredSlots) {
    if (!offer.options.some((slot) => Date.parse(slot.startsAt) > now.getTime())) offeredSlots.delete(id);
  }
  if (options.length) offeredSlots.set(session, { search, options });
  else offeredSlots.delete(session);
  return { options, matches: matches.length > 0 };
}

export function bookClinicSlot(session: string, visitType: Appointment['visitType'], slotId: string, now = new Date()) {
  const existing = appointments.get(session);
  if (existing) return { status: existing.id === slotId && existing.visitType === visitType ? 'booked' : 'already_booked', appointment: existing } as const;
  const offer = offeredSlots.get(session);
  const slot = offer?.options.find((option) => option.id === slotId);
  if (!offer || offer.search.visitType !== visitType || !slot) return { status: 'search_again' } as const;
  if (!availableSlots(now).some((option) => option.id === slotId)) {
    return { status: 'slot_taken', ...findClinicSlots(session, offer.search, now) } as const;
  }
  const appointment = { ...slot, visitType, reference: 'APPT-' + randomUUID().slice(0, 8).toUpperCase(), bookedAt: now.getTime() };
  appointments.set(session, appointment);
  offeredSlots.delete(session);
  return { status: 'booked', appointment } as const;
}

export function getClinicAppointment(session: string) {
  return appointments.get(session) ?? null;
}

export function validVisitType(value: unknown): value is Appointment['visitType'] {
  return typeof value === 'string' && Object.hasOwn(VISIT_TYPES, value);
}
