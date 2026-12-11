import { randomUUID } from 'node:crypto';
import type { CalCallState } from './clinic-cal';
import { BOOKING_QUESTION } from './clinic-consent';
import { CLINIC_DEPARTMENTS, VISIT_TYPES, CLINIC_TIME_ZONE, type Slot } from './clinic-schedule';

// Called inside the same clinic-state transaction that validates the offer and selection.
export function prepareBookingReview(offer: NonNullable<CalCallState['offer']>, slot: Slot, patientName: string, reasonForVisit?: string) {
  const start = new Date(slot.startsAt);
  const local = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-US', { timeZone: CLINIC_TIME_ZONE, ...options }).format(start);
  const visit = VISIT_TYPES[offer.search.visitType];
  const department = CLINIC_DEPARTMENTS[offer.search.department];
  const when = local({ weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const readBack = `For ${patientName}, I have your ${visit.toLowerCase()} with ${department} on ${when} Boston time. `
    + (reasonForVisit ? `The reason is ${reasonForVisit}. ` : '') + BOOKING_QUESTION;
  if (offer.review?.id && offer.review.slotId === slot.id && offer.review.readBack === readBack) return offer.review;
  const facts = { patient: patientName, visit, department, weekday: local({ weekday: 'long' }),
    date: local({ month: 'long', day: 'numeric' }), time: local({ hour: 'numeric', minute: '2-digit' }), reason: reasonForVisit };
  return offer.review = { id: randomUUID(), preparedAt: Date.now(), slotId: slot.id, readBack, facts, reasonForVisit, approved: false };
}
