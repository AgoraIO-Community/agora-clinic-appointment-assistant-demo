import { SCENARIO_KNOWLEDGE } from './scenario-knowledge';

export const CLINIC_TIME_ZONE = SCENARIO_KNOWLEDGE.timeZone;
export const CLINIC_AVAILABILITY_WINDOW_DAYS = 14;
export const CLINIC_CAL_MAX_SEARCH_DAYS = 90;

// These are supported search dates, not a promise of available appointments.
// Anchor in the clinic's calendar day, independent of the browser's time zone.
export function clinicSearchDateRange(now = new Date()) {
  const min = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const end = new Date(`${min}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + CLINIC_CAL_MAX_SEARCH_DAYS);
  return { min, max: end.toISOString().slice(0, 10) };
}
export const CLINIC_ADDRESS = SCENARIO_KNOWLEDGE.address;
export const CLINIC_NAME = SCENARIO_KNOWLEDGE.clinic;
export const CLINIC_FRONT_DESK = { phone: '(617) 555-0142', hours: SCENARIO_KNOWLEDGE.hours };
export const CLINIC_DEPARTMENTS = { adult: 'Adult care', pediatrics: 'Pediatrics' } as const;
export const VISIT_TYPES = { general_consultation: 'Initial visit', follow_up: 'Follow-up visit' } as const;
export type ClinicDepartment = keyof typeof CLINIC_DEPARTMENTS;
export type VisitType = keyof typeof VISIT_TYPES;
export type Slot = { id: string; department: ClinicDepartment; date: string; time: string; startsAt: string; endsAt: string };
export type Appointment = Slot & { reference: string; visitType: VisitType; bookedAt: number; patientName: string; provider?: 'cal'; status?: 'booked' | 'pending' | 'cancelled'; timeZone?: string; location?: string; intakeRecorded?: boolean; reasonForVisit?: string };
export type SlotSearch = { department: ClinicDepartment; visitType: VisitType; date: string; period: string; preferredTime: string; avoidTimes: string[] };
export type SlotResults = { options: Slot[]; matches: boolean; availability?: import('./clinic-availability').ClinicAvailability };

export function fitsClinicHours(slot: Slot) {
  // slot.date and slot.time have already been converted to Boston local time by the provider adapter.
  const weekday = new Date(slot.date + 'T12:00:00Z').getUTCDay();
  const [hour, minute] = slot.time.split(':').map(Number);
  const start = Date.parse(slot.startsAt);
  const duration = Date.parse(slot.endsAt) - start;
  const untilClosing = ((17 - hour) * 60 - minute) * 60000 - start % 60000;
  return weekday >= 1 && weekday <= 5 && hour >= 9 && duration > 0 && duration <= untilClosing;
}

export function formatSlot(slot: Slot) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: CLINIC_TIME_ZONE, weekday: 'short', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(slot.startsAt));
}
