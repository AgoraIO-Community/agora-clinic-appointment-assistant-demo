import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/clinic/route';
import { createClinicSession, getClinicSession } from '../lib/clinic-session';
import { setClinicIdentityContact } from '../lib/clinic-identity';
import { bindClinicChannel } from '../lib/clinic-events';
import { matchesClinicReview } from '../lib/clinic-consent';
import { clinicVoicePreferences } from '../lib/clinic-preferences';
import { withClinicState } from '../lib/clinic-store';

// Keep Date.now() and new Date() on the same day for the booking fixtures.
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T12:00:00Z') });
process.env.NEXT_AGORA_APP_CERTIFICATE = 'local-fixture';
process.env.CAL_API_KEY = 'offline';
process.env.CAL_EVENT_TYPE_ID = '42';
delete process.env.REDIS_URL;
delete process.env.VERCEL_ENV;
delete process.env.AGORA_CUSTOMER_ID;
delete process.env.AGORA_CUSTOMER_SECRET;
const originalFetch = globalThis.fetch;
const toEnd = (start: string) => new Date(Date.parse(start) + 30 * 60000).toISOString();
const email = 'taylor@example.test';
const patientName = 'Taylor Example';
function entry(uid: string, start: string) {
  return { uid, start, end: toEnd(start), eventTypeId: 42, status: 'accepted', attendees: [{ name: patientName, email }],
    metadata: { clinicDepartment: 'adult', clinicVisitType: 'follow_up' }, bookingFieldsResponses: { notes: 'Visit: Adult care — Follow-up visit' } };
}
const thursday = entry('thu', '2026-12-17T15:00:00.000Z');
const friday = entry('fri', '2026-12-11T15:00:00.000Z');
const calendar = new Map([['thu', thursday], ['fri', friday]]);
const replacement = '2026-12-14T16:00:00.000Z';
let slots = [replacement, '2026-12-14T23:00:00.000Z', '2026-12-15T00:30:00.000Z'];
let creates = 0, moves = 0, cancels = 0;
let rejectMove = false, loseMoveResponse = false;
const success = (data: unknown) => Response.json({ status: 'success', data });
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  assert.equal(url.origin, 'https://api.cal.com');
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  if (url.pathname === '/v2/slots') return success({ data: slots.map(start => ({ start, end: toEnd(start) })) });
  if (url.pathname === '/v2/bookings' && init?.method === 'POST') {
    const row = { ...entry('new-' + ++creates, body.start), metadata: body.metadata, bookingFieldsResponses: body.bookingFieldsResponses };
    calendar.set(row.uid, row);
    return success(row);
  }
  if (url.pathname === '/v2/bookings') return success([...calendar.values()]);
  const [, uid, action] = url.pathname.match(/^\/v2\/bookings\/([^/]+)(?:\/(reschedule|cancel))?$/) || [];
  const row = calendar.get(uid);
  assert.ok(row, url.pathname);
  if (action === 'cancel') {
    cancels++;
    calendar.set(uid, { ...row, status: 'cancelled' });
  } else if (action === 'reschedule') {
    if (rejectMove) return new Response(null, { status: 409 });
    moves++;
    calendar.set(uid, { ...row, start: body.start, end: toEnd(body.start) });
    if (loseMoveResponse) throw new Error('Simulated response lost after the move');
  }
  return success(calendar.get(uid));
};
async function session() {
  const token = createClinicSession();
  const id = getClinicSession(token)!;
  await setClinicIdentityContact(id, { patientName, email });
  return { id, call: async (action: string, fields: Record<string, unknown> = {}) => {
    const response = await POST(new NextRequest('https://clinic.example.test/api/clinic', { method: 'POST',
      headers: { authorization: 'Bearer ' + token }, body: JSON.stringify({ action, ...fields }) }));
    assert.equal(response.status, 200);
    return response.json();
  } };
}
const search = { department: 'adult', visitType: 'follow_up' };
const details = { ...search, patientName, slotId: 'cal:' + replacement, reasonForVisit: 'Routine review' };
async function checkMoves() {
  const { id, call } = await session();
  await withClinicState(id, s => { s.call.identity = { grant: { email, expiresAt: Date.now() + 100000 } }; });
  const list = () => call('find_my_appointments', { purpose: 'reschedule' });
  const select = (choice: Record<string,string>, reference?: string) => call('select_appointment', { choice, reference });
  const lookup = await list();
  assert.equal(lookup.appointments.length, 2);
  const other = lookup.appointments.find((v: { date: string }) => v.date === '2026-12-17').reference;
  assert.equal((await select({ weekday: 'friday' }, other)).status, 'clarification_required');
  assert.equal((await call('search', search)).status, 'clarification_required');
  assert.equal((await call('reset_intake')).status, 'continue_existing_appointment');
  assert.equal((await select({})).status, 'clarification_required');
  calendar.set('fri-late', entry('fri-late','2026-12-11T17:00:00.000Z'));
  await list();
  assert.equal((await select({ weekday:'friday' })).status, 'clarification_required');
  assert.equal((await select({ date:'2026-12-11' })).status, 'clarification_required');
  assert.equal((await select({ weekday:'friday', time:'10:00' })).appointment.date, '2026-12-11');
  calendar.delete('fri-late');
  await list();
  // Reverse the already verified list too. The provider returns 17 before 11; the adapter sorts it.
  await withClinicState(id, s => { s.call.cal!.foundReferences!.reverse(); });
  const selected = await call('find_my_appointments', { audience:'voice', input: { purpose:'reschedule', original:{ weekday:'friday' } } });
  assert.equal(selected.appointment.startsAt, undefined, 'Voice results supply Boston wall time');
  assert.equal((await select({ weekday: 'friday' })).appointment.reference, selected.appointment.reference);
  assert.equal(selected.appointment.date, '2026-12-11');
  assert.match(selected.appointment.spokenDateTime, /Fri.*10:00 AM EST/);
  const ref = selected.appointment.reference;
  const options = await call('search', { ...search, date: '2026-12-14', preferredTime: '18:00' });
  assert.equal(options.matches, false);
  assert.deepEqual(options.options.map((s: { time: string }) => s.time), ['11:00']);
  assert.match(options.options[0].spokenDateTime, /Mon.*11:00 AM EST/);
  const move = async (reference: string, slotId = details.slotId) => {
    const proposal = await call('reschedule', { input: { reference, slotId } });
    if (proposal.status !== 'confirmation_required') return proposal;
    return call('confirm_review', { reviewId: proposal.reviewId });
  };
  assert.equal((await move(other)).status, 'not_found');
  assert.equal((await move(ref, 'cal:2026-12-14T23:00:00.000Z')).status, 'search_again');
  slots = [];
  assert.equal((await call('search', search)).options.length, 0);
  assert.equal((await move(ref)).status, 'search_again');
  assert.equal((await call('reset_intake')).status, 'continue_existing_appointment');
  slots = [replacement];
  await call('search', search);
  await call('select_slot', { slotId: details.slotId });
  rejectMove = true;
  assert.equal((await move(ref)).status, 'provider_unavailable');
  assert.notEqual((await call('book', { ...details, confirmed:true })).status, 'booked');
  assert.equal((await call('reset_intake')).status, 'continue_existing_appointment');
  rejectMove = false;
  loseMoveResponse = true;
  assert.equal((await move(ref)).status, 'outcome_unknown');
  assert.equal((await move(ref)).status, 'outcome_unknown');
  assert.equal((await call('reset_intake')).status, 'outcome_unknown');
  assert.equal((await call('booking_status')).status, 'rescheduled');
  assert.equal((await move(ref)).status, 'rescheduled');
  assert.equal(calendar.get('fri')?.start, replacement);
  assert.deepEqual(calendar.get('thu'), thursday);
  assert.equal(moves, 1); assert.equal(creates, 0);
  const cancellation = await call('cancel', { input: { reference: ref } });
  await call('confirm_review', { reviewId: cancellation.reviewId });
  const cancelled = await call('receipt');
  assert.equal(cancelled.appointment.status, 'cancelled');
  assert.deepEqual(cancelled.appointments.map((item: { reference: string }) => item.reference), [other]);
  console.log('Verified Fri Dec 11 moved to Mon Dec 14 11 AM EST; Thu Dec 17 untouched; one successful move, zero creates.');
}
async function checkScreenSelection() {
  const { call } = await session();
  const second = '2026-12-14T17:00:00.000Z';
  slots = [replacement, second];
  const offer = await call('search', { ...search, preferredTime: '18:00' });
  assert.equal(offer.matches, false);
  assert.equal((await call('book', { ...details, confirmed: false })).status, 'clarification_required');
  assert.equal((await call('select_slot', { slotId: details.slotId, audience: 'voice' })).status, 'clarification_required');
  const first = await call('select_slot', { slotId: details.slotId });
  assert.equal((await call('receipt')).bookingReview.id, first.reviewId);
  const withNote = await call('book', { ...details, confirmed: false });
  assert.notEqual(first.reviewId, withNote.reviewId);
  const next = await call('select_slot', { slotId: 'cal:' + second });
  assert.ok(next.reviewId);
  assert.notEqual(withNote.reviewId, next.reviewId);
  assert.match(next.readBack, /12:00 PM/);
  assert.match(next.readBack, /Routine review/);
  assert.equal((await call('selected_slot')).reviewId, next.reviewId);
  assert.equal((await call('receipt')).bookingReview.id, next.reviewId);
  assert.equal((await call('confirm_review', { reviewId: withNote.reviewId })).status, 'review_required');
  assert.equal(creates, 0);
  slots = [replacement];
}

