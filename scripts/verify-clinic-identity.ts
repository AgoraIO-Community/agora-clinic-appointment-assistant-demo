import assert from 'node:assert/strict';
import { getClinicVerificationSummary, getVerifiedClinicEmail, handleClinicIdentityAction, setClinicIdentityContact } from '../lib/clinic-identity';
import { withClinicState } from '../lib/clinic-store';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/clinic/identity/route';
import { createClinicSession, getClinicSession } from '../lib/clinic-booking';

const originalFetch = globalThis.fetch;
const originalNow = Date.now;
const originalEnv = { ...process.env };
let clock = Date.now();
Date.now = () => clock;
let calls: { path: string; body: Record<string, unknown> }[] = [];
let sent = true;
let accepted = false;
let unavailable = false;
let verifyWait: Promise<void> | undefined;
const contact = { patientName: 'Demo Caller', email: 'caller@example.test' };

function reset() {
  const runtime = globalThis as typeof globalThis & { clinicLocalStore?: Map<string, unknown> };
  runtime.clinicLocalStore?.clear();
  process.env.CLINIC_BOOKING_PROVIDER = 'cal';
  process.env.CAL_API_KEY = 'synthetic-test-key';
  process.env.CAL_EVENT_TYPE_ID = '123';
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'synthetic-identity-signing-key';
  delete process.env.REDIS_URL;
  delete process.env.VERCEL_ENV;
  calls = []; sent = true; accepted = false; unavailable = false; verifyWait = undefined;
}

globalThis.fetch = async (url, init) => {
  const path = String(url);
  assert.ok(path.startsWith('https://api.cal.com/v2/bookings/verification/email/'));
  assert.equal(new Headers(init?.headers).has('authorization'), false, 'Never expose organizer key to the public verification flow');
  assert.equal(init?.redirect, 'error');
  const body = JSON.parse(String(init?.body));
  calls.push({ path, body });
  if (unavailable) throw new Error('Synthetic transport failure');
  if (path.endsWith('verify-code')) {
    await verifyWait;
    return Response.json({ status: 'success', data: { verified: accepted } });
  }
  return Response.json({ status: 'success', data: { sent } });
};

