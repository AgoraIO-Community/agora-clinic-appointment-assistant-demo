import { nextClinicTestDay } from './clinic-test-fixtures';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/clinic/route';
import { createClinicSession, getClinicSession } from '../lib/clinic-session';
import { setClinicIdentityContact } from '../lib/clinic-identity';
import { withClinicState } from '../lib/clinic-store';
import { bindClinicChannel } from '../lib/clinic-events';
import { getScenarioTools } from '../lib/agent-tools';

process.env.NEXT_AGORA_APP_CERTIFICATE = 'cal-provider-test-secret';
process.env.CAL_API_KEY = 'cal_test_only';
process.env.CAL_EVENT_TYPE_ID = '42';
delete process.env.REDIS_URL;
delete process.env.VERCEL_ENV;
const originalFetch = globalThis.fetch;
const booked = new Map<string, Record<string, unknown>>();
const requests: { path: string; method: string; body: Record<string, unknown> }[] = [];
let timeoutCreate = false;
let timeoutReschedule = false;
let failNextBookingRead = false;
let wrongOwnerResponse = false;
let dropNotes = false;
let omitSummaryNotes = false;
let changedRescheduleNotes: 'drop' | 'change' | undefined;
const nextDay = nextClinicTestDay();
const starts = ['15:00:00Z', '16:00:00Z', '17:00:00Z'].map(time => nextDay + 'T' + time);
const end = (start: string) => new Date(Date.parse(start) + 30 * 60000).toISOString();
const success = (data: unknown, extra = {}) => new Response(JSON.stringify({ status: 'success', data, ...extra }), { status: 200, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  const method = init?.method || 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  requests.push({ path: url.pathname, method, body });
  assert.equal(url.origin, 'https://api.cal.com');
  if (url.pathname === '/v2/slots') return success({ [nextDay]: starts.map(start => ({ start, end: end(start) })) });
  if (url.pathname === '/v2/bookings' && method === 'POST') {
    const uid = 'booking-' + (booked.size + 1);
    const booking = { uid, eventTypeId: 42, start: body.start, end: end(body.start), status: 'accepted', attendees: [{ name: body.attendee.name, email: body.attendee.email }], metadata: body.metadata, bookingFieldsResponses: dropNotes ? undefined : body.bookingFieldsResponses, location: 'Video visit: https://meet.example.test/private-room', hosts: [{ email: 'private-host@example.test' }], guests: ['private-guest@example.test'] };
    booked.set(uid, booking);
    if (timeoutCreate) throw new Error('Simulated lost response after commit');
    return success(wrongOwnerResponse ? { ...booking, attendees: [{ name: 'Other', email: 'other@example.test' }] } : omitSummaryNotes ? { ...booking, bookingFieldsResponses: undefined } : booking);
  }
  if (url.pathname === '/v2/bookings') {
    assert.equal(url.searchParams.get('eventTypeId'), '42');
    assert.ok(url.searchParams.get('attendeeEmail'));
    // Deliberately ignore provider filters: our own boundary must still isolate callers/event types.
    return success([...booked.values()].map(value => omitSummaryNotes ? { ...value, bookingFieldsResponses: undefined } : value).concat([{ uid: 'outsider', eventTypeId: 99, start: starts[0], end: end(starts[0]), status: 'accepted', attendees: [{ name: 'Outsider', email: 'alice@example.test' }] }]), { pagination: { hasMore: false } });
  }
  const match = url.pathname.match(/^\/v2\/bookings\/([^/]+)(?:\/(reschedule|cancel))?$/);
  if (match) {
    if (method === 'GET' && failNextBookingRead) {
      failNextBookingRead = false;
      return new Response(null, { status: 503 });
    }
    const existing = booked.get(match[1]);
    assert.ok(existing);
    if (match[2] === 'reschedule') {
      const updated = { ...existing, uid: match[1] + '-moved', start: body.start, end: end(body.start),
        bookingFieldsResponses: changedRescheduleNotes === 'drop' ? undefined : changedRescheduleNotes === 'change' ? { notes: 'Different reason' } : existing.bookingFieldsResponses };
      booked.set(String(updated.uid), updated);
      booked.set(match[1], { ...existing, status: 'cancelled', rescheduledToUid: updated.uid });
      if (timeoutReschedule) throw new Error('Simulated lost reschedule response');
      return success(updated);
    }
    if (match[2] === 'cancel') {
      const updated = { ...existing, status: 'cancelled' };
      booked.set(match[1], updated);
      return success(updated);
    }
    return success(existing);
  }
  throw new Error('Unexpected endpoint: ' + url.pathname);
};
async function session(email = 'alice@example.test') {
  const token = createClinicSession();
  const id = getClinicSession(token)!;
  await setClinicIdentityContact(id, { patientName: email.startsWith('alice') ? 'Alice Demo' : 'Bob Demo', email });
  await bindClinicChannel(id, 'test-' + id);
  return { token, id };
}
async function call(token: string, body: Record<string, unknown>) {
  const response = await POST(new NextRequest('https://clinic.example.test/api/clinic', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) }));
  assert.equal(response.status, 200);
  return response.json();
}
async function confirmedChange(token: string, body: Record<string, unknown>) {
  const proposal = await call(token, body);
  if (proposal.status !== 'confirmation_required') return proposal;
  assert.ok(proposal.reviewId && proposal.readBack);
  return call(token, { action: 'confirm_review', reviewId: proposal.reviewId });
}
let replyTurn = 0;
async function approve(token: string, booking: Record<string, unknown>) {
  const review = await call(token, { ...booking, confirmed: false });
  assert.equal(review.status, 'confirmation_required');
  const decision = await call(token, { action: 'booking_decision', reviewId: review.reviewId, decision: 'confirm', reply: 'Yes, please.' });
  assert.equal(decision.status, 'awaiting_reply');
  const result = await call(token, { action: 'booking_reply', reviewId: review.reviewId, readBack: review.readBack, reply: 'Yes, please.', turnId: ++replyTurn });
  assert.equal(result.status, 'confirmed');
}
const search = { action: 'search', department: 'adult', visitType: 'general_consultation' };
async function main() {
try {
  const alice = await session();
  const options = (await call(alice.token, search)).options;
  assert.equal(options.length, 3);
  const booking = { action: 'book', department: 'adult', visitType: 'general_consultation', slotId: options[0].id, patientName: 'Alice Demo', phone: '', reasonForVisit: '  Routine follow-up   requested by caller.  ', confirmed: true };
  assert.equal((await call(alice.token, { ...booking, patientName: 'Someone Else' })).status, 'contact_mismatch');
  for (const invalid of ['See https://example.test/notes', 'Go to www.example.org', 'x'.repeat(241), { text: 'not a string' }, 42]) {
    const beforeInvalid = requests.length;
    assert.equal((await call(alice.token, { ...booking, reasonForVisit: invalid })).status, 'invalid_request');
    assert.equal(requests.length, beforeInvalid, 'Invalid reason must not reach the provider');
  }
  const review = await call(alice.token, booking);
  assert.equal(review.status, 'confirmation_required', 'A model confirmation alone cannot book');
  const answer = (readBack: string, reply: string) => call(alice.token, { action: 'booking_reply', readBack, reply, turnId: ++replyTurn });
  for (const reply of ['Just put cough for three days.', 'Twelve AM.', 'Yes, but change the time.', 'No.']) {
    assert.equal((await answer(review.readBack, reply)).status, 'review_required');
    assert.equal((await call(alice.token, booking)).status, 'confirmation_required');
  }
  assert.equal((await answer('Shall I book this appointment?', 'Yes.')).status, 'review_required', 'A partial read-back cannot authorize booking');
  await approve(alice.token, booking);
  const changed = { ...booking, reasonForVisit: 'A different reason' };
  assert.equal((await call(alice.token, changed)).status, 'confirmation_required');
  assert.equal((await answer(review.readBack, 'Yes.')).status, 'review_required');
  assert.equal(requests.filter(r => r.method === 'POST').length, 0);
  await approve(alice.token, booking);
  const before = requests.length;
  const [first, duplicate] = await Promise.all([call(alice.token, booking), call(alice.token, booking)]);
  assert.equal(first.status, 'booked');
  assert.doesNotMatch(JSON.stringify(first), /meet\.example|private-room/);
  assert.equal(first.appointment.reasonForVisit, 'Routine follow-up requested by caller.');
  const sent = requests.find(r => r.path === '/v2/bookings' && r.method === 'POST')!;
  assert.deepEqual(sent.body.bookingFieldsResponses, { notes: 'Visit: Adult care — Initial visit\nReason: Routine follow-up requested by caller.' });
  assert.equal((await call(alice.token, { ...booking, reasonForVisit: 'Changed reason' })).status, 'booking_conflict');
  assert.equal((await call(alice.token, { ...booking, visitType: 'follow_up' })).status, 'booking_conflict');
  assert.ok(['outcome_unknown', 'already_booked'].includes(duplicate.status));
  assert.equal(requests.slice(before).filter(r => r.path === '/v2/bookings' && r.method === 'POST').length, 1);
  const receipt = await call(alice.token, { action: 'receipt' });
  assert.equal(receipt.appointment.status, 'booked');
  assert.match(receipt.appointment.location, /https:\/\/meet\.example/);
  assert.doesNotMatch(JSON.stringify(receipt), /private-host|private-guest|booking-1|cal_test_only/);
  assert.equal((await call(alice.token, { action: 'lookup_appointment', input: { reference: first.appointment.reference, lastName: 'Demo' } })).status, 'verification_required');
  const bob = await session('bob@example.test');
  assert.equal((await call(bob.token, { action: 'current_appointment' })).status, 'not_found');
  assert.equal((await call(bob.token, { action: 'select_appointment', reference: first.appointment.reference })).status, 'not_found');
  assert.equal((await call(bob.token, { action: 'find_my_appointments', email: 'alice@example.test' })).status, 'verification_required');
  await withClinicState(bob.id, state => { state.call.identity = { grant: { email: 'bob@example.test', expiresAt: Date.now() + 60000 } }; });
  assert.equal((await call(bob.token, { action: 'find_my_appointments', email: 'alice@example.test' })).status, 'not_found');
  const returning = await session();
  await withClinicState(returning.id, state => { state.call.identity = { grant: { email: 'alice@example.test', expiresAt: Date.now() + 60000 } }; });
  const own = await call(returning.token, { action: 'find_my_appointments' });
  assert.equal(own.appointments.length, 1);
  assert.doesNotMatch(JSON.stringify(own), /meet\.example|private-room/);
  assert.equal(own.appointment.patientName, 'Alice Demo');
  assert.equal(own.appointment.reasonForVisit, 'Routine follow-up requested by caller.');
  await withClinicState(returning.id, state => { state.call.identity!.grant!.expiresAt = Date.now() - 1; });
  assert.equal((await call(returning.token, { action: 'receipt' })).appointment, null);
  assert.equal((await call(returning.token, { action: 'cancel', input: { reference: own.appointment.reference, confirmed: true } })).status, 'verification_required');
  const replacement = (await call(alice.token, search)).options[1];
  const move = { action: 'reschedule', input: { reference: first.appointment.reference, slotId: replacement.id, confirmed: true } };
  assert.equal((await call(alice.token, { action: 'select_slot', slotId: replacement.id })).status, 'selected');
  const offered = await call(alice.token, { action: 'receipt' });
  assert.equal((await call(alice.token, { action: 'current_appointment' })).status, 'found');
  const refreshed = await call(alice.token, { action: 'receipt' });
  assert.deepEqual(refreshed.options, offered.options);
  assert.equal(refreshed.selectedSlot?.id, replacement.id);
  const beforeMove = requests.length;
  failNextBookingRead = true;
  assert.equal((await confirmedChange(alice.token, move)).status, 'provider_unavailable');
  assert.deepEqual(requests.slice(beforeMove).map(r => r.method), ['GET']);
  const moved = await confirmedChange(alice.token, move);
  assert.equal(requests.slice(beforeMove).filter(r => r.method === 'POST').length, 1);
  assert.equal(moved.status, 'rescheduled');
  assert.equal(moved.appointment.id, replacement.id);
  assert.equal(moved.appointment.reasonForVisit, 'Routine follow-up requested by caller.');
  const cancel = { action: 'cancel', input: { reference: first.appointment.reference, confirmed: true } };
  const beforeCancel = requests.length;
  failNextBookingRead = true;
  assert.equal((await confirmedChange(alice.token, cancel)).status, 'provider_unavailable');
  assert.deepEqual(requests.slice(beforeCancel).map(r => r.method), ['GET']);
  assert.equal((await confirmedChange(alice.token, cancel)).status, 'cancelled');
  assert.equal(requests.slice(beforeCancel).filter(r => r.method === 'POST').length, 1);
  const afterCancel = requests.length;
  assert.equal((await confirmedChange(alice.token, cancel)).status, 'cancelled');
  assert.equal(requests.length, afterCancel);
  assert.equal((await call(alice.token, { action: 'receipt' })).appointment.status, 'cancelled');
  const uncertain = await session();
  const available = (await call(uncertain.token, search)).options[0];
  timeoutCreate = true;
  const uncertainBook = { ...booking, slotId: available.id };
  await approve(uncertain.token, uncertainBook);
  assert.equal((await call(uncertain.token, uncertainBook)).status, 'outcome_unknown');
  const afterUnknown = requests.length;
  assert.equal((await call(uncertain.token, { ...uncertainBook, reasonForVisit: 'Changed while pending' })).status, 'booking_conflict');
  assert.equal((await call(uncertain.token, { ...uncertainBook, visitType: 'follow_up' })).status, 'booking_conflict');
  assert.equal((await call(uncertain.token, uncertainBook)).status, 'outcome_unknown');
  assert.equal(requests.length, afterUnknown);
  timeoutCreate = false;
  const recovered = await call(uncertain.token, { action: 'booking_status', slotId: available.id });
  assert.equal(recovered.status, 'booked');
  timeoutReschedule = true;
  const next = (await call(uncertain.token, search)).options[2];
  assert.equal((await confirmedChange(uncertain.token, { action: 'reschedule', input: { reference: recovered.appointment.reference, slotId: next.id, confirmed: true } })).status, 'outcome_unknown');
  assert.equal((await call(uncertain.token, { action: 'booking_status', slotId: next.id })).status, 'rescheduled');
  timeoutReschedule = false;
  const omitted = await session();
  await call(omitted.token, search);
  await approve(omitted.token, { ...booking, reasonForVisit: '' });
  const withoutReason = await call(omitted.token, { ...booking, reasonForVisit: '{{args.reasonForVisit}}' });
  assert.equal(withoutReason.status, 'booked');
  assert.equal(withoutReason.appointment.reasonForVisit, undefined);
  assert.deepEqual(requests.filter(r => r.path === '/v2/bookings' && r.method === 'POST').at(-1)!.body.bookingFieldsResponses, { notes: 'Visit: Adult care — Initial visit' });
  const summaryOnly = await session();
  await call(summaryOnly.token, search);
  await approve(summaryOnly.token, booking);
  omitSummaryNotes = true;
  assert.equal((await call(summaryOnly.token, booking)).status, 'outcome_unknown');
  const fullDetails = await call(summaryOnly.token, { action: 'booking_status', slotId: booking.slotId });
  assert.equal(fullDetails.status, 'booked', 'A full booking GET can confirm notes omitted from create/list summary responses');
  assert.equal(fullDetails.appointment.reasonForVisit, 'Routine follow-up requested by caller.');
  omitSummaryNotes = false;
  const stripped = await session();
  await call(stripped.token, search);
  await approve(stripped.token, booking);
  dropNotes = true;
  assert.equal((await call(stripped.token, booking)).status, 'outcome_unknown');
  assert.equal((await call(stripped.token, { action: 'booking_status', slotId: booking.slotId })).status, 'outcome_unknown');
  dropNotes = false;
  for (const behavior of ['drop', 'change'] as const) {
    const moving = await session();
    await call(moving.token, search);
    await approve(moving.token, booking);
    const initial = await call(moving.token, booking);
    assert.equal(initial.status, 'booked');
    const movedSlot = (await call(moving.token, search)).options[1];
    changedRescheduleNotes = behavior;
    const mutation = { action: 'reschedule', input: { reference: initial.appointment.reference, slotId: movedSlot.id, confirmed: true } };
    assert.equal((await confirmedChange(moving.token, mutation)).status, 'outcome_unknown');
    assert.equal((await call(moving.token, { action: 'booking_status', slotId: movedSlot.id })).status, 'outcome_unknown');
    await call(moving.token, { action: 'current_appointment' });
    assert.equal((await call(moving.token, { action: 'booking_status', slotId: movedSlot.id })).status, 'outcome_unknown', 'Refreshing a selected appointment cannot erase the confirmed purpose used for reconciliation');
    const writes = requests.filter(r => r.method === 'POST').length;
    assert.equal((await confirmedChange(moving.token, mutation)).status, 'outcome_unknown');
    assert.equal(requests.filter(r => r.method === 'POST').length, writes, 'Missing purpose after reschedule cannot cause another POST');
    changedRescheduleNotes = undefined;
  }
  const tainted = await session();
  await call(tainted.token, search);
  await approve(tainted.token, booking);
  wrongOwnerResponse = true;
  assert.equal((await call(tainted.token, booking)).status, 'outcome_unknown');
  assert.equal((await call(tainted.token, { action: 'receipt' })).appointment, null);
  const tools = getScenarioTools('https://clinic.example.test', alice.token);
  assert.ok(tools.some(t => t.function.name === 'cancel_clinic_appointment'));
  assert.ok(tools.some(t => t.function.name === 'find_my_clinic_appointments'));
  assert.ok(!tools.some(t => t.function.name === 'lookup_clinic_appointment_by_time'));
  console.log('Cal provider privacy, API flow, retry/reconciliation, cancellation, grant expiry and tool contracts passed.');
} finally { globalThis.fetch = originalFetch; }

}
main().catch(error => { console.error(error); process.exitCode = 1; });