async function checkDeclines() {
  const reply = 'Please do not book anything. I want to decide later.';
  const before = creates;
  for (const order of ['decision only', 'decision first', 'transcript first', 'transcript only']) {
    const { call, id } = await session();
    await call('search', search);
    const { reviewId, readBack } = await call('select_slot', { slotId: details.slotId });
    assert.ok(reviewId);
    const transcript = () => call('booking_reply', { reviewId, reply, readBack, submit: true, turnId: 1, answerAt: Date.now() });
    const decline = () => call('booking_decision', { reviewId, reply, decision: 'decline' });
    const click = () => call('confirm_review', { reviewId });
    if (order === 'transcript first' || order === 'transcript only') {
      assert.equal((await transcript()).status, 'review_required');
      assert.equal((await call('receipt')).bookingReview.awaitingDecision, true);
      assert.equal((await click()).status, 'review_required');
    }
    if (order === 'transcript only') {
      assert.equal((await call('selected_slot')).reviewId, reviewId);
      const fresh = await call('select_slot', { slotId: details.slotId });
      assert.ok(fresh.reviewId && fresh.reviewId !== reviewId);
      assert.equal((await decline()).status, 'review_required');
      assert.equal((await click()).status, 'review_required');
      assert.equal((await call('receipt')).bookingReview.awaitingDecision, false);
      assert.equal(creates, before);
      continue;
    }
    await withClinicState(id, state => { state.call.rtm = { channel: 'fixture', revision: 0 }; });
    assert.equal((await decline()).status, 'not_confirmed');
    assert.equal(await withClinicState(id, state => state.call.rtm?.revision), 1);
    if (order === 'decision first') assert.equal((await transcript()).status, 'review_required');
    const cleared = await call('receipt');
    assert.equal(cleared.bookingReview, null);
    assert.equal(cleared.selectedSlot, null);
    assert.ok(cleared.options.some((slot: { id: string }) => slot.id === details.slotId));
    assert.equal((await click()).status, 'review_required');
    assert.equal((await call('selected_slot')).status, 'selection_unavailable');
    assert.equal((await call('booking_decision', { reviewId, reply: 'Yes', decision: 'confirm' })).status, 'review_required');

    const fresh = await call('select_slot', { slotId: details.slotId });
    assert.ok(fresh.reviewId && fresh.reviewId !== reviewId);
    assert.equal((await decline()).status, 'review_required');
    assert.equal((await click()).status, 'review_required');
    assert.equal((await call('receipt')).bookingReview.id, fresh.reviewId);
    assert.equal(creates, before);
  }
  console.log('Declined bookings retire the review and reject stale confirmation in both arrival orders.');
}