async function verify() {
try {
  reset();
  process.env.CLINIC_BOOKING_PROVIDER = 'stub';
  await setClinicIdentityContact('stub', contact);
  assert.equal((await handleClinicIdentityAction('stub', 'request')).status, 'unavailable');
  assert.equal(calls.length, 0, 'Stub mode must not contact Cal verification');
  process.env.CLINIC_BOOKING_PROVIDER = 'cal';
  assert.equal((await handleClinicIdentityAction('missing', 'request')).status, 'contact_required');
  assert.equal(await getVerifiedClinicEmail('missing'), null);

  reset();
  await setClinicIdentityContact('caller', contact);
  assert.equal((await handleClinicIdentityAction('caller', 'verify', '123456')).status, 'invalid_code');
  assert.equal(calls.length, 0, 'An unsolicited code cannot establish a grant');
  const request = await handleClinicIdentityAction('caller', 'request');
  assert.equal(request.status, 'verification_sent');
  assert.equal(request.identity.status, 'pending');
  assert.doesNotMatch(JSON.stringify(request), /caller@example|123456|synthetic/);
  assert.equal((await handleClinicIdentityAction('caller', 'request')).status, 'rate_limited');
  assert.equal(calls.length, 1);
  assert.equal((await handleClinicIdentityAction('caller', 'verify', '123456')).status, 'invalid_code');
  assert.equal(await getVerifiedClinicEmail('caller'), null);
  accepted = true;
  assert.equal((await handleClinicIdentityAction('caller', 'verify', '654321')).status, 'verified');
  assert.equal(await getVerifiedClinicEmail('caller'), contact.email);
  const beforeVerifiedRequest = calls.length;
  assert.equal((await handleClinicIdentityAction('caller', 'request')).status, 'verified');
  assert.equal(calls.length, beforeVerifiedRequest, 'Keep the existing call grant without sending a duplicate code');
  assert.equal(await getVerifiedClinicEmail('another-session'), null);
  assert.equal((await handleClinicIdentityAction('caller', 'verify', '654321')).status, 'invalid_code', 'A consumed challenge cannot be submitted again');

  await setClinicIdentityContact('replay', contact);
  assert.equal((await handleClinicIdentityAction('replay', 'request')).status, 'verification_sent');
  const replay = await handleClinicIdentityAction('replay', 'verify', '654321');
  assert.equal(replay.status, 'code_already_used', 'Reject provider-valid code reused in another app session');
  assert.equal(replay.retryAfterSeconds, 900);
  assert.equal(await getVerifiedClinicEmail('replay'), null);

  await withClinicState('caller', state => { state.call.selected = { reference: 'PRIVATE-APPT', shownAt: clock }; });
  await setClinicIdentityContact('caller', { ...contact, email: 'another@example.test' });
  assert.equal(await getVerifiedClinicEmail('caller'), null);
  assert.equal(await withClinicState('caller', state => state.call.selected), undefined);

  reset();
  await setClinicIdentityContact('failed-send', contact);
  sent = false;
  assert.equal((await handleClinicIdentityAction('failed-send', 'request')).status, 'unavailable');
  accepted = true;
  assert.equal((await handleClinicIdentityAction('failed-send', 'verify', '123456')).status, 'invalid_code', 'No grant if Cal did not actually send');
  assert.equal(calls.length, 1);

  reset();
  await setClinicIdentityContact('attempts', contact);
  await handleClinicIdentityAction('attempts', 'request');
  for (let n = 0; n < 5; n++) assert.equal((await handleClinicIdentityAction('attempts', 'verify', '123456')).status, 'invalid_code');
  accepted = true;
  assert.equal((await handleClinicIdentityAction('attempts', 'verify', '654321')).status, 'invalid_code');
  assert.equal(calls.length, 6, 'Five provider attempts per challenge');

  reset();
  for (let n = 0; n < 4; n++) {
    await setClinicIdentityContact('send-' + n, contact);
    assert.equal((await handleClinicIdentityAction('send-' + n, 'request')).status, n < 3 ? 'verification_sent' : 'rate_limited');
  }
  assert.equal(calls.length, 3, 'New sessions cannot bypass address-scoped send limit');

  reset();
  await setClinicIdentityContact('expired', contact);
  await handleClinicIdentityAction('expired', 'request');
  clock += 10 * 60_000 + 1;
  accepted = true;
  assert.equal((await handleClinicIdentityAction('expired', 'verify', '123456')).status, 'invalid_code');
  assert.equal(calls.length, 1, 'Expired challenge is rejected before provider request');
  await handleClinicIdentityAction('expired', 'request');
  assert.equal((await handleClinicIdentityAction('expired', 'verify', '654321')).status, 'verified');
  clock += 15 * 60_000 + 1;
  assert.equal(await getVerifiedClinicEmail('expired'), null);
  assert.equal((await getClinicVerificationSummary('expired')).status, 'unverified');

  reset();
  await setClinicIdentityContact('concurrent', contact);
  await handleClinicIdentityAction('concurrent', 'request');
  accepted = true;
  let release!: () => void;
  verifyWait = new Promise<void>(resolve => { release = resolve; });
  const first = handleClinicIdentityAction('concurrent', 'verify', '123456');
  await new Promise(resolve => setImmediate(resolve));
  const duplicate = await handleClinicIdentityAction('concurrent', 'verify', '123456');
  assert.equal(duplicate.status, 'invalid_code');
  await setClinicIdentityContact('concurrent', { ...contact, email: 'changed@example.test' });
  release();
  assert.equal((await first).status, 'invalid_code', 'An in-flight result cannot authorize a changed identity');
  assert.equal(await getVerifiedClinicEmail('concurrent'), null);
  assert.equal(calls.filter(call => call.path.endsWith('verify-code')).length, 1);

  reset();
  await setClinicIdentityContact('offline', contact);
  unavailable = true;
  assert.equal((await handleClinicIdentityAction('offline', 'request')).status, 'unavailable');
  assert.equal(await getVerifiedClinicEmail('offline'), null);

  reset();
  const token = createClinicSession();
  const session = getClinicSession(token)!;
  await setClinicIdentityContact(session, contact);
  const requestRoute = (body: unknown, authorization = token) => POST(new NextRequest('https://clinic.example.test/api/clinic/identity', {
    method: 'POST', headers: { Authorization: 'Bearer ' + authorization }, body: JSON.stringify(body),
  }));
  assert.equal((await requestRoute({ action: 'request' }, token + 'x')).status, 401);
  assert.equal((await requestRoute([])).status, 400);
  assert.equal((await requestRoute({ action: 'verify', code: 'bad' })).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await requestRoute({ action: 'request', email: 'victim@example.test' })).status, 200);
  assert.equal(calls[0].body.email, contact.email, 'Browser-supplied email cannot redirect the verification');
  accepted = true;
  const verifiedResponse = await requestRoute({ action: 'verify', code: '123456', email: 'victim@example.test' });
  assert.equal((await verifiedResponse.json()).status, 'verified');
  assert.equal(verifiedResponse.headers.get('cache-control'), 'no-store');
  assert.equal(calls[1].body.email, contact.email);
  assert.equal(await getVerifiedClinicEmail(session), contact.email);
  console.log('Clinic identity: session binding, no disclosure, expiry, rate limits, replay protection, concurrency and fail-closed transport passed.');
} finally {
  globalThis.fetch = originalFetch;
  Date.now = originalNow;
  for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
  Object.assign(process.env, originalEnv);
}
}

void verify().catch(error => { console.error(error); process.exitCode = 1; });
