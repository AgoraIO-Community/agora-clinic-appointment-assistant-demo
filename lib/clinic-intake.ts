import type { ClinicContact } from './clinic-identity';
import { CLINIC_DEPARTMENTS, VISIT_TYPES, type ClinicDepartment, type VisitType } from './clinic-schedule';

// These fields can be read back verbatim by the voice assistant.
export function containsWebAddress(text: string) {
  return /(?:[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b(?:[a-z0-9-]+\.)+(?:com|org|net|edu|gov|app|io|test)\b)/i.test(text);
}

export function getClinicContactErrors(contact?: ClinicContact) {
  const { patientName, email } = contact ?? {};
  const errors: Partial<ClinicContact> = {};
  if (typeof patientName !== 'string' || !/\p{L}/u.test(patientName)) {
    errors.patientName = 'Please enter a name containing at least one letter.';
  } else if (containsWebAddress(patientName)) {
    errors.patientName = 'Please enter a name without a link.';
  } else if (patientName.length > 100 || /[\r\n]/.test(patientName)) {
    errors.patientName = 'Please enter a name on one line using up to 100 characters.';
  }
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = 'Please enter a valid email address.';
  }
  return errors.patientName || errors.email ? errors : undefined;
}

export const MAX_VISIT_REASON = 240;

/** undefined means omitted; null means invalid. Never turn an unbound tool argument into a note. */
export function normalizeVisitReason(value: unknown): string | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || value.length > 1000) return null;
  const reason = value.trim().replace(/\s+/g, ' ');
  if (!reason || /^\{\{args\.[^}]+\}\}$/.test(reason)) return undefined;
  if (reason.length > MAX_VISIT_REASON || /[\u0000-\u0008\u000e-\u001f\u007f]/.test(reason)) return null;
  return reason;
}

export function clinicBookingNotes(department: ClinicDepartment, visitType: VisitType, reasonForVisit?: string) {
  return `Visit: ${CLINIC_DEPARTMENTS[department]} — ${VISIT_TYPES[visitType]}`
    + (reasonForVisit ? `\nReason: ${reasonForVisit}` : '');
}