async function checkConfirmations() {
  for (const reply of ['That works for me.', 'Please put me down for that appointment.', 'click']) {
    const { call, id } = await session();
    await call('search', search);
    const prepare = (reason = details.reasonForVisit) => call('book', { ...details, reasonForVisit: reason, confirmed:false });
    await prepare('Previous note');
    const old = (await call('receipt')).bookingReview.id;
    await prepare();
    const review = (await call('receipt')).bookingReview;
    const say = (text: string, readBack: string, turnId: number, answerAt=Date.now()) =>
      call('booking_reply', { submit:true, reviewId:review.id, turnId, reply:text, readBack, answerAt });
    const before = creates;
    assert.equal((await call('confirm_review',{reviewId:old})).status,'review_required');
    const spoken = 'Taylor Example, your Adult care follow-up visit is Monday, December 14th at 11 AM for Routine review.';
    assert.equal((await say('Yes', spoken, 1, Date.now()-10000)).status, 'review_required');
    assert.equal((await say('Yes', 'Shall I book this appointment?', 2)).status, 'review_required');
    const classify = (decision: string, text: string, reviewId = review.id) =>
      call('booking_decision', { reviewId, decision, reply: text });
    assert.equal((await classify('confirm', reply, old)).status, 'review_required');
    // These are fixture model outputs. Real semantic classification is exercised with voice.
    const otherReplies = [
      ['change', 'Yes, but change the day.'],
      ['unclear', 'That works for me only if my insurance covers it.'],
    ];
    for (const [i, [decision, text]] of otherReplies.entries()) {
      assert.equal((await say(text, spoken, 3+i)).status, 'review_required');
      assert.equal((await classify(decision, text)).status, 'not_confirmed');
      assert.equal((await call('receipt')).bookingReview.id, review.id);
    }
    // The model cannot approve by quoting only a positive prefix of the actual reply.
    const conditional = 'That works for me only if my insurance covers it.';
    await say(conditional, spoken, 7);
    assert.equal((await classify('confirm', 'That works for me')).status, 'review_required');
    assert.equal((await say('That works for me', spoken, 8)).status, 'review_required');
    assert.equal(creates, before, 'A discarded quote cannot approve a later utterance');
    assert.equal((await classify('unclear', 'That works for me')).status, 'not_confirmed');
    assert.equal((await call('book', { ...details, confirmed:true })).status, 'confirmation_required');
    assert.equal(creates, before);

    if (reply === 'click') {
      await Promise.all([1, 2].map(() => call('confirm_review', { reviewId:review.id })));
    } else if (reply.startsWith('Please')) {
      assert.equal((await classify('confirm', reply)).status, 'awaiting_reply');
      assert.equal((await say(reply, spoken, 10)).status, 'booked');
    } else {
      assert.equal((await say(reply, spoken, 10)).status, 'review_required');
      assert.equal((await classify('confirm', reply)).status, 'booked');
    }
    if (reply !== 'click') await classify('confirm', reply);
    assert.equal(creates, before+1, reply);
    assert.equal((await call('receipt')).appointment.startsAt,replacement);
    assert.equal((await call('book',{...details,confirmed:true})).status,'already_booked');
    assert.equal(creates,before+1);
    await call('reset_intake');
    await call('search', search);
    await prepare();
    const stale = (await call('receipt')).bookingReview.id;
    await withClinicState(id,s=>{s.call.cal!.offer!.expires=Date.now()-1;});
    assert.equal((await call('confirm_review',{reviewId:stale})).status,'review_required');
    assert.equal(creates,before+1);
  }
  console.log('Paired transcript and model decision, both arrival orders, duplicate voice/click, changed and stale reviews passed.');
}
async function checkPatientLifecycle() {
  const original = '2026-12-14T15:00:00.000Z';
  const chosen = '2026-12-14T16:00:00.000Z';
  const newTime = '2026-12-15T16:00:00.000Z';
  for (let round = 1; round <= 3; round++) {
    // A fresh fictional calendar and two signed call sessions for each journey.
    calendar.clear();
    calendar.set('thu', entry('thu', thursday.start));
    slots = [original, chosen, newTime];
    const initialCreates = creates;
    const initialMoves = moves;
    const initialCancels = cancels;
    const caller = await session();
    await caller.call('search', search);
    const first = await caller.call('select_slot', { slotId: 'cal:' + original });
    const second = await caller.call('select_slot', { slotId: 'cal:' + chosen });
    assert.ok(first.reviewId && second.reviewId && first.reviewId !== second.reviewId);
    const selected = await caller.call('receipt');
    assert.equal(selected.selectedSlot.startsAt, chosen);
    assert.equal(selected.bookingReview.id, second.reviewId);
    assert.match(selected.bookingReview.summary, /11:00 AM/);
    assert.equal((await caller.call('confirm_review', { reviewId: first.reviewId })).status, 'review_required');
    assert.equal(creates, initialCreates);
    assert.equal((await caller.call('confirm_review', { reviewId: second.reviewId })).status, 'booked');
    assert.equal((await caller.call('receipt')).appointment.startsAt, chosen);

    const returning = await session();
    assert.equal((await returning.call('find_my_appointments')).status, 'verification_required');
    await withClinicState(returning.id, state => { state.call.identity = { grant: { email, expiresAt: Date.now() + 60000 } }; });
    const originalList = await returning.call('find_my_appointments', { purpose: 'reschedule' });
    assert.equal(originalList.appointments.length, 2);
    const selectedVisit = await returning.call('select_appointment', { choice: { weekday: 'monday' } });
    assert.equal(selectedVisit.appointment.startsAt, chosen);
    const reference = selectedVisit.appointment.reference;
    // The production incident had 16 half-hour starts. 11 AM was outside the old three examples.
    slots = Array.from({ length: 16 }, (_, i) => new Date(Date.parse('2026-12-15T14:00:00Z') + i * 1800000).toISOString());
    const day = await returning.call('search', { ...search, date: '2026-12-15', audience: 'voice' });
    assert.deepEqual(day.options.slice(0, 3).map((s: { time: string }) => s.time), ['09:00', '09:30', '10:00']);
    assert.ok(day.options.some((s: { time: string }) => s.time === '11:00'));
    const prepare = (time: string) => returning.call('prepare_reschedule', { reference, date: '2026-12-15', time });
    const ask = (input: Record<string, unknown>) => returning.call('prepare_reschedule', { audience: 'voice', input });
    const unavailable = await ask({ original: { weekday: 'monday' }, date: '2026-12-15', weekday: 'tuesday', time: '18:00' });
    assert.equal(unavailable.status, 'replacement_unavailable');
    assert.equal(unavailable.appointment.reference, reference);
    assert.equal((await returning.call('find_my_appointments', { purpose: 'reschedule' })).appointment.reference, reference);
    const morning = await ask({ date: '2026-12-15', time: '10:30' });
    assert.equal(morning.status, 'confirmation_required');
    assert.match(morning.readBack, /Tue, Dec 15, 10:30 AM/);
    const inconsistent = await ask({ date: '2026-12-16', weekday: 'tuesday', time: '13:30' });
    assert.equal(inconsistent.status, 'clarification_required');
    assert.equal((await returning.call('confirm_review', { reviewId: morning.reviewId })).status, 'review_required');
    const fallback = await returning.call('search', { audience: 'voice', input: { ...search, date: '2026-12-15', preferredTime: '14:30' } });
    assert.equal(fallback.status, 'confirmation_required');
    assert.match(fallback.readBack, /Mon, Dec 14.*Tue, Dec 15, 2:30 PM/);
    assert.equal(moves, initialMoves);
    assert.equal((await prepare('18:00')).status, 'replacement_unavailable');
    const review = await prepare('11:00');
    assert.equal(review.status, 'confirmation_required');
    assert.equal(review.selectedSlot.startsAt, newTime);
    assert.match(review.readBack, /Mon, Dec 14, 11:00 AM EST.*Tue, Dec 15, 11:00 AM EST/);
    const answer = (reviewId: string, decision: string) => returning.call('booking_decision', {
      reviewId, decision, reply: 'I confirm the reschedule of the existing visit to Tuesday at eleven.',
    });
    assert.equal((await answer(reference, 'change')).status, 'review_required');
    assert.equal(moves, initialMoves);
    assert.equal((await answer(review.reviewId, 'decline')).status, 'not_confirmed');
    assert.equal((await answer(review.reviewId, 'confirm')).status, 'review_required');
    const pending = await returning.call('select_slot', { slotId: 'cal:' + newTime });
    assert.notEqual(pending.reviewId, review.reviewId);
    assert.equal(pending.originalReference, reference);
    assert.equal((await returning.call('receipt')).bookingReview.kind, 'reschedule');
    if (round !== 2) await returning.call('booking_reply', {
      reviewId: pending.reviewId, readBack: pending.readBack, turnId: 4, answerAt: Date.now(), submit: true,
      reply: 'I confirm the reschedule of the existing visit to Tuesday at eleven.',
    });
    const approved = round === 2 ? await returning.call('confirm_review', { reviewId: pending.reviewId })
      : await answer(pending.reviewId, 'confirm');
    assert.equal(approved.status, 'rescheduled');
    assert.equal((await answer(pending.reviewId, 'confirm')).status, 'rescheduled');
    assert.equal((await returning.call('receipt')).appointment.startsAt, newTime);
    const cancellation = await returning.call('cancel', { input: { reference, confirmed: true } });
    assert.equal(cancellation.status, 'confirmation_required');
    assert.equal((await returning.call('confirm_review', { reviewId: cancellation.reviewId })).status, 'cancelled');
    const final = await returning.call('receipt');
    assert.equal(final.appointment.reference, reference);
    assert.equal(final.appointment.status, 'cancelled');
    assert.deepEqual(final.appointments.map((row: { startsAt: string }) => row.startsAt), [thursday.start]);
    assert.equal(calendar.get('thu')?.status, 'accepted');
    assert.deepEqual([creates-initialCreates, moves-initialMoves, cancels-initialCancels], [1,1,1]);
    console.log('Signed clinic lifecycle ' + round + '/3: one create, one move, one cancellation, other visit intact.');
  }
}
const voice = { audience: 'voice' };
const morning = { ...voice, department: 'adult', visitType: 'general_consultation', date: '2026-12-16', period: 'morning' };
const original = { date: morning.date, time: '09:00' };

