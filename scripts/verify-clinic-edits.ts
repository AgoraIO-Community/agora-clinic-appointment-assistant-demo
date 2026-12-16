import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/clinic/route';
import { POST as identify } from '../app/api/clinic/identity/route';
import { createClinicSession, getClinicSession } from '../lib/clinic-session';
import { bindClinicChannel } from '../lib/clinic-events';
import { setClinicIdentityContact } from '../lib/clinic-identity';
import { withClinicState } from '../lib/clinic-store';
import { clinicVoicePreferences } from '../lib/clinic-preferences';
import { nextClinicTestDay } from './clinic-test-fixtures';

const previousFetch = globalThis.fetch;
process.env.NEXT_AGORA_APP_CERTIFICATE = 'offline-fixture';
process.env.CAL_API_KEY = 'offline-fixture';
process.env.CAL_EVENT_TYPE_ID = '42';
delete process.env.REDIS_URL;
delete process.env.VERCEL_ENV;
delete process.env.AGORA_CUSTOMER_ID;
delete process.env.AGORA_CUSTOMER_SECRET;
const email = 'sam@example.test';
const patientName = 'Sam Example';
const date = nextClinicTestDay();
const morning = { department: 'adult', visitType: 'general_consultation', date };
const start = Date.parse(date + 'T14:00:00Z');
const slots = Array.from({ length: 6 }, (_, index) => ({
  start: new Date(start + index * 1800000).toISOString(),
  end: new Date(start + (index + 1) * 1800000).toISOString(),
}));
type Booking = {
  uid: string; start: string; end: string; eventTypeId: number; status: string;
  metadata: Record<string, string>; bookingFieldsResponses: { notes: string };
  attendees: { name: string; email: string }[];
};
const calendar = new Map<string, Booking>();
const writes: string[] = [];
let failure = '';
let holdCreate: Promise<void> | undefined;
const success = (data: unknown) => Response.json({ status: 'success', data });
globalThis.fetch = async (url, init) => {
  const { origin, pathname, searchParams } = new URL(String(url));
  assert.equal(origin, 'https://api.cal.com');
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  if (pathname.endsWith('/send-code')) return success({ sent: true });
  if (pathname.endsWith('/verify-code')) return success({ verified: body.code === '123456' });
  if (pathname === '/v2/slots') {
    return success({ [date]: failure === 'busy' ? [] : slots });
  }
  if (pathname === '/v2/bookings' && init?.method === 'POST') {
    writes.push('create');
    if (failure === 'reject') return new Response(null, { status: 409 });
    if (holdCreate) await holdCreate;
    const existing = [...calendar.values()].some(b => b.start === body.start && b.status === 'accepted');
    assert.equal(Boolean(body.allowConflicts), existing);
    const item = { uid: 'test-' + calendar.size, start: body.start,
      end: new Date(Date.parse(body.start) + 1800000).toISOString(), eventTypeId: 42,
      status: failure === 'pending' ? 'pending' : 'accepted', attendees: [body.attendee],
      metadata: body.metadata, bookingFieldsResponses: body.bookingFieldsResponses };
    calendar.set(item.uid, item);
    if (failure === 'lost_create') throw new Error('Response lost after saving');
    return success(item);
  }
  if (pathname === '/v2/bookings') {
    return success([...calendar.values()].filter(item => item.attendees[0].email === searchParams.get('attendeeEmail')));
  }
  const [, , , uid, action] = pathname.split('/');
  const item = calendar.get(uid);
  assert.ok(item, pathname);
  if (action === 'cancel') {
    writes.push('cancel ' + uid);
    if (failure === 'reject_cancel' && uid === 'test-0') return new Response(null, { status: 409 });
    item.status = 'cancelled';
    if (failure === 'lost_cancel') throw new Error('Response lost after cancelling');
  }
  return success(item);
};

async function session() {
  const token = createClinicSession();
  const id = getClinicSession(token)!;
  await setClinicIdentityContact(id, { patientName, email });
  await bindClinicChannel(id, 'offline');
  const call = async (action: string, args: Record<string, unknown> = {}, route = POST) => {
    const response = await route(new NextRequest('https://clinic.example.test/api/clinic', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify({ action, ...args }),
    }));
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.doesNotMatch(JSON.stringify(result), /sam@example|changed@example|123456|offline-fixture/);
    return result;
  };
  const click = (reviewId: string) => call('confirm_review', { reviewId });
  const edit = (input: Record<string, unknown>) => call('edit_visit', { input });
  return { id, call, click, edit };
}

