import { SCENARIO_KNOWLEDGE } from './scenario-knowledge';

export const CLINIC_TIME_ZONE = SCENARIO_KNOWLEDGE.timeZone;
export const CLINIC_AVAILABILITY_WINDOW_DAYS = 14;
export const CLINIC_CAL_MAX_SEARCH_DAYS = 90;

// These are supported search dates, not a promise of available appointments.
// Anchor in the clinic's calendar day, independent of the browser's time zone.
export function clinicSearchDateRange(provider: 'stub' | 'cal', now = new Date()) {
  const min = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const end = new Date(`${min}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + (provider === 'cal' ? CLINIC_CAL_MAX_SEARCH_DAYS : CLINIC_AVAILABILITY_WINDOW_DAYS - 1));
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
export type Appointment = Slot & { reference: string; visitType: VisitType; bookedAt: number; patientName: string; phoneLastFour?: string; provider?: 'stub' | 'cal'; status?: 'booked' | 'pending' | 'cancelled'; timeZone?: string; location?: string; intakeRecorded?: boolean; reasonForVisit?: string };
export type SlotSearch = { department: ClinicDepartment; visitType: VisitType; date: string; period: string; preferredTime: string; avoidTimes: string[] };
export type SlotResults = { options: Slot[]; matches: boolean; availability?: import('./clinic-availability').ClinicAvailability };

export function formatSlot(slot: Slot) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: CLINIC_TIME_ZONE, weekday: 'short', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(slot.startsAt));
}

export function googleCalendarUrl(appointment: Appointment) {
  const dates = [appointment.startsAt, appointment.endsAt]
    .map((date) => new Date(date).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''))
    .join('/');
  const url = new URL('https://calendar.google.com/calendar/render');
  url.search = new URLSearchParams({
    action: 'TEMPLATE', text: CLINIC_NAME + ' appointment (sample)', dates,
    location: CLINIC_ADDRESS, ctz: CLINIC_TIME_ZONE,
  }).toString();
  return url.toString();
}