async function checkVoiceChoice() {
  const { call } = await session();
  const day = await call('search', morning);
  assert.equal(day.options.length, 6);
  const slotId = day.options[0].id;
  assert.equal((await call('select_slot', { ...voice, slotId })).status, 'clarification_required');
  assert.equal((await call('book', { ...morning, patientName, slotId, confirmed: false })).status, 'clarification_required');
  assert.equal((await call('receipt')).bookingReview, null);
  const clicked = await call('select_slot', { slotId: day.options[3].id });
  assert.equal((await call('selected_slot', voice)).reviewId, clicked.reviewId);
  const exact = await call('search', { ...morning, preferredTime: '09:30' });
  const chosen = await call('select_slot', { ...voice, slotId: exact.options[0].id });
  assert.match(chosen.readBack, /9:30 AM/);
}

async function checkVoiceReview() {
  const before = creates;
  const { call } = await session();
  const offer = await call('search', { ...morning, preferredTime: original.time });
  const slotId = offer.options[0].id;
  const selected = await call('select_slot', { ...voice, slotId });
  const reply = "No. I mean, that's okay.";
  const decision = (reviewId: string, reply: string) =>
    call('booking_decision', { ...voice, reviewId, decision: 'confirm', reply });
  const transcript = (reviewId: string, turnId: number, reply: string, readBack = selected.readBack) =>
    call('booking_reply', { submit: true, reviewId, turnId, reply, readBack, answerAt: Date.now() });

  await transcript(selected.reviewId, 9, reply, selected.readBack.replace(patientName, 'you'));
  const rejected = await decision(selected.reviewId, "That's okay.");
  assert.equal(rejected.status, 'review_required');
  assert.match(rejected.message, /not booked/i);
  assert.equal((await call('booking_status', { ...voice, slotId })).status, 'review_required');
  const current = (await call('receipt')).bookingReview.id;
  assert.notEqual(current, selected.reviewId);
  assert.equal((await transcript(selected.reviewId, 10, "That's okay.")).status, 'review_required');
  assert.equal((await call('confirm_review', { reviewId: selected.reviewId })).status, 'review_required');
  assert.equal((await call('receipt')).bookingReview.awaitingDecision, false);
  await transcript(current, 11, reply);
  assert.equal((await decision(current, "That's okay.")).status, 'review_required');
  await transcript(current, 13, reply);
  assert.equal((await decision(current, reply)).status, 'not_confirmed');
  assert.equal(creates, before);

  const consent = 'Yes, please book that visit.';
  const pending = decision(current, consent);
  await new Promise(resolve => setTimeout(resolve, 40));
  await transcript(current, 15, consent);
  const confirmed = await pending;
  assert.equal(confirmed.status, 'booked');
  assert.equal(confirmed.appointment.id, slotId);
  assert.equal((await decision(current, consent)).status, 'booked');
  assert.equal((await call('booking_status', { ...voice, slotId: 'other' })).status, 'not_found');
  assert.equal(creates, before + 1);
  const move = await call('prepare_reschedule', { ...voice, input: { original } });
  assert.equal(move.appointment.id, slotId);
}

