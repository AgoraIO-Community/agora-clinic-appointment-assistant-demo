import { prepareBookingReview } from './clinic-review';
import { fitsClinicHours, formatSlot } from './clinic-schedule';
import { withClinicState, type ClinicState } from './clinic-store';

function offerFor(state: ClinicState) {
  return state.call.cal?.offer;
}

export function clinicWorkspaceSnapshot(state: ClinicState) {
  const offer = offerFor(state);
  const active = offer && offer.expires > Date.now();
  const options = active ? offer.options.filter(slot => fitsClinicHours(slot) && Date.parse(slot.startsAt) > Date.now()) : [];
  const selectedSlot = options.find(slot => slot.id === state.call.slotChoice?.id);
  return {
    options, selectedSlot: selectedSlot ?? null,
    search: offer?.search ?? null, offerExpired: Boolean(offer && !active),
    offerTruncated: offer?.truncated ?? false,
    offerExpiresAt: offer?.expires ?? null,
    availabilityPending: state.call.availabilityPending !== undefined,
    revision: state.call.rtm?.revision ?? 0,
  };
}

export function getClinicWorkspace(session: string) {
  return withClinicState(session, clinicWorkspaceSnapshot);
}

// Selection is a reversible intent, never a reservation or booking confirmation.
export function selectClinicOpening(session: string, slotId?: unknown, voice = false) {
  return withClinicState(session, state => {
    if (slotId !== undefined && (typeof slotId !== 'string' || !slotId || slotId.length > 120)) {
      return { status: 'invalid_request', message: 'Use an opening from the current availability.' };
    }
    const operation = state.call.cal?.operation;
    if (operation?.status === 'pending' || operation?.status === 'uncertain') {
      return { status: 'booking_pending', message: 'Check the original appointment request before choosing another time.' };
    }
    const offer = offerFor(state);
    if (!offer || offer.expires <= Date.now()) {
      delete state.call.slotChoice;
      return { status: 'search_again', message: 'Refresh availability before selecting an opening.' };
    }
    const selectedSlot = offer.options.find(slot => slot.id === (slotId ?? state.call.slotChoice?.id));
    if (!selectedSlot || !fitsClinicHours(selectedSlot) || Date.parse(selectedSlot.startsAt) <= Date.now()) {
      return { status: 'selection_unavailable', message: 'Choose an opening from the current availability.' };
    }
    if (voice && offer.requiresExplicitTime && state.call.slotChoice?.id !== selectedSlot.id) {
      return { status: 'clarification_required', message: 'Ask which exact alternative day and time the caller wants. Search using that choice, or let them choose on screen.' };
    }
    const cal = state.call.cal!;
    const existing = cal.selected ? cal.appointments[cal.selected]?.appointment : undefined;
    const newBooking = !cal.changingAppointment && !offer.previousReference && (!existing || existing.status === 'cancelled');
    if (slotId !== undefined) state.call.slotChoice = selectedSlot;
    const review = newBooking && state.call.contact
      ? prepareBookingReview(offer, selectedSlot, state.call.contact.patientName, offer.review?.reasonForVisit)
      : undefined;
    return {
      ...(review ? { reviewId: review.id, readBack: review.readBack } : {}),
      ...(cal.changingAppointment && existing ? { originalReference: existing.reference, originalDateTime: formatSlot(existing) } : {}),
      status: 'selected', selectedSlot, department: offer.search.department, visitType: offer.search.visitType,
      message: review ? 'Review ready. Use this readBack and reviewId for the current selection. If the caller wants to add or change a note, prepare the revised review before asking for consent.' :
        'This selection does not change an appointment. For a move, read the original and replacement local times, then use reschedule_clinic_appointment after explicit consent.',
      agentMessage: `I selected ${formatSlot(selectedSlot)} on the appointment screen. Please check my current selected opening and review it with me. I have not confirmed a booking or time change yet.`,
    };
  });
}
