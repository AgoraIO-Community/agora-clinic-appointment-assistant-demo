import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { calClinicAction, recordClinicBookingReply } from '../lib/clinic-cal';
import { withClinicState } from '../lib/clinic-store';
import { setClinicIdentityContact } from '../lib/clinic-identity';
import { clinicBookingNotes } from '../lib/clinic-intake';
import type { Appointment } from '../lib/clinic-schedule';

process.env.CAL_API_KEY = 'synthetic-operation-key';
process.env.CAL_EVENT_TYPE_ID = '42';
process.env.NEXT_AGORA_APP_CERTIFICATE = 'synthetic-operation-signature';
delete process.env.REDIS_URL;
delete process.env.VERCEL_ENV;
const originalFetch = globalThis.fetch;
const contact = { patientName: 'Operation Caller', email: 'operation@example.test' };
const start = new Date(Date.now() + 2 * 86400000).toISOString();
const secondStart = new Date(Date.parse(start) + 3600000).toISOString();
const booking = (uid: string, time: string) => ({ uid, eventTypeId: 42, start: time,
  end: new Date(Date.parse(time) + 1800000).toISOString(), status: 'accepted', attendees: [{ name: contact.patientName, email: contact.email }],
  metadata: { clinicDepartment: 'adult', clinicVisitType: 'general_consultation' },
  bookingFieldsResponses: { notes: clinicBookingNotes('adult', 'general_consultation') } });
const first = booking('operation-a', start); const second = booking('operation-b', secondStart);
const dto = (item: typeof first, reference: string): Appointment => ({ id: 'cal:' + item.start, reference, department: 'adult', visitType: 'general_consultation',
  startsAt: item.start, endsAt: item.end, date: item.start.slice(0, 10), time: '09:00', bookedAt: Date.now(), patientName: contact.patientName, provider: 'cal', status: 'booked' });
let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
let listing = false; let firstList = true; const reads: string[] = [];
let wrongCreate = false;
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input)); const method = init?.method || 'GET';
  assert.equal(url.origin, 'https://api.cal.com');
  if (url.pathname === '/v2/bookings') {
    assert.equal(method, 'GET');
    if (wrongCreate) return Response.json({ status: 'success', data: [{ ...second, metadata: { ...second.metadata, clinicRequestId: 'claimed-create' } }], pagination: { hasMore: false } });
    if (firstList) { firstList = false; listing = true; await gate; }
    return Response.json({ status: 'success', data: [second], pagination: { hasMore: false } });
  }
  if (url.pathname.endsWith('/cancel')) { first.status = 'cancelled'; throw new Error('Simulated lost cancel response'); }
  reads.push(url.pathname);
  const item = url.pathname.endsWith('operation-a') ? first : second;
  return Response.json({ status: 'success', data: wrongCreate ? { ...item, metadata: { ...item.metadata, clinicRequestId: 'claimed-create' } } : item });
};
async function main() {
 try {
  const session = 'lookup-mutation-race'; await setClinicIdentityContact(session, contact);
  await withClinicState(session, state => {
    state.call.identity = { grant: { email: contact.email, expiresAt: Date.now() + 60000 } };
    state.call.cal = { appointments: {
      A: { uid: first.uid, email: contact.email, appointment: dto(first, 'A'), createdHere: false },
      B: { uid: second.uid, email: contact.email, appointment: dto(second, 'B'), createdHere: false },
    }, selected: 'A' };
  });
  const pendingLookup = calClinicAction(session, { action: 'find_my_appointments' });
  while (!listing) await setImmediate();
  const cancel = await calClinicAction(session, { action: 'cancel', input: { reference: 'A', confirmed: true } });
  assert.equal(cancel.status, 'confirmation_required');
  assert.equal(first.status, 'accepted');
  assert.equal((await recordClinicBookingReply(session, { action: 'confirm_review', reviewId: cancel.reviewId })).status, 'outcome_unknown');
  release();
  assert.equal((await pendingLookup).status, 'outcome_unknown', 'In-flight lookup must not change the selection of a claimed operation');
  assert.equal(await withClinicState(session, state => state.call.cal?.selected), 'A');
  // Reconciliation uses the immutable claim even if a separate selection existed.
  await withClinicState(session, state => { state.call.cal!.selected = 'B'; });
  reads.length = 0;
  const reconciled = await calClinicAction(session, { action: 'booking_status' });
  assert.equal(reconciled.status, 'cancelled'); assert.equal(reconciled.appointment?.reference, 'A');
  assert.deepEqual(reads, ['/v2/bookings/operation-a']);

  await withClinicState(session, state => {
    state.call.cal!.selected = 'B';
    state.call.cal!.appointments.B.createdHere = true;
    state.call.identity!.grant!.expiresAt = Date.now() - 1;
  });
  assert.equal((await calClinicAction(session, { action: 'booking_status' })).status, 'verification_required', 'A different same-call booking cannot authorize replay of an expired returning-booking result');

  wrongCreate = true;
  await setClinicIdentityContact('wrong-create-time', contact);
  await withClinicState('wrong-create-time', state => { state.call.cal = { appointments: {}, operation: {
    id: 'claimed-create', kind: 'book', slotId: 'cal:' + start, status: 'uncertain', startedAt: Date.now(),
    bookingDetails: { department: 'adult', visitType: 'general_consultation' },
  } }; });
  assert.equal((await calClinicAction('wrong-create-time', { action: 'booking_status' })).status, 'outcome_unknown', 'Matching request metadata cannot confirm a different appointment start');
  assert.equal(await withClinicState('wrong-create-time', state => state.call.cal?.selected), undefined);
  console.log('Clinic operation claims: concurrent lookup, immutable reconciliation reference and requested start checks passed.');
 } finally { release(); globalThis.fetch = originalFetch; }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