async function checkDelayedVoiceDecision() {
  const before = creates;
  const { call } = await session();
  const day = await call('search', morning);
  const first = await call('select_slot', { slotId: day.options[0].id });
  const pending = call('booking_decision', { ...voice, reviewId: first.reviewId, decision: 'confirm', reply: 'Yes.' });
  const next = await call('select_slot', { slotId: day.options[1].id });
  assert.equal((await pending).status, 'review_required');
  assert.equal((await call('receipt')).bookingReview.id, next.reviewId);
  assert.equal(creates, before);
}

async function checkEmptyReschedule() {
  calendar.clear();
  const { call, id } = await session();
  const request = { ...voice, input: { original } };
  const day = await call('search', { ...morning, preferredTime: original.time });
  const tentative = await call('select_slot', { ...voice, slotId: day.options[0].id });
  assert.equal((await call('prepare_reschedule', request)).status, 'clarification_required');
  assert.equal((await call('confirm_review', { reviewId: tentative.reviewId })).status, 'review_required');
  assert.equal((await call('search', morning)).status, 'available');
  assert.equal((await call('prepare_reschedule', request)).status, 'clarification_required');
  assert.equal((await call('find_my_appointments', { purpose: 'reschedule' })).status, 'verification_required');
  assert.equal((await call('reset_intake')).status, 'continue_existing_appointment');
  await withClinicState(id, state => { state.call.identity = { grant: { email, expiresAt: Date.now() + 60000 } }; });
  const lookup = await call('find_my_appointments', { ...voice, input: { purpose: 'reschedule', original } });
  assert.equal(lookup.status, 'not_found');
  assert.equal((await call('search', { ...voice, ...search })).status, 'available');
  assert.equal((await call('search', { ...morning, period: 'any' })).status, 'available');
  assert.equal((await call('search', morning)).status, 'available');
  assert.equal((await call('prepare_reschedule', request)).status, 'clarification_required');
  assert.equal((await call('find_my_appointments', { purpose: 'reschedule' })).status, 'not_found');
  assert.equal((await call('reset_intake')).status, 'ready');
  const retry = await call('search', morning);
  const chosen = await call('select_slot', { slotId: retry.options[2].id });
  assert.equal((await call('confirm_review', { reviewId: chosen.reviewId })).status, 'booked');
  assert.equal(calendar.size, 1);
}


