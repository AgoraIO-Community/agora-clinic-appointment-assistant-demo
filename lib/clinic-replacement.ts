import { CalError, calRequest, createCalVisit, listOwnCalBookings, ownedCalBooking, savedDetailsMatch, type CalBooking } from './cal-provider';
import type { Operation, Replacement, StoredAppointment } from './clinic-cal';
import { SESSION_MS, withClinicState } from './clinic-store';

// Two verified calls can select the same booking. Serialize changes by its provider UID.
export function claimClinicChange(uid: string, operationId: string) {
  return withClinicState('mutation:' + uid, state => {
    const claim = state.call.mutationClaim;
    if (claim && claim.operationId !== operationId && claim.expiresAt > Date.now()) return false;
    state.call.mutationClaim = { operationId, expiresAt: Date.now() + SESSION_MS };
    return true;
  });
}

export function releaseClinicChange(uid: string, operationId: string) {
  return withClinicState('mutation:' + uid, state => {
    if (state.call.mutationClaim?.operationId === operationId) delete state.call.mutationClaim;
  });
}

async function readBooking(uid: string, email: string) {
  const booking = ownedCalBooking((await calRequest('bookings/' + encodeURIComponent(uid))).data, email);
  return booking?.uid === uid ? booking : null;
}

function matchesOriginalVisit(fresh: CalBooking, original: StoredAppointment) {
  const before = original.appointment;
  return fresh.uid === original.uid && fresh.status === 'accepted' && before.status === 'booked'
    && Date.parse(fresh.start) === Date.parse(before.startsAt) && Date.parse(fresh.end) === Date.parse(before.endsAt)
    && fresh.attendees[0].name === before.patientName && savedDetailsMatch(fresh, before);
}

function matchesReplacement(booking: CalBooking, edit: Replacement, id: string) {
  return booking.uid !== edit.original.uid && booking.metadata?.clinicRequestId === id
    && booking.attendees[0].name === edit.contact.patientName
    && Date.parse(booking.start) === Date.parse(edit.target.startsAt)
    && Date.parse(booking.end) === Date.parse(edit.target.endsAt)
    && savedDetailsMatch(booking, edit.details);
}

type ReplacementResult =
  | { status: 'updated'; booking: CalBooking }
  | { status: 'appointment_changed' | 'booking_rejected' | 'outcome_unknown' | 'provider_unavailable'; message: string };

const uncertain: ReplacementResult = {
  status: 'outcome_unknown',
  message: 'The replacement is unresolved. Both visits may exist. Check this request or contact the front desk before making another change.',
};
const rejected: ReplacementResult = {
  status: 'booking_rejected',
  message: 'The calendar did not accept the replacement. The original appointment was kept.',
};

async function markCancellation(session: string, id: string, uid: string, cancelling: 'original' | 'replacement', rollback: boolean) {
  return withClinicState(session, state => {
    const operation = state.call.cal?.operation;
    if (operation?.id !== id || !operation.replacement) return false;
    if (rollback) {
      if (operation.replacement.cancelling !== 'original' || operation.replacement.replacementUid !== uid) return false;
    } else if (operation.replacement.cancelling) return false;
    operation.replacement.replacementUid = uid;
    operation.replacement.cancelling = cancelling;
    return true;
  });
}

async function cancelOnce(session: string, id: string, edit: Replacement, replacement: CalBooking, which: 'original' | 'replacement', rollback = false) {
  if (!await markCancellation(session, id, replacement.uid, which, rollback)) return false;
  const original = which === 'original';
  const uid = original ? edit.original.uid : replacement.uid;
  const email = original ? edit.original.email : edit.contact.email;
  const response = await calRequest('bookings/' + encodeURIComponent(uid) + '/cancel', {
    method: 'POST',
    body: { cancellationReason: original ? 'Patient approved a replacement appointment.' : 'The replacement could not be completed.' },
  });
  const cancelled = ownedCalBooking(response.data, email);
  return cancelled?.uid === uid && cancelled.status === 'cancelled';
}

