import { nextClinicTestDay } from './clinic-test-fixtures';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { getScenarioTools } from '../lib/agent-tools';
import { POST } from '../app/api/clinic/route';
import { GET as config } from '../app/api/clinic/config/route';
import { createClinicSession, getClinicSession } from '../lib/clinic-session';
import { withClinicState } from '../lib/clinic-store';

process.env.NEXT_AGORA_APP_CERTIFICATE = 'synthetic-tool-contract';
process.env.CAL_API_KEY = 'synthetic-calendar-key';
process.env.CAL_EVENT_TYPE_ID = '42';
delete process.env.REDIS_URL;
delete process.env.VERCEL_ENV;
delete process.env.AGORA_CUSTOMER_ID;
delete process.env.AGORA_CUSTOMER_SECRET;
const originalFetch = globalThis.fetch;
const day = nextClinicTestDay();
let reads = 0;
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  assert.equal(url.origin, 'https://api.cal.com');
  assert.equal(url.pathname, '/v2/slots');
  assert.equal(init?.method, 'GET');
  assert.equal(url.searchParams.get('eventTypeId'), '42');
  reads++;
  return Response.json({ status: 'success', data: { [day]: ['14:00', '14:30', '15:00'].map(time => {
    const start = `${day}T${time}:00Z`;
    return { start, end: new Date(Date.parse(start) + 30 * 60000).toISOString() };
  }) } });
};
async function call(body: unknown, token: string) {
  return POST(new NextRequest('http://localhost/api/clinic', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(body) }));
}
async function main() {
try {
  const token = createClinicSession();
  const tools = getScenarioTools('https://clinic.example.test', token);
  for (const [name, args] of [
    ['search_earliest_clinic_openings', { department: 'adult', visitType: 'general_consultation' }],
    ['search_dated_clinic_openings', { department: 'adult', visitType: 'general_consultation', date: day, period: 'any' }],
    ['search_clinic_schedule', { input: { department: 'adult', visitType: 'general_consultation', date: day, preferredTime: '09:00' } }],
  ] as const) {
    const tool = tools.find(item => item.function.name === name)!;
    const body = { ...tool.server.body } as Record<string, unknown>;
    assert.equal(body.audience, 'voice');
    for (const [key, value] of Object.entries(body)) {
      if (key === 'action' || key === 'audience') continue;
      assert.equal(value, '{{args.' + key + '}}');
      assert.ok(key in args, 'No unresolved REST argument: ' + key);
      body[key] = (args as Record<string, unknown>)[key];
    }
    const response = await call(body, token);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'available');
  }
  assert.equal(reads, 3);
  assert.ok(!tools.some(item => /lookup_clinic_appointment|verify_demo_front_desk/.test(item.function.name)));
  assert.equal((await call({ action: 'receipt' }, token + 'x')).status, 401);
  assert.equal((await call(null, token)).status, 400);
  assert.equal((await (await call({ action: 'front_desk' }, token)).json()).status, 'invalid_request');
  assert.equal((await (await call({ action: 'front_desk_contact' }, token)).json()).status, 'contact_front_desk');
  const id = getClinicSession(token)!;
  await Promise.all(Array.from({ length: 100 }, () => withClinicState(id, state => { state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1; })));
  assert.equal(await withClinicState(id, state => state.call.availabilityRequest), 103, 'Parallel local updates retain every increment');
  assert.deepEqual(await withClinicState(id, state => Object.keys(state)), ['call'], 'State store is not a second calendar');
  delete process.env.CAL_API_KEY;
  assert.equal((await config()).status, 503, 'Missing Cal configuration is explicit');
  assert.equal((await call({ action: 'search' }, token)).status, 503, 'Never return simulated availability without Cal');
  assert.equal(reads, 3);
  const runtime = globalThis as typeof globalThis & { clinicRedis?: unknown };
  const previousRedis = runtime.clinicRedis;
  const records = new Map<string, string>();
  let conflicts = 0;
  runtime.clinicRedis = {
    get: async (key: string) => records.get(key) ?? null,
    eval: async (_script: string, keyCount: number, key: string, previous: string, next: string, lifetime: number) => {
      assert.equal(keyCount, 1); assert.ok(key.includes(':call:')); assert.equal(lifetime, 3600000);
      if ((records.get(key) ?? '') !== previous) { conflicts++; return 0; }
      records.set(key, next); return 1;
    },
  };
  process.env.REDIS_URL = 'redis://synthetic.invalid:6379';
  try {
    await Promise.all(Array.from({ length: 4 }, () => withClinicState('redis-concurrency', state => {
      state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
    })));
    assert.equal(await withClinicState('redis-concurrency', state => state.call.availabilityRequest), 4);
    assert.ok(conflicts > 0, 'Mock Redis transport exercises lost-CAS retries');
    assert.equal(records.size, 1, 'No separate calendar record is written');
  } finally { delete process.env.REDIS_URL; runtime.clinicRedis = previousRedis; }
  process.env.VERCEL_ENV = 'preview';
  await assert.rejects(withClinicState('hosted', () => true), /REDIS_URL.*Vercel/);
  delete process.env.VERCEL_ENV;
  console.log('Cal-only tool transport, session isolation/concurrency, missing configuration and hosted-state checks passed.');
} finally { globalThis.fetch = originalFetch; }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
