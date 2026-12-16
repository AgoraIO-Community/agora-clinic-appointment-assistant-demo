import { calConfig, calRequest, CalError, record } from './cal-provider';
import { CLINIC_TIME_ZONE, fitsClinicHours, type ClinicDepartment, type Slot } from './clinic-schedule';
import type { Replacement } from './clinic-cal';

export const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: CLINIC_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: CLINIC_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function slot(start: string, end: string, department: ClinicDepartment): Slot {
  return { id: 'cal:' + new Date(start).toISOString(), department, startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), date: dayFormatter.format(new Date(start)), time: timeFormatter.format(new Date(start)) };
}

export function availableSlots(data: unknown, department: ClinicDepartment, now: number, avoidTimes: string[] = []) {
  const candidates: Slot[] = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new CalError(502);
  for (const list of Object.values(record(data))) {
    if (!Array.isArray(list)) throw new CalError(502);
    for (const value of list) {
      const raw = record(value);
      if (typeof raw.start !== 'string' || typeof raw.end !== 'string' || !Number.isFinite(Date.parse(raw.start)) || !Number.isFinite(Date.parse(raw.end)) || Date.parse(raw.end) <= Date.parse(raw.start)) throw new CalError(502);
      const option = slot(raw.start, raw.end, department);
      if (fitsClinicHours(option) && Date.parse(option.startsAt) > now && !avoidTimes.includes(option.time) && !candidates.some(existing => existing.id === option.id)) candidates.push(option);
    }
  }
  candidates.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return candidates;
}

export async function findEditingSlot(date: string, time: string, department: ClinicDepartment, originalUid?: string) {
  const start = Date.parse(date + 'T00:00:00Z');
  const query = new URLSearchParams({
    eventTypeId: String(calConfig().eventTypeId), timeZone: CLINIC_TIME_ZONE, format: 'range',
    start: new Date(start).toISOString(), end: new Date(start + 2 * 86400000).toISOString(),
  });
  if (originalUid) query.set('bookingUidToReschedule', originalUid);
  const response = await calRequest('slots?' + query, { version: '2024-09-04' });
  return availableSlots(response.data, department, Date.now())
    .find(item => item.date === date && item.time === time && Date.parse(item.endsAt) - Date.parse(item.startsAt) === 1800000);
}

// Recheck availability excluding only this patient's original appointment.
// The Cal create override is confined to replacing that identical 30-minute interval.
export async function checkReplacementSlot({ original, target }: Replacement) {
  const available = await findEditingSlot(target.date, target.time, target.department, original.uid);
  if (available?.id !== target.id || available.endsAt !== target.endsAt) return false;
  return original.appointment.id !== target.id || original.appointment.endsAt === target.endsAt;
}