// Cal.com v2 reschedule preserves intake. A details edit explicitly authorizes a
// replacement. Never cancel the original before validating the accepted replacement.
export async function replaceVisit(
  session: string, operation: Operation, checkSlot: (edit: Replacement) => Promise<boolean>, recovering = false,
): Promise<ReplacementResult> {
  const { id, replacement: edit } = operation;
  if (!edit) return uncertain;
  const { original, target, contact, details } = edit;
  let stage: 'checking' | 'creating' | 'checking_result' = recovering ? 'checking_result' : 'checking';
  try {
    let replacement: CalBooking | null;
    if (recovering) {
      let uid = edit.replacementUid;
      if (!uid) {
        const candidates = (await listOwnCalBookings(contact.email)).filter(b => b.metadata?.clinicRequestId === id);
        if (candidates.length !== 1) return uncertain;
        uid = candidates[0].uid;
      }
      replacement = await readBooking(uid, contact.email);
    } else {
      const fresh = await readBooking(original.uid, original.email);
      if (!fresh || !matchesOriginalVisit(fresh, original)) {
        return { status: 'appointment_changed', message: 'The original visit changed. Check its current details before editing again.' };
      }
      if (!await checkSlot(edit)) return rejected;
      const sameSlot = original.appointment.id === target.id;
      stage = 'creating';
      const created = await createCalVisit(id, target.startsAt, contact, details, sameSlot);
      stage = 'checking_result';
      const candidate = ownedCalBooking(created.data, contact.email);
      if (!candidate || candidate.uid === original.uid) return uncertain;
      replacement = await readBooking(candidate.uid, contact.email);
    }

    if (!replacement || !matchesReplacement(replacement, edit, id)) return uncertain;
    const before = await readBooking(original.uid, original.email);
    if (!before) return uncertain;
    if (edit.cancelling === 'replacement') {
      return replacement.status === 'cancelled' && matchesOriginalVisit(before, original) ? rejected : uncertain;
    }
    if (edit.cancelling === 'original') {
      return before.status === 'cancelled' && replacement.status === 'accepted'
        ? { status: 'updated', booking: replacement } : uncertain;
    }
    if (!matchesOriginalVisit(before, original) || replacement.status !== 'accepted') {
      if (!['accepted', 'pending'].includes(replacement.status) || before.status === 'cancelled') return uncertain;
      if (!await cancelOnce(session, id, edit, replacement, 'replacement')) return uncertain;
      return matchesOriginalVisit(before, original) ? rejected
        : { status: 'appointment_changed', message: 'The original visit changed. The proposed replacement was withdrawn.' };
    }
    try {
      if (!await cancelOnce(session, id, edit, replacement, 'original')) return uncertain;
    } catch (error) {
      // A definitive refusal can be compensated only after rechecking BOTH visits.
      // A timeout could mean the original was already cancelled. Leave it for reconciliation.
      if (!(error instanceof CalError) || error.uncertain || ![400, 409, 422].includes(error.status)) return uncertain;
      const current = await readBooking(original.uid, original.email);
      const created = await readBooking(replacement.uid, contact.email);
      if (!current || !matchesOriginalVisit(current, original) || !created || created.status !== 'accepted' ||
        !matchesReplacement(created, edit, id)) return uncertain;
      if (!await cancelOnce(session, id, edit, created, 'replacement', true)) return uncertain;
      return { status: 'booking_rejected', message: 'The change was declined. The replacement was withdrawn and your original visit is still booked.' };
    }
    return { status: 'updated', booking: replacement };
  } catch (error) {
    if (stage === 'checking') return { status: 'provider_unavailable', message: 'Could not check the current appointment. Try again later.' };
    if (stage === 'creating' && error instanceof CalError && !error.uncertain && [400, 409, 422].includes(error.status)) return rejected;
    return uncertain;
  }
}