async function checkTentativeCorrections() {
  const { id, call } = await session();
  await bindClinicChannel(id, 'fixture');
  const now = new Date('2026-12-16T06:00:00Z');
  const say = (turn: number, text: string) => call('voice_preferences', { ...clinicVoicePreferences(turn, text, now) });
  const before = [creates, moves, cancels];
  const initial = { ...morning, date: '2026-12-18', preferredTime: '10:30' };
  slots = ['2026-12-18T15:30:00.000Z', '2026-12-18T16:30:00.000Z'];
  await say(1, 'Initial visit with adult care Friday at ten thirty AM. Add a note: Routine checkup.');
  const old = await call('search', initial);
  assert.match(old.readBack, /10:30 AM.*Routine checkup/);
  const correction = 'Actually, make it eleven thirty that morning instead.';
  assert.equal((await call('discard_changes', voice)).status, 'clarification_required');
  assert.equal((await say(2, correction)).reviewChanged, true);
  assert.equal((await call('discard_changes', voice)).status, 'clarification_required');
  assert.equal((await call('reset_intake', voice)).status, 'clarification_required');
  // The model used the previous proposal ID as a saved appointment reference.
  const revise = (time: string, reference?: string) => call('edit_visit', { ...voice, input: { time, reference } });
  const revised = await revise('11:30', old.reviewId);
  const pending = await call('pending_review', voice);
  assert.match(pending.readBack, /Friday, December 18 at 11:30 AM.*Routine checkup/);
  assert.equal(revised.reviewId, pending.reviewId);
  assert.notEqual(pending.reviewId, old.reviewId);
  assert.equal((await call('confirm_review', { reviewId: old.reviewId })).status, 'review_required');
  assert.equal((await call('receipt')).selectedSlot.time, '11:30');

  await say(3, 'Make it half past nine instead.');
  assert.equal((await call('receipt')).bookingReview, null);
  assert.equal((await call('confirm_review', { reviewId: revised.reviewId })).status, 'review_required');
  assert.equal((await revise('09:30', 'unrelated')).status, 'selection_changed');
  assert.equal((await revise('09:30', revised.reviewId)).status, 'replacement_unavailable');
  assert.equal((await call('pending_review', voice)).status, 'review_required');
  assert.equal((await call('receipt')).selectedSlot, null);
  assert.equal((await call('selected_slot', voice)).reviewId, undefined);
  assert.equal((await call('select_slot', { slotId: old.selectedSlot.id })).reviewId, undefined);
  assert.equal((await call('receipt')).search.preferredTime, '09:30');
  await say(4, 'Yes.');
  assert.equal((await call('booking_decision', { ...voice, reviewId: revised.reviewId, reply: 'Yes.', decision: 'confirm' })).status, 'review_required');
  slots.push('2026-12-18T14:30:00.000Z');
  const retry = await call('edit_visit', { ...voice, input: {} });
  assert.match(retry.readBack, /9:30 AM.*Routine checkup/);
  assert.deepEqual([creates, moves, cancels], before);
  await say(5, 'Yes.');
  await call('booking_reply', { submit: true, reviewId: retry.reviewId, readBack: retry.readBack, turnId: 5, reply: 'Yes.', answerAt: Date.now() });
  const result = await call('booking_decision', { ...voice, reviewId: retry.reviewId, reply: 'Yes.', decision: 'confirm' });
  assert.equal(result.status, 'booked');
  assert.equal(result.appointment.time, '09:30');
  assert.equal(creates, before[0] + 1);
}

async function checkCorrectionSearch() {
  const { id, call } = await session();
  await bindClinicChannel(id, 'fixture');
  const now = new Date('2026-12-16T06:00:00Z');
  const say = (turn: number, text: string) => call('voice_preferences', { ...clinicVoicePreferences(turn, text, now) });
  const before = [creates, moves, cancels];
  slots = ['2026-12-17T15:30:00.000Z', '2026-12-17T16:30:00.000Z', '2026-12-18T16:30:00.000Z'];
  await say(1, 'Initial visit tomorrow at ten thirty in the morning.');
  const old = await call('search', { ...morning, date: '2026-12-17' });
  assert.ok(old.reviewId);
  await say(2, 'Actually, make it eleven thirty that morning instead.');
  assert.equal((await say(1, 'Tomorrow at ten thirty.')).reviewChanged, false);
  const again = () => call('search', { ...morning, date: '', preferredTime: '11:30' });
  const fetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(null, { status: 503 });
    assert.equal((await again()).status, 'provider_unavailable');
  } finally {
    globalThis.fetch = fetch;
  }
  const failed = await call('receipt');
  assert.equal(failed.bookingReview, null);
  assert.equal(failed.search.date, '2026-12-17');
  assert.equal(failed.search.preferredTime, '11:30');
  assert.equal((await call('confirm_review', { reviewId: old.reviewId })).status, 'review_required');
  const next = await again();
  assert.match(next.readBack, /Thursday, December 17 at 11:30 AM/);
  await say(3, 'Change it to a follow-up visit. Add the note: Routine checkup.');
  assert.equal((await call('receipt')).bookingReview, null);
  const updated = await call('edit_visit', { ...voice, input: { visitType: 'follow_up' } });
  assert.match(updated.readBack, /follow-up.*11:30 AM.*Routine checkup/);
  await say(4, 'No, please do not book anything.');
  assert.equal((await call('discard_changes', voice)).status, 'discarded');
  assert.equal((await call('receipt')).search, null);
  assert.equal((await call('confirm_review', { reviewId: updated.reviewId })).status, 'review_required');
  assert.deepEqual([creates, moves, cancels], before);
}