async function checkVoiceChoice() {
  const { call } = await session();
  const yesterday = new Date(Date.parse(date + 'T12:00:00Z') - 86400000);
  const say = (turn: number, text: string) => call('voice_preferences', { ...clinicVoicePreferences(turn, text, yesterday) });
  const search = (extra = {}) => call('search', { audience: 'voice', input: { ...morning, ...extra } });
  for (const [utterance, expected] of [
    ['How about eleven thirty tomorrow morning?', '11:30'],
    ['Can I do half past ten?', '10:30'],
    ['Make it two PM.', '14:00'],
    ['I am available after ten.', undefined],
    ["I don't want 9:30.", undefined],
    ['That certainly is working for me.', undefined],
  ]) assert.equal(clinicVoicePreferences(1, utterance!).time, expected);
  await say(1, "I'm free tomorrow morning.");
  assert.equal((await search()).status, 'clarification_required');
  await say(2, "It's an initial visit.");
  const offered = await search();
  assert.equal(offered.options.length, 6);
  await say(3, 'That certainly is working for me.');
  assert.equal((await search({ preferredTime: offered.options[0].time })).status, 'clarification_required');
  assert.equal((await call('receipt')).options.length, 6);
  const updated = await call('edit_visit', { input: { visitType: 'follow_up', department: 'pediatrics', reasonForVisit: 'New note' } });
  assert.equal(updated.status, 'intake_updated');
  const changedOffer = await call('receipt');
  assert.equal(changedOffer.edit.reasonForVisit, 'New note');
  assert.equal(changedOffer.search.visitType, 'follow_up');
  assert.equal(changedOffer.options[0].department, 'pediatrics');
  await call('edit_visit', { input: { department: 'adult', visitType: 'general_consultation', reasonForVisit: '' } });
  const change = await call('prepare_reschedule', { input: { original: { date }, weekday: 'thursday' } });
  assert.equal(change.status, 'clarification_required');
  await say(4, 'Just a new initial visit tomorrow at ten thirty in the morning.');
  const exact = await search({ preferredTime: '10:30' });
  assert.equal(exact.status, 'confirmation_required');
  assert.match(exact.readBack, /10:30 AM/);
  assert.equal(exact.options.length, 1);
  const snapshot = await call('receipt');
  assert.equal((await call('change_time', { reviewId: exact.reviewId, version: snapshot.edit.version })).status, 'available');
  assert.equal((await call('confirm_review', { reviewId: exact.reviewId })).status, 'review_required');
  assert.equal((await call('discard_changes')).status, 'discarded');
  assert.equal((await call('receipt')).options.length, 0);
  assert.equal((await call('find_my_appointments', { purpose: 'reschedule' })).status, 'verification_required');
  await call('discard_changes');
  assert.equal((await search()).status, 'available');
  assert.equal(writes.length, 0);
}

async function newVisit() {
  const client = await session();
  const { call, click, edit } = client;
  const offered = await call('search', morning);
  const selected = await call('select_slot', { slotId: offered.options[2].id });
  const form = (await call('receipt')).edit;
  await edit({ openEditor: true, slotId: form.slotId, version: form.version });
  assert.equal((await click(selected.reviewId)).status, 'review_required');
  const reviewed = await edit({ reasonForVisit: 'Review results', time: '10:30' });
  assert.equal(reviewed.status, 'confirmation_required');
  assert.match(reviewed.readBack, /10:30 AM.*Review results/);
  assert.equal((await click(selected.reviewId)).status, 'review_required');
  const booked = await click(reviewed.reviewId);
  assert.equal(booked.status, 'booked');
  assert.equal(booked.appointment.reasonForVisit, 'Review results');
  return { ...client, reference: booked.appointment.reference };
}

