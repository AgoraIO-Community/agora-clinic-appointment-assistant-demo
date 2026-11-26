import { SCENARIO_KNOWLEDGE } from './scenario-knowledge';

export const CLINIC_TIME_ZONE = SCENARIO_KNOWLEDGE.timeZone;
export const CLINIC_ADDRESS = SCENARIO_KNOWLEDGE.address;
export const CLINIC_NAME = SCENARIO_KNOWLEDGE.clinic;
export const CLINIC_FRONT_DESK = { phone: '(617) 555-0142', hours: SCENARIO_KNOWLEDGE.hours };
export const CLINIC_DEPARTMENTS = { adult: 'Adult care', pediatrics: 'Pediatrics' } as const;
export const VISIT_TYPES = { general_consultation: 'Initial visit', follow_up: 'Follow-up visit' } as const;
export type ClinicDepartment = keyof typeof CLINIC_DEPARTMENTS;
export type VisitType = keyof typeof VISIT_TYPES;
export type Slot = { id: string; department: ClinicDepartment; date: string; time: string; startsAt: string; endsAt: string };
export type Appointment = Slot & { reference: string; visitType: VisitType; bookedAt: number; patientName: string; phoneLastFour?: string };
export type SlotSearch = { department: ClinicDepartment; visitType: VisitType; date: string; period: string; preferredTime: string; avoidTimes: string[] };
export type SlotResults = { options: Slot[]; matches: boolean };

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
