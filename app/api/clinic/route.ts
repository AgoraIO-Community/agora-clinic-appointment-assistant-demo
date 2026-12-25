import { NextRequest, NextResponse } from 'next/server';
import { getClinicSession } from '@/lib/clinic-session';
import { CLINIC_FRONT_DESK, CLINIC_TIME_ZONE, formatSlot, type Appointment, type Slot } from '@/lib/clinic-schedule';
import { calConfig } from '@/lib/cal-provider';
import { calClinicAction, getCalReceipt, recordClinicBookingReply } from '@/lib/clinic-cal';
import { getClinicVerificationSummary, handleClinicIdentityAction, setClinicIdentityContact } from '@/lib/clinic-identity';
import { getClinicContactErrors } from '@/lib/clinic-intake';
import { notifyClinicChange } from '@/lib/clinic-events';
import { withClinicState } from '@/lib/clinic-store';
import { recordPreferences } from '@/lib/clinic-voice';
import { selectClinicOpening } from '@/lib/clinic-workspace';

export const dynamic = 'force-dynamic';
const response = (payload: unknown, status = 200) => NextResponse.json(payload, { status, headers: { 'Cache-Control': 'no-store' } });

// Provider locations can contain private meeting URLs. The signed browser receipt owns these details.
function localSlot<T extends Slot>({ startsAt, endsAt, ...details }: T, voice: boolean) {
  const spokenDateTime = formatSlot({ ...details, startsAt, endsAt } as T);
  return { ...details, ...(voice ? {} : { startsAt, endsAt }), timeZone: CLINIC_TIME_ZONE, spokenDateTime };
}

function voiceAppointment({ location: _location, ...details }: Appointment, voice: boolean) {
  return localSlot(details, voice);
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return response({ error: 'Invalid request.' }, 400);
    const session = getClinicSession(request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '');
    if (!session) return response({ error: 'The session has expired.' }, 401);
    calConfig();
    if (body.action === 'set_contact') {
      const contact = { patientName: typeof body.patientName === 'string' ? body.patientName : '', email: typeof body.email === 'string' ? body.email : '' };
      const errors = getClinicContactErrors(contact);
      if (errors) return response({ status: 'invalid_contact', error: errors.patientName ?? errors.email }, 400);
      await setClinicIdentityContact(session, contact);
      await notifyClinicChange(session);
      return response({ status: 'contact_updated' });
    }
    if (body.action === 'voice_preferences') {
      if (body.audience === 'voice' || !Number.isSafeInteger(body.turnId) || body.turnId < 0) {
        return response({ status: 'invalid_request' }, 400);
      }
      const reviewChanged = await withClinicState(session, state => recordPreferences(state, body));
      return response({ status: 'received', reviewChanged: !!reviewChanged });
    }
    if (body.action === 'booking_reply' || body.action === 'confirm_review' || body.action === 'booking_decision') {
      const result = await recordClinicBookingReply(session, body);
      if (result.appointment || result.status === 'outcome_unknown' || result.status === 'not_confirmed' || result.reviewId) {
        await notifyClinicChange(session);
      }
      return response(result.appointment && body.audience === 'voice' ? { ...result, appointment: voiceAppointment(result.appointment, true) } : result);
    }
    if (body.action === 'receipt') {
      return response({ ...await getCalReceipt(session), verification: await getClinicVerificationSummary(session) });
    }
    let result;
    if (body.action === 'select_slot' || body.action === 'selected_slot') {
      if (body.action === 'select_slot' && typeof body.slotId !== 'string') return response({ status: 'invalid_request' }, 400);
      result = await selectClinicOpening(session, body.action === 'select_slot' ? body.slotId : undefined, body.audience === 'voice');
    } else if (body.action === 'request_verification') {
      result = await handleClinicIdentityAction(session, 'request');
    } else if (body.action === 'front_desk_contact') {
      await withClinicState(session, state => { state.call.frontDeskUntil = Date.now() + 5 * 60_000; });
      result = { status: 'contact_front_desk', ...CLINIC_FRONT_DESK };
    } else {
      result = await calClinicAction(session, body);
    }
    const uiNotified = await notifyClinicChange(session);
    const voice = body.audience === 'voice';
    return response({ ...result, uiNotified,
      ...('selectedSlot' in result && result.selectedSlot ? {selectedSlot: localSlot(result.selectedSlot, voice)} : {}),
      ...('options' in result && result.options ? { options: result.options.map(slot => localSlot(slot, voice)) } : {}),
      ...('appointment' in result && result.appointment ? { appointment: voiceAppointment(result.appointment, voice) } : {}),
      ...('appointments' in result && result.appointments ? { appointments: result.appointments.map(item => voiceAppointment(item, voice)) } : {}),
    });
  } catch {
    return response({ status: 'service_unavailable', error: 'The clinic service is unavailable. Check the calendar settings and try again.' }, 503);
  }
}
