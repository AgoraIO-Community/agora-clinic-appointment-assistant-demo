import { prepareBookingReview, prepareMoveReview } from './clinic-review';
import { fitsClinicHours, formatSlot } from './clinic-schedule';
import { withClinicState, type ClinicState } from './clinic-store';

function offerFor(state: ClinicState) {
  return state.call.cal?.offer;
}

export function clinicWorkspaceSnapshot(state: ClinicState, hideOffer = false) {
  const offer = hideOffer ? undefined : offerFor(state);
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
    if (voice && offer.options.length > 1 && state.call.slotChoice?.id !== selectedSlot.id) {
      return { status: 'clarification_required', message: 'Several openings match. Ask which start time the caller wants. If already stated, use search_clinic_schedule with the exact date and preferredTime before selecting. They can also click an opening.' };
    }
    const cal = state.call.cal!;
    if (cal.editing) return { status: 'editing', message: 'Finish editing on screen or discard these changes first.' };
    const stored = cal.selected ? cal.appointments[cal.selected] : undefined;
    const existing = stored?.appointment;
    const grant = state.call.identity?.grant;
    if (stored && !stored.createdHere && (!grant || grant.expiresAt <= Date.now() || grant.email !== stored.email || state.call.contact?.email !== stored.email)) return { status: 'verification_required' };
    const newBooking = !cal.changingAppointment && !offer.previousReference && (!existing || existing.status === 'cancelled');
    if (slotId !== undefined) state.call.slotChoice = selectedSlot;
    let review;
    if (newBooking && state.call.contact) {
      const reason = offer.reasonForVisit ?? offer.review?.reasonForVisit;
      // A deliberate reselection can recover a missing decision. Reading the slot cannot.
      if (slotId !== undefined && offer.review?.heardReply !== undefined) delete offer.review;
      review = prepareBookingReview(offer, selectedSlot, state.call.contact.patientName, reason);
    }
    if (existing && existing.status !== 'cancelled' && offer.previousReference === existing.reference && existing.id !== selectedSlot.id) {
      cal.changingAppointment = true;
      review = prepareMoveReview(offer, existing, selectedSlot);
    }
    return {
      ...(review ? { reviewId: review.id, readBack: review.readBack } : {}),
      ...(cal.changingAppointment && existing ? { originalReference: existing.reference, originalDateTime: formatSlot(existing) } : {}),
      status: 'selected', selectedSlot, department: offer.search.department, visitType: offer.search.visitType,
      message: review ? 'This is a tentative selection. Read readBack verbatim, including the patient name. Wait for explicit consent. Send the complete answer with this reviewId to respond_to_clinic_appointment_review.' :
        'This selection does not change an appointment. For a move, prepare a review of a different opening for the selected original visit.',
      agentMessage: `I selected ${formatSlot(selectedSlot)} on the appointment screen. Please check my current selected opening and review it with me. I have not confirmed a booking or time change yet.`,
    };
  });
}
