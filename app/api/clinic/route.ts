import { NextRequest, NextResponse } from 'next/server';
import { bookClinicSlot, findClinicSlots, getClinicAppointment, getClinicSession, validVisitType } from '@/lib/clinic-booking';

export const dynamic = 'force-dynamic';

const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const date = /^\d{4}-\d{2}-\d{2}$/;

function response(payload: unknown, status = 200) {
  return NextResponse.json(payload, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return response({ error: 'Invalid request.' }, 400);
  const session = getClinicSession(request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '');
  if (!session) return response({ error: 'The session has expired.' }, 401);
  if (body.action === 'receipt') return response({ appointment: getClinicAppointment(session) });
  if (body.action === 'front_desk') {
    const verified = typeof body.demoRecord === 'string' && typeof body.lastName === 'string' &&
      body.demoRecord.trim().toUpperCase() === 'DEMO-1042' && body.lastName.trim().toLowerCase() === 'morgan';
    return response({ status: verified ? 'verified' : 'not_verified', nextStep: 'Continue with the clinic front desk.' });
  }
  if (!validVisitType(body.visitType)) return response({ error: 'Choose a supported visit type first.' }, 400);
  if (body.action === 'book') {
    if (body.confirmed !== true || typeof body.slotId !== 'string') return response({ error: 'Confirm the selected time first.' }, 400);
    return response(bookClinicSlot(session, body.visitType, body.slotId));
  }
  if (body.action !== 'search') return response({ error: 'Unknown action.' }, 400);
  const { preferredTime, period, avoidTimes, visitType } = body;
  const day = body.date;
  if (typeof day !== 'string' || (day && !date.test(day)) ||
      !['any', 'morning', 'afternoon'].includes(period) ||
      typeof preferredTime !== 'string' || (preferredTime && !time.test(preferredTime)) ||
      !Array.isArray(avoidTimes) || avoidTimes.length > 24 ||
      !avoidTimes.every((value) => typeof value === 'string' && time.test(value))) {
    return response({ error: 'Use a valid date and time preference.' }, 400);
  }
  return response(findClinicSlots(session, { visitType, date: day, period, preferredTime, avoidTimes }));
}