async function checkCorrectionRace() {
  const { id, call } = await session();
  await bindClinicChannel(id, 'fixture');
  const say = (turn: number, text: string) =>
    call('voice_preferences', { ...clinicVoicePreferences(turn, text, new Date('2026-12-16T06:00:00Z')) });
  const before = [creates, moves, cancels];
  slots = ['2026-12-17T15:30:00.000Z', '2026-12-17T16:30:00.000Z', '2026-12-17T14:30:00.000Z'];
  await say(1, 'Initial visit tomorrow at ten thirty.');
  const old = await call('search', { ...morning, date: '2026-12-17' });
  const reply = 'Actually, make it half past eleven.';
  await call('booking_decision', { ...voice, reviewId: old.reviewId, decision: 'change', reply });
  assert.equal((await call('receipt')).bookingReview, null, 'A correction arriving before the browser must block the old review');
  assert.equal((await call('search', { ...morning, date: '2026-12-17', preferredTime: '10:30' })).status, 'clarification_required');
  assert.equal((await call('confirm_review', { reviewId: old.reviewId })).status, 'review_required');
  await say(2, reply);
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const fetch = globalThis.fetch;
  try {
    globalThis.fetch = async (...args) => {
      started.resolve();
      await resume.promise;
      return fetch(...args);
    };
    const slow = call('edit_visit', { ...voice, input: { time: '11:30', reference: old.reviewId } });
    await Promise.race([started.promise, slow.then(() => assert.fail('Expected a fresh calendar lookup'))]);
    await say(3, 'Sorry, make it nine thirty AM.');
    resume.resolve();
    assert.equal((await slow).status, 'selection_changed');
  } finally {
    resume.resolve();
    globalThis.fetch = fetch;
  }
  const receipt = await call('receipt');
  assert.equal(receipt.bookingReview, null);
  assert.equal(receipt.search.preferredTime, '09:30');
  assert.equal((await call('discard_changes')).status, 'discarded');
  assert.equal((await call('pending_review', voice)).status, 'review_required');
  assert.deepEqual([creates, moves, cancels], before);
}

