import { CLINIC_TIME_ZONE, type Slot } from './clinic-schedule';

export const MAX_WORKSPACE_SLOTS = 224;
export const OFFER_LIFETIME_MS = 5 * 60 * 1000;

export type AvailabilityWindow = { firstStart: string; lastStart: string; visitMinutes: number; count: number; spokenStartTimes: string };
export type ClinicAvailability = {
  kind: 'appointment_start_times';
  timeZone: string;
  totalSlots: number;
  truncated: boolean;
  moreDates: boolean;
  days: { date: string; count: number; windows: AvailabilityWindow[] }[];
};


function spokenTime(time: string) {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour % 12 || 12}${minute ? ':' + String(minute).padStart(2, '0') : ''} ${hour < 12 ? 'AM' : 'PM'}`;
}

// A window describes discrete appointment starts. Gaps are never filled in.
// Keep the model response small; the authenticated workspace receives all offered slots.
export function summarizeClinicAvailability(options: Slot[], truncated = false): ClinicAvailability {
  const days = new Map<string, Slot[]>();
  for (const option of [...options].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    const day = days.get(option.date) ?? [];
    if (!day.some(existing => existing.id === option.id)) day.push(option);
    days.set(option.date, day);
  }
  return {
    kind: 'appointment_start_times', timeZone: CLINIC_TIME_ZONE, truncated,
    totalSlots: [...days.values()].reduce((total, slots) => total + slots.length, 0), moreDates: days.size > 3,
    days: [...days.entries()].slice(0, 3).map(([date, slots]) => {
      const windows: AvailabilityWindow[] = [];
      let previous: Slot | undefined;
      for (const option of slots) {
        const visitMinutes = (Date.parse(option.endsAt) - Date.parse(option.startsAt)) / 60000;
        const last = windows.at(-1);
        if (last && previous && last.visitMinutes === visitMinutes && previous.endsAt === option.startsAt) {
          last.lastStart = option.time;
          last.count += 1;
          last.spokenStartTimes = `${spokenTime(last.firstStart)} to ${spokenTime(last.lastStart)}`;
        } else {
          windows.push({ firstStart: option.time, lastStart: option.time, visitMinutes, count: 1, spokenStartTimes: spokenTime(option.time) });
        }
        previous = option;
      }
      return { date, count: slots.length, windows };
    }),
  };
}