async function details() {
  const { call, edit, click, reference } = await newVisit();
  const proposed = await edit({ reference, visitType: 'follow_up', reasonForVisit: '' });
  assert.equal(proposed.status, 'confirmation_required');
  assert.match(proposed.readBack, /same time.*follow-up.*removed/i);
  assert.equal((await call('receipt')).bookingReview.kind, 'update');
  assert.equal((await call('discard_changes', { reviewId: proposed.reviewId })).status, 'discarded');
  assert.equal((await click(proposed.reviewId)).status, 'review_required');
  assert.equal((await call('receipt')).appointment.reasonForVisit, 'Review results');
  assert.deepEqual(writes, ['create']);
  const first = await edit({ reference, visitType: 'follow_up' });
  const next = await call('edit_visit', { audience: 'voice', input: { reference, reasonForVisit: '' } });
  assert.notEqual(first.reviewId, next.reviewId);
  assert.equal((await click(first.reviewId)).status, 'review_required');
  const answer = 'Yes, make that change.';
  await call('booking_reply', { reviewId: next.reviewId, readBack: next.readBack, reply: answer, submit: true, turnId: 10, answerAt: Date.now() });
  const updated = await call('booking_decision', { audience: 'voice', decision: 'confirm', reviewId: next.reviewId, reply: answer });
  assert.equal(updated.status, 'updated');
  assert.equal(updated.appointment.reference, reference);
  assert.equal(updated.appointment.visitType, 'follow_up');
  assert.equal(updated.appointment.time, '10:30');
  assert.equal(updated.appointment.reasonForVisit, undefined);
  assert.equal((await click(next.reviewId)).status, 'updated');
  assert.deepEqual(writes, ['create', 'create', 'cancel test-0']);
  assert.equal(calendar.get('test-1')?.bookingFieldsResponses.notes, 'Visit: Adult care — Follow-up visit');

  const newEmail = 'changed@example.test';
  const combined = { reference, patientName: 'Sam Sample', newEmail, department: 'pediatrics', time: '11:00', reasonForVisit: 'Routine follow-up' };
  assert.equal((await edit(combined)).status, 'verify_new_email');
  assert.equal((await call('edit_visit', { audience: 'voice', input: combined })).status, 'invalid_request');
  const address = { purpose: 'change_email', newEmail };
  assert.equal((await call('request', address, identify)).status, 'verification_sent');
  assert.equal((await call('verify', { ...address, code: '111111' }, identify)).status, 'invalid_code');
  assert.equal((await edit(combined)).status, 'verify_new_email');
  assert.equal((await call('verify', { ...address, code: '123456' }, identify)).status, 'verified');
  assert.equal((await call('receipt')).verification.status, 'unverified');
  const proposal = await edit(combined);
  assert.match(proposal.readBack, /Sam Sample.*11:00 AM.*Pediatrics.*Routine follow-up.*new verified email/);
  const saved = await click(proposal.reviewId);
  assert.equal(saved.status, 'updated');
  assert.equal(saved.appointment.patientName, 'Sam Sample');
  assert.equal(saved.appointment.department, 'pediatrics');
  assert.equal(saved.appointment.visitType, 'follow_up');
  assert.equal(saved.appointment.reasonForVisit, 'Routine follow-up');
  assert.equal(calendar.get('test-2')?.attendees[0].email, newEmail);
  assert.equal((await call('current_appointment')).appointment.time, '11:00');
  assert.equal((await call('find_my_appointments')).appointments.length, 1);
  assert.equal((await call('receipt')).verification.status, 'verified');
  const cancel = await call('cancel', { input: { reference, confirmed: true } });
  assert.equal(cancel.status, 'confirmation_required');
  assert.equal((await call('receipt')).appointment.status, 'booked');
  assert.equal((await click(cancel.reviewId)).status, 'cancelled');
}

async function failureCases() {
  for (const mode of ['busy', 'reject', 'reject_cancel', 'pending', 'lost_create', 'lost_cancel', 'external']) {
    calendar.clear();
    writes.length = 0;
    const { call, edit, click, reference } = await newVisit();
    const review = await edit({ reference, reasonForVisit: 'Corrected' });
    failure = mode;
    if (mode === 'external') calendar.get('test-0')!.start = slots[4].start;
    const result = await click(review.reviewId);
    if (mode.startsWith('lost_')) {
      assert.equal(result.status, 'outcome_unknown');
      assert.equal((await call('discard_changes')).status, 'outcome_unknown');
      assert.equal((await call('receipt')).checking, true);
      const recovered = await call('booking_status');
      assert.equal(recovered.status, 'updated');
      assert.equal((await call('receipt')).appointment.reasonForVisit, 'Corrected');
      assert.deepEqual(writes, ['create', 'create', 'cancel test-0']);
    } else {
      assert.equal(result.status, mode === 'external' ? 'appointment_changed' : 'booking_rejected');
      assert.equal(calendar.get('test-0')?.status, 'accepted');
      assert.equal([...calendar.values()].filter(row => row.status !== 'cancelled').length, 1);
    }
    failure = '';
  }
}

async function concurrency() {
  calendar.clear();
  writes.length = 0;
  const first = await newVisit();
  const other = await session();
  await withClinicState(other.id, state => { state.call.identity = { grant: { email, expiresAt: Date.now() + 60000 } }; });
  const lookup = await other.call('find_my_appointments');
  const a = await first.edit({ reference: first.reference, reasonForVisit: 'First edit' });
  const b = await other.edit({ reference: lookup.appointment.reference, reasonForVisit: 'Other edit' });
  let release!: () => void;
  holdCreate = new Promise<void>(resolve => { release = resolve; });
  const saving = first.click(a.reviewId);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await first.click(a.reviewId)).status, 'outcome_unknown');
  assert.equal((await other.click(b.reviewId)).status, 'booking_conflict');
  release();
  assert.equal((await saving).status, 'updated');
  assert.deepEqual(writes, ['create', 'create', 'cancel test-0']);
}

async function main() {
  try {
    await checkVoiceChoice();
    await details();
    await failureCases();
    await concurrency();
    console.log('Visit changes: draft, voice, multiple edits, contact verification, rejection, reconciliation and concurrent calls passed.');
  } finally {
    globalThis.fetch = previousFetch;
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
