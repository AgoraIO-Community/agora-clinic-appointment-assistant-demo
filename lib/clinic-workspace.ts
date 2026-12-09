import { clinicProvider } from './cal-provider';
import { formatSlot } from './clinic-schedule';
import { withClinicState, type ClinicState } from './clinic-store';

function offerFor(state: ClinicState) {
  return clinicProvider() === 'cal' ? state.call.cal?.offer : state.call.offer;
}

export function getClinicWorkspace(session: string) {
  return withClinicState(session, state => {
    const offer = offerFor(state);
    const active = offer && offer.expires > Date.now();
    const options = active ? offer.options.filter(slot => Date.parse(slot.startsAt) > Date.now()) : [];
    const selectedSlot = options.find(slot => slot.id === state.call.slotChoice?.id);
    return {
      options, selectedSlot: selectedSlot ?? null,
      search: offer?.search ?? null, offerExpired: Boolean(offer && !active),
      offerTruncated: offer?.truncated ?? false,
      offerExpiresAt: offer?.expires ?? null,
      availabilityPending: state.call.availabilityPending !== undefined,
      revision: state.call.rtm?.revision ?? 0,
    };
  });
}

// Selection is a reversible intent, never a reservation or booking confirmation.
export function selectClinicOpening(session: string, slotId?: unknown) {
  return withClinicState(session, state => {
    if (slotId !== undefined && (typeof slotId !== 'string' || !slotId || slotId.length > 120)) {
      return { status: 'invalid_request', message: 'Use an opening from the current availability.' };
    }
    const operation = state.call.cal?.operation;
    if (state.call.request?.status === 'pending' || operation?.status === 'pending' || operation?.status === 'uncertain') {
      return { status: 'booking_pending', message: 'Check the original appointment request before choosing another time.' };
    }
    const offer = offerFor(state);
    if (!offer || offer.expires <= Date.now()) {
      delete state.call.slotChoice;
      return { status: 'search_again', message: 'Refresh availability before selecting an opening.' };
    }
    const selectedSlot = offer.options.find(slot => slot.id === (slotId ?? state.call.slotChoice?.id));
    if (!selectedSlot || Date.parse(selectedSlot.startsAt) <= Date.now()) {
      return { status: 'selection_unavailable', message: 'Choose an opening from the current availability.' };
    }
    if (slotId !== undefined) {
      state.call.slotChoice = selectedSlot;
      if (state.call.request?.status === 'complete' && state.call.request.result.status === 'selection_changed') delete state.call.request;
    }
    return {
      status: 'selected', selectedSlot, department: offer.search.department, visitType: offer.search.visitType,
      message: 'This is a selected opening, not a reserved or booked appointment. Availability is checked again when booking.',
      agentMessage: `I selected ${formatSlot(selectedSlot)} on the appointment screen. Please check my current selected opening and review it with me. I have not confirmed a booking or time change yet.`,
    };
  });
}
