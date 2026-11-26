import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/clinic/route';
import { bookClinicSlot, createClinicSession, findClinicSlots } from '../lib/clinic-booking';
import { googleCalendarUrl, type SlotSearch } from '../lib/clinic-schedule';

const search: SlotSearch = { visitType: 'follow_up', date: '2026-03-09', period: 'afternoon', preferredTime: '13:00', avoidTimes: ['15:00'] };
const now = new Date('2026-03-06T15:00:00Z');
const options = findClinicSlots('first', search, now);
assert.equal(options.matches, false);
assert.deepEqual(options.options.map(slot => slot.time), ['14:00']);
assert.equal(options.options[0].startsAt, '2026-03-09T18:00:00.000Z');
const slot = options.options[0];
findClinicSlots('second', search, now);
assert.equal(bookClinicSlot('first', 'general_consultation', slot.id, now).status, 'search_again');
const booked = bookClinicSlot('first', 'follow_up', slot.id, now);
assert.equal(booked.status, 'booked');
assert.deepEqual(bookClinicSlot('first', 'follow_up', slot.id, now), booked);
assert.equal(bookClinicSlot('second', 'follow_up', slot.id, now).status, 'slot_taken');
if (!('appointment' in booked)) throw new Error('Missing receipt');
const event = new URL(googleCalendarUrl(booked.appointment));
assert.equal(event.hostname, 'calendar.google.com');
assert.equal(event.searchParams.get('dates'), '20260309T180000Z/20260309T183000Z');
assert.equal(event.searchParams.get('ctz'), 'America/New_York');
assert.match(event.searchParams.get('location') ?? '', /Boston/);

async function request(body: Record<string, unknown>, token?: string) {
  return POST(new NextRequest('http://localhost/api/clinic', {
    method: 'POST',
    headers: token ? { Authorization: 'Bearer ' + token } : {},
    body: JSON.stringify(body),
  }));
}

async function verifyApi() {
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'test-only-clinic-certificate';
  const clinicSession = createClinicSession();
  assert.equal((await request({ action: 'receipt' }, clinicSession + 'x')).status, 401);
  assert.equal((await request({ action: 'search' }, clinicSession)).status, 400);
  const liveSearch = { ...search, action: 'search', date: '', preferredTime: '', period: 'any' };
  const { options } = await (await request(liveSearch, clinicSession)).json();
  const booking = { action: 'book', visitType: search.visitType, slotId: options[0].id };
  assert.equal((await request(booking, clinicSession)).status, 400);
  const { appointment } = await (await request({ ...booking, confirmed: true }, clinicSession)).json();
  assert.match(appointment.reference, /^APPT-/);
  assert.deepEqual((await (await request({ action: 'receipt' }, clinicSession)).json()).appointment, appointment);
  const other = createClinicSession();
  assert.equal((await (await request({ action: 'receipt' }, other)).json()).appointment, null);
  const verify = { action: 'front_desk', demoRecord: 'DEMO-1042', lastName: 'wrong' };
  assert.equal((await (await request(verify, clinicSession)).json()).status, 'not_verified');
  assert.equal((await (await request({ ...verify, lastName: 'Morgan' }, clinicSession)).json()).status, 'verified');
}

verifyApi().then(() => console.log('Clinic scheduling, conflict recovery, receipt isolation and calendar link checks passed.'))
  .catch((error) => { console.error(error); process.exitCode = 1; });
