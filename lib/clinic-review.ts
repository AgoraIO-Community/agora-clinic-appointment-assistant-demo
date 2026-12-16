import { randomUUID } from 'node:crypto';
import type { CalCallState, Replacement, VisitReview } from './clinic-cal';
import { BOOKING_QUESTION } from './clinic-consent';
import { CLINIC_DEPARTMENTS, VISIT_TYPES, CLINIC_TIME_ZONE, formatSlot, type Appointment, type Slot } from './clinic-schedule';

// Called inside the same clinic-state transaction that validates the offer and selection.
export function prepareBookingReview(offer: NonNullable<CalCallState['offer']>, slot: Slot, patientName: string, reasonForVisit?: string) {
  const start = new Date(slot.startsAt);
  const local = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-US', { timeZone: CLINIC_TIME_ZONE, ...options }).format(start);
  const visit = VISIT_TYPES[offer.search.visitType];
  const department = CLINIC_DEPARTMENTS[offer.search.department];
  const when = local({ weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const readBack = `For ${patientName}, I have your ${visit.toLowerCase()} with ${department} on ${when} Boston time. `
    + (reasonForVisit ? `The reason is ${reasonForVisit.replace(/[.!?]+$/, '')}. ` : '') + BOOKING_QUESTION;
  offer.reasonForVisit = reasonForVisit;
  if (offer.review?.id && offer.review.slotId === slot.id && offer.review.readBack === readBack) return offer.review;
  const facts = { patient: patientName, visit, department, weekday: local({ weekday: 'long' }),
    date: local({ month: 'long', day: 'numeric' }), time: local({ hour: 'numeric', minute: '2-digit' }), reason: reasonForVisit };
  return offer.review = { id: randomUUID(), preparedAt: Date.now(), slotId: slot.id, readBack, facts, reasonForVisit, approved: false };
}

export function prepareMoveReview(offer: NonNullable<CalCallState['offer']>, original: Appointment, target: Slot) {
  const existing = offer.review;
  if (existing?.id && existing.move?.reference === original.reference && existing.move.originalSlotId === original.id && existing.slotId === target.id) return existing;
  const readBack = `Shall I move the appointment for ${original.patientName} from ${formatSlot(original)} to ${formatSlot(target)}?`;
  return offer.review = { id: randomUUID(), preparedAt: Date.now(), slotId: target.id, readBack, approved: false,
    facts: { kind: 'move', patient: original.patientName, from: formatSlot(original), to: formatSlot(target) },
    move: { reference: original.reference, originalSlotId: original.id } };
}

export function cancellationReview(item: Appointment): VisitReview {
  return {
    id: randomUUID(), preparedAt: Date.now(), approved: false, slotId: item.id,
    facts: { kind: 'cancel', patient: item.patientName, from: formatSlot(item) },
    cancel: { reference: item.reference, originalSlotId: item.id },
    readBack: `Shall I cancel the appointment for ${item.patientName} on ${formatSlot(item)}?`,
  };
}

export function updateReview(edit: Replacement): VisitReview {
  const { contact, original, target, details } = edit;
  const when = target.id === original.appointment.id ? 'at the same time' : 'on ' + formatSlot(target);
  const note = details.reasonForVisit ? 'The note will be “' + details.reasonForVisit + '”.'
    : original.appointment.reasonForVisit ? 'The visit note will be removed.' : '';
  const readBack = [
    `For ${contact.patientName}, replace the visit on ${formatSlot(original.appointment)} with one ${when}.`,
    `This is ${details.visitType === 'follow_up' ? 'a' : 'an'} ${VISIT_TYPES[details.visitType].toLowerCase()} with ${CLINIC_DEPARTMENTS[details.department]}.`,
    note,
    contact.email !== original.email ? 'It will use the new verified email.' : '',
    'Shall I book the replacement and cancel the original once it is confirmed?',
  ].filter(Boolean).join(' ');
  return { id: randomUUID(), preparedAt: Date.now(), slotId: target.id, readBack, edit, approved: false,
    facts: { kind: 'update', patient: contact.patientName, from: formatSlot(original.appointment),
      to: target.id === original.appointment.id ? undefined : formatSlot(target),
      visit: VISIT_TYPES[details.visitType], department: CLINIC_DEPARTMENTS[details.department],
      reason: details.reasonForVisit, removeNote: !!original.appointment.reasonForVisit && !details.reasonForVisit,
      newEmail: contact.email !== original.email } };
}
