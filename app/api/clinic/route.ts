import { NextRequest, NextResponse } from 'next/server';
import { getClinicSession } from '@/lib/clinic-session';
import { CLINIC_FRONT_DESK } from '@/lib/clinic-schedule';
import { calConfig } from '@/lib/cal-provider';
import { calClinicAction, getCalReceipt, recordClinicBookingReply } from '@/lib/clinic-cal';
import { getClinicVerificationSummary, handleClinicIdentityAction } from '@/lib/clinic-identity';
import { notifyClinicChange } from '@/lib/clinic-events';
import { withClinicState } from '@/lib/clinic-store';
import { getClinicWorkspace, selectClinicOpening } from '@/lib/clinic-workspace';

export const dynamic = 'force-dynamic';
const response = (payload: unknown, status = 200) => NextResponse.json(payload, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return response({ error: 'Invalid request.' }, 400);
    const session = getClinicSession(request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '');
    if (!session) return response({ error: 'The session has expired.' }, 401);
    calConfig();
    if (body.action === 'booking_reply') return response(await recordClinicBookingReply(session, body));
    if (body.action === 'receipt') {
      return response({ ...await getCalReceipt(session), ...await getClinicWorkspace(session), verification: await getClinicVerificationSummary(session) });
    }
    let result;
    if (body.action === 'select_slot' || body.action === 'selected_slot') {
      if (body.action === 'select_slot' && typeof body.slotId !== 'string') return response({ status: 'invalid_request' }, 400);
      result = await selectClinicOpening(session, body.action === 'select_slot' ? body.slotId : undefined);
    } else if (body.action === 'request_verification') {
      result = await handleClinicIdentityAction(session, 'request');
    } else if (body.action === 'front_desk_contact') {
      await withClinicState(session, state => { state.call.frontDeskUntil = Date.now() + 5 * 60_000; });
      result = { status: 'contact_front_desk', ...CLINIC_FRONT_DESK };
    } else {
      result = await calClinicAction(session, body);
    }
    const uiNotified = await notifyClinicChange(session);
    return response({ ...result, uiNotified });
  } catch {
    return response({ status: 'service_unavailable', error: 'The clinic service is unavailable. Check the calendar settings and try again.' }, 503);
  }
}
