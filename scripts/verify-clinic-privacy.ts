import assert from 'node:assert/strict';
import { calClinicAction, getCalReceipt } from '../lib/clinic-cal';
import { setClinicIdentityContact } from '../lib/clinic-identity';
import { withClinicState } from '../lib/clinic-store';

const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };
const start = new Date(Date.now() + 2 * 86400000).toISOString();
const end = new Date(Date.parse(start) + 30 * 60000).toISOString();
const contact = { patientName: 'Privacy Demo', email: 'privacy@example.test' };
const providerBooking = { uid: 'private-booking', eventTypeId: 42, start, end, status: 'accepted', attendees: [{ name: contact.patientName, email: contact.email }] };
let mode: 'normal' | 'bad-json' | 'bad-slots' | 'deferred-book' | 'deferred-lookup' = 'normal';
let gate: Promise<void> | undefined;
let requests: { path: string; method: string }[] = [];
const search = { action: 'search', department: 'adult', visitType: 'general_consultation' };
const book = { action: 'book', department: 'adult', visitType: 'general_consultation', patientName: contact.patientName, slotId: 'cal:' + start, confirmed: true };

function reset() {
  (globalThis as typeof globalThis & { clinicLocalStore?: Map<string, unknown> }).clinicLocalStore?.clear();
  process.env.CLINIC_BOOKING_PROVIDER = 'cal';
  process.env.CAL_API_KEY = 'synthetic-privacy-key';
  process.env.CAL_EVENT_TYPE_ID = '42';
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'synthetic-privacy-signing-key';
  delete process.env.VERCEL_ENV;
  delete process.env.REDIS_URL;
  requests = []; mode = 'normal'; gate = undefined;
}

globalThis.fetch = async (url, init) => {
  const path = new URL(String(url)).pathname;
  const method = init?.method ?? 'GET';
  requests.push({ path, method });
  if (path === '/v2/slots') return Response.json({ status: 'success', data: mode === 'bad-slots' ? null : { day: [{ start, end }] } });
  if (path === '/v2/bookings' && method === 'POST') {
    if (mode === 'bad-json') return new Response('{', { status: 200 });
    if (mode === 'deferred-book') await gate;
    return Response.json({ status: 'success', data: providerBooking });
  }
  if (path === '/v2/bookings') {
    if (mode === 'deferred-lookup') await gate;
    return Response.json({ status: 'success', data: [providerBooking], pagination: { hasMore: false } });
  }
  return Response.json({ status: 'success', data: providerBooking });
};

async function grant(session: string) {
  await setClinicIdentityContact(session, contact);
  await withClinicState(session, state => { state.call.identity = { grant: { email: contact.email, expiresAt: Date.now() + 60_000 } }; });
}

async function main() {
  try {
    reset();
    await grant('expired');
    assert.equal((await calClinicAction('expired', { action: 'find_my_appointments' })).status, 'found');
    await withClinicState('expired', state => { state.call.identity!.grant!.expiresAt = Date.now() - 1; });
    const expired = await calClinicAction('expired', book);
    assert.equal(expired.status, 'verification_required');
    assert.equal(expired.appointment, undefined, 'A new booking request cannot expose a returning appointment after verification expires');

    reset();
    await setClinicIdentityContact('unknown', contact);
    await calClinicAction('unknown', search);
    mode = 'bad-json';
    assert.equal((await calClinicAction('unknown', book)).status, 'outcome_unknown');
    const beforeRetry = requests.length;
    assert.equal((await calClinicAction('unknown', book)).status, 'outcome_unknown');
    assert.equal(requests.length, beforeRetry, 'Malformed success JSON must not permit a repeated external POST');

    reset();
    mode = 'bad-slots';
    assert.equal((await calClinicAction('malformed', search)).status, 'provider_unavailable', 'Malformed provider data is not an empty schedule');

    reset();
    await setClinicIdentityContact('changed-during-book', contact);
    await calClinicAction('changed-during-book', search);
    mode = 'deferred-book';
    let release!: () => void;
    gate = new Promise<void>(resolve => { release = resolve; });
    const pending = calClinicAction('changed-during-book', book);
    await new Promise(resolve => setImmediate(resolve));
    await setClinicIdentityContact('changed-during-book', { patientName: 'Other Caller', email: 'other@example.test' });
    release();
    const changed = await pending;
    assert.equal(changed.appointment, undefined);
    assert.equal(changed.status, 'outcome_unknown');
    assert.equal((await getCalReceipt('changed-during-book')).appointment, null);

    reset();
    await grant('changed-during-lookup');
    mode = 'deferred-lookup';
    gate = new Promise<void>(resolve => { release = resolve; });
    const lookup = calClinicAction('changed-during-lookup', { action: 'find_my_appointments' });
    await new Promise(resolve => setImmediate(resolve));
    await setClinicIdentityContact('changed-during-lookup', { patientName: 'Other Caller', email: 'other@example.test' });
    release();
    const changedLookup = await lookup;
    assert.equal(changedLookup.status, 'verification_required');
    assert.equal(changedLookup.appointment, undefined);
    assert.equal(changedLookup.appointments, undefined, 'An old lookup must not return another identity’s results');
    assert.equal((await getCalReceipt('changed-during-lookup')).appointment, null);
    console.log('Clinic privacy regressions: expired grants, ambiguous JSON, malformed slots and in-flight identity changes passed.');
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
  }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