async function checkSpokenRequests() {
  calendar.clear();
  const { id, call } = await session();
  await bindClinicChannel(id, 'fixture');
  const now = new Date('2026-12-16T06:00:00Z');
  const facts = (text: string) => clinicVoicePreferences(1, text, now);
  let turn = 0;
  const say = (text: string) => call('voice_preferences', { ...facts(text), turnId: ++turn });
  const approve = async (reviewId: string, readBack: string) => {
    const reply = 'Yes, please.';
    await say(reply);
    await call('booking_reply', { reviewId, readBack, reply, submit: true, turnId: turn, answerAt: Date.now() });
    return call('booking_decision', { ...voice, reviewId, reply, decision: 'confirm' });
  };
  const checkReadBack = async (spoken: string, expected: boolean) => {
    const review = await withClinicState(id, state => state.call.cal!.offer!.review!);
    assert.equal(matchesClinicReview(spoken, review.readBack, review.facts), expected, spoken);
  };
  assert.equal(facts('Friday. December eighteenth, at eleven in the morning.').date, '2026-12-18');
  assert.equal(facts('Friday December 17th at noon').ambiguous, true);
  assert.equal(facts('Next Thursday at three').ambiguous, true);
  assert.equal(facts('Not nine, make it half past ten').time, '10:30');
  assert.equal(facts('Ten thirty or eleven AM').time, undefined);
  assert.equal(facts('I have a two year old').time, undefined);
  assert.equal(facts('That one sounds fine').time, undefined);
  assert.equal(facts('December 11th').time, undefined);
  assert.equal(facts('After ten and before noon').after, '10:00');
  assert.equal(facts('After ten and before noon').before, '12:00');
  assert.equal(facts('January fifth at one thirty').date, '2027-01-05');
  assert.equal(clinicVoicePreferences(1, 'tomorrow', new Date('2026-03-08T04:55Z')).date, '2026-03-08');

  const day = { ...morning, date: '2026-12-17', period: 'any' };
  slots = ['17', '18'].flatMap(d => Array.from({ length: 16 }, (_, i) =>
    new Date(Date.parse('2026-12-' + d + 'T14:00Z') + i * 1800000).toISOString()));
  await say('An initial visit tomorrow after ten and before noon.');
  const range = await call('search', day);
  assert.deepEqual(range.options.map((item: { time: string }) => item.time), ['10:30', '11:00', '11:30']);
  await say('That works for me.');
  assert.equal((await call('select_slot', { ...voice, slotId: range.options[0].id })).status, 'clarification_required');
  await say('Tomorrow at eleven thirty in the morning.');
  const first = await call('search', day);
  assert.equal(first.selectedSlot.time, '11:30');
  assert.equal((await call('receipt')).options.length, 1);
  await say('No. Please do not book anything.');
  assert.equal((await call('receipt')).bookingReview, null);
  assert.equal((await call('confirm_review', { reviewId: first.reviewId })).status, 'review_required');

  await say('An initial visit with adult care tomorrow morning. Please add the note. Routine checkup.');
  const list = await call('search', day);
  await say('Ten thirty AM. Please.');
  const wrong = list.options[2].id;
  const proposal = await call('book', { ...day, patientName, slotId: wrong, confirmed: false, reasonForVisit: 'Routine checkup.' });
  assert.match(proposal.readBack, /10:30 AM.*Routine checkup/);
  const exact = await call('search', { ...day, preferredTime: '10:30' });
  assert.match(exact.readBack, /Routine checkup/);
  await checkReadBack(exact.readBack.replace(patientName, 'you'), false);
  await checkReadBack(exact.readBack.replace('Routine checkup', 'Annual visit'), false);
  const booking = await approve(exact.reviewId, exact.readBack);
  assert.equal(booking.status, 'booked');
  const { reference } = booking.appointment;
  const original = { date: day.date, time: '10:30' };
  const prepare = (weekday: string, time: string) => call('prepare_reschedule', { ...voice, input: { original, weekday, time } });
  const requestCancellation = () => call('cancel', { ...voice, input: { reference } });
  await say('Change this visit to a follow-up, please.');
  await say('No, please keep my appointment as it is.');
  assert.equal((await call('discard_changes', voice)).status, 'discarded');
  await say('Please move my appointment to Friday at eleven AM.');
  const wrongType = await call('prepare_reschedule', { ...voice, input: { original, date: '2026-12-18', time: '11:00', visitType: 'follow_up' } });
  assert.equal(wrongType.status, 'clarification_required');
  await say('Keep my appointment at the same time. Changed it to a follow-up visit. And removed the note.');
  const writesBeforeEdit = [creates, moves, cancels];
  assert.equal((await requestCancellation()).status, 'clarification_required');
  assert.equal((await call('reset_intake', voice)).status, 'clarification_required');
  assert.equal((await call('receipt')).bookingReview, null);
  assert.equal((await call('receipt')).appointment.reference, reference);
  const edit = await prepare('thursday', '10:30');
  assert.match(edit.readBack, /same time.*follow-up.*removed/);
  assert.equal((await requestCancellation()).status, 'clarification_required');
  assert.equal((await call('discard_changes', voice)).status, 'clarification_required');
  const falseDecline = await call('booking_decision', { ...voice, reviewId: edit.reviewId, decision: 'decline', reply: 'No.' });
  assert.equal(falseDecline.status, 'clarification_required');
  assert.equal((await call('pending_review', voice)).reviewId, edit.reviewId);
  assert.deepEqual([creates, moves, cancels], writesBeforeEdit);
  const natural = edit.readBack.replace('Thu, Dec 17,', 'Thursday December seventeenth at');
  await checkReadBack(natural.replace('The visit note will be removed.', ''), false);
  await checkReadBack(natural.replace('follow-up', 'initial'), false);
  await checkReadBack(natural.replace('and cancel the original once it is confirmed', ''), false);
  const updated = await approve(edit.reviewId, natural);
  assert.equal(updated.status, 'updated');
  assert.equal(updated.appointment.reasonForVisit, undefined);
  assert.equal(updated.appointment.visitType, 'follow_up');
  // The agent missed the confirmation response and tried the same edit again.
  const writesAfterEdit = [creates, moves, cancels];
  const retryEdit = () => call('edit_visit', { ...voice, input: { visitType: 'follow_up', reasonForVisit: '' } });
  const recovered = await retryEdit();
  assert.equal(recovered.status, 'updated');
  assert.deepEqual(recovered.appointment, updated.appointment);
  assert.equal((await call('edit_visit', { ...voice, input: {} })).status, 'unchanged');
  assert.equal((await call('edit_visit', { ...voice, input: { department: 'pediatrics' } })).status, 'clarification_required');
  assert.equal((await call('edit_visit', { ...voice, input: { reference: 'other', visitType: 'follow_up' } })).status, 'selection_changed');
  await say('Please change my visit to a follow-up and remove the note.');
  const alreadyMatches = await retryEdit();
  assert.equal(alreadyMatches.status, 'unchanged');
  assert.equal(alreadyMatches.appointment.reference, reference);
  assert.deepEqual([creates, moves, cancels], writesAfterEdit);
  await say('Move my Thursday appointment to Friday, December eighteenth at eleven in the morning.');
  assert.equal((await prepare('monday', '11:00')).status, 'clarification_required');
  const move = await prepare('friday', '11:00');
  const oldStart = 'Thursday December 17th at 10:30 AM EST';
  const nextStart = 'Friday December 18th at 11 AM EST';
  const ask = (from: string, to: string) => 'Would you like me to reschedule the visit for ' + patientName + ' from ' + from + ' to ' + to + '?';
  await checkReadBack(ask(nextStart, oldStart), false);
  await checkReadBack(ask(oldStart, nextStart.replace('11 AM', '11 PM')), false);
  await checkReadBack(ask(oldStart, nextStart).replace(patientName, 'Someone Else'), false);
  const moved = await approve(move.reviewId, ask(oldStart, nextStart));
  assert.equal(moved.status, 'rescheduled');
  assert.equal(moved.appointment.date, '2026-12-18');
  assert.equal((await call('current_appointment', voice)).appointment.time, '11:00');
  for (const text of [
    "Don't cancel my visit.", 'Please cancel my appointment if I can book a new one.',
    'Please cancel my Thursday appointment.', 'Can you explain how to cancel my appointment?',
    'Please cancel the changes to my appointment.', 'Please cancel my appointment reminder.',
  ]) {
    await say(text);
    assert.equal((await requestCancellation()).status, 'clarification_required', text);
    assert.equal((await call('receipt')).bookingReview, null);
  }
  await say('Discard the move. Please cancel my original appointment on Friday at eleven AM.');
  const cancellation = await requestCancellation();
  assert.equal(cancellation.status, 'confirmation_required');
  assert.equal((await requestCancellation()).reviewId, cancellation.reviewId);
  const cancel = 'Shall I cancel the appointment for ' + patientName + ' on ' + nextStart + '?';
  await checkReadBack(cancel.replace('cancel', 'book'), false);
  await checkReadBack(cancel.replace('EST', 'EDT'), false);
  await checkReadBack(cancel.replace('Friday', 'Monday'), false);
  assert.equal((await approve(cancellation.reviewId, cancel)).status, 'cancelled');
  assert.equal([...calendar.values()].filter(item => item.status === 'accepted').length, 0);
  await say('I would like to book another appointment.');
  assert.equal((await call('reset_intake', voice)).status, 'ready');
  assert.equal((await call('reset_intake', voice)).status, 'clarification_required');
}

async function main() {
  try {
    await checkMoves();
    await checkScreenSelection();
    await checkDeclines();
    await checkConfirmations();
    loseMoveResponse = false;
    await checkPatientLifecycle();
    calendar.clear();
    slots = Array.from({ length: 6 }, (_, index) =>
      new Date(Date.parse('2026-12-16T14:00:00Z') + index * 1800000).toISOString());
    await checkVoiceChoice();
    await checkVoiceReview();
    await checkDelayedVoiceDecision();
    await checkEmptyReschedule();
    await checkTentativeCorrections();
    await checkCorrectionSearch();
    await checkCorrectionRace();
    await checkSpokenRequests();
    console.log('Voice time selection, complete consent, tentative changes and empty verified lookup passed.');
  } finally {
    globalThis.fetch = originalFetch;
    mock.timers.reset();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
