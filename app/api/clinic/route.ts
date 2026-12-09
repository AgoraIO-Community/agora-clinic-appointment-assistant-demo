import { NextRequest, NextResponse } from 'next/server';
import { findClinicSlots, getClinicBookingStatus, getClinicReceipt, getClinicSession, lookupClinicAppointment, rescheduleClinicAppointment, resetClinicIntake, showClinicFrontDesk, submitClinicBooking, validClinicDepartment, validVisitType } from '@/lib/clinic-booking';
import { CLINIC_FRONT_DESK } from '@/lib/clinic-schedule';
import { clinicProvider } from '@/lib/cal-provider';
import { calClinicAction, getCalReceipt } from '@/lib/clinic-cal';
import { getClinicVerificationSummary, handleClinicIdentityAction } from '@/lib/clinic-identity';
import { notifyClinicChange } from '@/lib/clinic-events';
import { normalizeVisitReason } from '@/lib/clinic-intake';
import { withClinicState } from '@/lib/clinic-store';
import { getClinicWorkspace, selectClinicOpening } from '@/lib/clinic-workspace';

export const dynamic = 'force-dynamic';

const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const date = /^\d{4}-\d{2}-\d{2}$/;

function response(payload: unknown, status = 200) {
  return NextResponse.json(payload, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function handle(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return response({ error: 'Invalid request.' }, 400);
  const session = getClinicSession(request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '');
  if (!session) return response({ error: 'The session has expired.' }, 401);
  const provider = clinicProvider();
  if (body.action === 'receipt') {
    const receipt = provider === 'cal' ? await getCalReceipt(session) : await getClinicReceipt(session);
    return response({ ...receipt, ...await getClinicWorkspace(session), provider, verification: await getClinicVerificationSummary(session) });
  }
  if (body.action === 'select_slot' || body.action === 'selected_slot') {
    if (body.action === 'select_slot' && typeof body.slotId !== 'string') return response({ status: 'invalid_request' }, 400);
    const result = await selectClinicOpening(session, body.action === 'select_slot' ? body.slotId : undefined);
    await notifyClinicChange(session);
    return response(result);
  }
  if (body.action === 'request_verification') {
    const result = await handleClinicIdentityAction(session, 'request');
    await notifyClinicChange(session);
    return response(result);
  }
  if (provider === 'cal' && !['front_desk', 'front_desk_contact'].includes(body.action)) {
    const result = await calClinicAction(session, body);
    const uiNotified = await notifyClinicChange(session);
    return response({ ...result, uiNotified });
  }
  if (body.action === 'find_my_appointments') return response({ status: 'verification_unavailable', message: 'Verified email lookup is available with the Cal.com provider.' });
  if (body.action === 'cancel') {
    const input = body.input;
    if (input?.confirmed !== true || typeof input.reference !== 'string') return response({ status: 'confirmation_required' });
    const result = await withClinicState(session, state => {
      const selected = state.call.selected?.reference;
      const appointment = selected ? state.appointments[selected] : undefined;
      if (!appointment || appointment.reference !== input.reference) return { status: 'not_found' };
      appointment.status = 'cancelled';
      delete state.call.offer;
      delete state.call.slotChoice;
      delete state.call.request;
      return { status: 'cancelled', appointment };
    });
    await notifyClinicChange(session);
    return response(result);
  }
  if (body.action === 'current_appointment') return response(await lookupClinicAppointment(session));
  if (body.action === 'lookup_appointment_by_time') {
    const { patientName, date: originalDate, time: originalTime } = body.input ?? {};
    if (typeof patientName !== 'string' || !/\p{L}/u.test(patientName) || patientName.length > 100 ||
        typeof originalDate !== 'string' || !date.test(originalDate) ||
        typeof originalTime !== 'string' || !time.test(originalTime)) {
      return response({ error: 'Provide the sample patient name and original appointment date and time.' }, 400);
    }
    const day = new Date(originalDate + 'T00:00:00Z');
    if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== originalDate) {
      return response({ error: 'Provide a valid original appointment date.' }, 400);
    }
    return response(await lookupClinicAppointment(session, { patientName, date: originalDate, time: originalTime }));
  }
  if (body.action === 'lookup_appointment') {
    const { reference, lastName } = body.input ?? {};
    if (typeof reference !== 'string' || typeof lastName !== 'string' || !reference.trim() || !lastName.trim() ||
        reference.length > 32 || lastName.length > 100) {
      return response({ error: 'Provide the sample booking reference and last name.' }, 400);
    }
    return response(await lookupClinicAppointment(session, { reference, lastName }));
  }
  if (body.action === 'reschedule') {
    const { reference, slotId, confirmed } = body.input ?? {};
    if (confirmed !== true || typeof reference !== 'string' || typeof slotId !== 'string') {
      return response({ error: 'Confirm the replacement time first.' }, 400);
    }
    return response(await rescheduleClinicAppointment(session, reference, slotId));
  }
  if (body.action === 'reset_intake') return response(await resetClinicIntake(session));
  if (body.action === 'booking_status') {
    if (typeof body.slotId !== 'string') return response({ error: 'Use the selected appointment time.' }, 400);
    return response(await getClinicBookingStatus(session, body.slotId));
  }
  if (body.action === 'front_desk_contact') {
    await showClinicFrontDesk(session);
    return response({ status: 'contact_front_desk', ...CLINIC_FRONT_DESK });
  }
  if (body.action === 'front_desk') {
    const verified = typeof body.demoRecord === 'string' && typeof body.lastName === 'string' &&
      body.demoRecord.trim().toUpperCase() === 'DEMO-1042' && body.lastName.trim().toLowerCase() === 'morgan';
    if (!verified) return response({ status: 'not_verified' });
    await showClinicFrontDesk(session);
    return response({ status: 'verified', nextStep: 'Contact the front desk about changes or cancellation.', ...CLINIC_FRONT_DESK });
  }
  const input = body.action === 'search' && body.input !== undefined ? body.input : body;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return response({ error: 'Invalid request.' }, 400);
  }
  const { department, visitType } = input;
  if (!validClinicDepartment(department)) return response({ error: 'Choose Adult care or Pediatrics first.' }, 400);
  if (!validVisitType(visitType)) return response({ error: 'Choose a supported visit type first.' }, 400);
  if (body.action === 'book') {
    if (body.confirmed !== true || typeof body.slotId !== 'string') return response({ error: 'Confirm the selected time first.' }, 400);
    const patientName = typeof body.patientName === 'string' ? body.patientName.trim().replace(/\s+/g, ' ') : '';
    const enteredPhone = body.phone ?? '';
    if (patientName.length > 100 || !/\p{L}/u.test(patientName) || /[\r\n]/.test(String(body.patientName))) {
      return response({ error: 'Provide the patient name before booking.' }, 400);
    }
    if (typeof enteredPhone !== 'string') return response({ error: 'Provide a phone number or leave it blank.' }, 400);
    const trimmedPhone = enteredPhone.trim();
    const digits = trimmedPhone.replace(/\D/g, '');
    if (trimmedPhone && (!/^\+?[\d\s().-]+$/.test(trimmedPhone) || !/^\d{4,15}$/.test(digits))) {
      return response({ error: 'Check the phone number or leave it blank.' }, 400);
    }
    const phone = digits ? (trimmedPhone.startsWith('+') ? '+' : '') + digits : undefined;
    const reasonForVisit = normalizeVisitReason(body.reasonForVisit);
    if (reasonForVisit === null) return response({ error: 'Use a short reason for the visit, up to 240 characters, or leave it blank.' }, 400);
    const result = await submitClinicBooking(session, { department, visitType, slotId: body.slotId }, { patientName, phone, reasonForVisit });
    if (result.status === 'booking_conflict') {
      return response({ ...result, error: 'Another booking was already submitted. Review the current appointment before changing the request.' }, 409);
    }
    return response(result);
  }
  if (body.action !== 'search') return response({ error: 'Unknown action.' }, 400);
  const { date: day = '', preferredTime = '', period = 'any', avoidTimes = [] } = input;
  if (typeof day !== 'string' || (day && !date.test(day)) ||
      !['any', 'morning', 'afternoon'].includes(period) ||
      typeof preferredTime !== 'string' || (preferredTime && !time.test(preferredTime)) ||
      !Array.isArray(avoidTimes) || avoidTimes.length > 24 ||
      !avoidTimes.every((value) => typeof value === 'string' && time.test(value))) {
    return response({ error: 'Use a valid date and time preference.' }, 400);
  }
  return response(await findClinicSlots(session, { department, visitType, date: day, period, preferredTime, avoidTimes }));
}

export async function POST(request: NextRequest) {
  try {
    const copy = request.clone();
    const result = await handle(request);
    const input = await copy.json().catch(() => null);
    if (clinicProvider() === 'stub' && !['receipt', 'select_slot', 'selected_slot'].includes(input?.action)) {
      const session = getClinicSession(request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '');
      if (session && result.ok) await notifyClinicChange(session);
    }
    return result;
  } catch {
    return response({ status: 'service_unavailable', error: 'The clinic service is unavailable. Please try again.' }, 503);
  }
}
