import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/clinic/route';
import { createClinicSession, findClinicSlots, getClinicBookingStatus, getClinicReceipt, submitClinicBooking } from '../lib/clinic-booking';
import { googleCalendarUrl, type SlotSearch } from '../lib/clinic-schedule';

const search: SlotSearch = { department: 'adult', visitType: 'follow_up', date: '2026-03-09', period: 'afternoon', preferredTime: '13:00', avoidTimes: ['15:00'] };
const contact = { patientName: 'Taylor Morgan', phone: '6175550131' };
async function verifyScheduling() {
  const now = new Date('2026-03-06T15:00:00Z');
  const options = findClinicSlots('first', search, now);
  assert.equal(options.matches, false);
  assert.deepEqual(options.options.map(slot => slot.time), ['14:00']);
  assert.equal(options.options[0].startsAt, '2026-03-09T18:00:00.000Z');
  const slot = options.options[0];
  const selected = { department: search.department, visitType: search.visitType, slotId: slot.id };
  findClinicSlots('second', search, now);
  const submitted = submitClinicBooking('first', selected, contact, now);
  assert.equal(submitted.status, 'pending');
  assert.equal(getClinicReceipt('first').checking, true);
  assert.deepEqual(submitClinicBooking('first', selected, contact, now), submitted);
  await setImmediate();
  const booked = getClinicBookingStatus('first', slot.id);
  assert.equal(booked.status, 'booked');
  assert.deepEqual(submitClinicBooking('first', selected, contact, now), booked);
  assert.equal(getClinicBookingStatus('first', 'different-slot').status, 'idle');
  submitClinicBooking('second', selected, contact, now);
  await setImmediate();
  assert.equal(getClinicBookingStatus('second', slot.id).status, 'slot_taken');
  const childSearch = { ...search, department: 'pediatrics' } as const;
  const childSlot = findClinicSlots('child', childSearch, now).options.find(option => option.startsAt === slot.startsAt);
  assert.ok(childSlot, 'Adult and Pediatrics can book the same clock time independently');
  assert.notEqual(childSlot.id, slot.id);
  submitClinicBooking('child', { ...selected, slotId: childSlot.id }, contact, now);
  await setImmediate();
  assert.equal(getClinicBookingStatus('child', childSlot.id).status, 'search_again');
  findClinicSlots('child', childSearch, now);
  submitClinicBooking('child', { ...selected, department: 'pediatrics', slotId: childSlot.id }, contact, now);
  await setImmediate();
  assert.equal(getClinicReceipt('child').appointment?.department, 'pediatrics');
  if (!('appointment' in booked)) throw new Error('Missing receipt');
  const event = new URL(googleCalendarUrl(booked.appointment));
  assert.equal(event.hostname, 'calendar.google.com');
  assert.equal(event.searchParams.get('dates'), '20260309T180000Z/20260309T183000Z');
  assert.equal(event.searchParams.get('ctz'), 'America/New_York');
  assert.match(event.searchParams.get('location') ?? '', /Boston/);
  assert.doesNotMatch(event.toString(), /Taylor|0131/);
}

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
  const flexible = await request({
    action: 'search', input: { department: 'adult', visitType: 'general_consultation', period: 'afternoon' },
  }, clinicSession);
  assert.equal(flexible.status, 200);
  const afternoons = (await flexible.json()).options;
  assert.ok(afternoons.length > 0);
  assert.ok(afternoons.every((slot: { time: string }) => slot.time >= '12:00'));
  assert.equal((await request({ action: 'search', input: 'invalid' }, clinicSession)).status, 400);
  const liveSearch = { ...search, action: 'search', date: '', preferredTime: '', period: 'any' };
  const { options } = await (await request(liveSearch, clinicSession)).json();
  assert.equal((await request({ ...liveSearch, department: undefined }, clinicSession)).status, 400);
  assert.ok(options.every((slot: { department: string }) => slot.department === 'adult'));
  const booking = { action: 'book', department: search.department, visitType: search.visitType, slotId: options[0].id };
  const status = { action: 'booking_status', slotId: booking.slotId };
  assert.equal((await request({ ...booking, ...contact, confirmed: false }, clinicSession)).status, 400);
  assert.equal((await request({ ...booking, phone: contact.phone, confirmed: true }, clinicSession)).status, 400);
  assert.equal((await request({ ...booking, ...contact, phone: '123', confirmed: true }, clinicSession)).status, 400);
  assert.equal((await (await request(status, clinicSession)).json()).status, 'idle');
  const pending = await (await request({ ...booking, ...contact, phone: '+44 7700 900123', confirmed: true }, clinicSession)).json();
  assert.equal(pending.status, 'pending');
  assert.equal((await (await request({ action: 'receipt' }, clinicSession)).json()).checking, true);
  await setImmediate();
  const { appointment } = await (await request(status, clinicSession)).json();
  assert.match(appointment.reference, /^APPT-/);
  assert.equal(appointment.department, 'adult');
  assert.equal(appointment.patientName, contact.patientName);
  assert.equal(appointment.phoneLastFour, '0123');
  assert.doesNotMatch(JSON.stringify(appointment), /447700900123/);
  assert.deepEqual((await (await request({ action: 'receipt' }, clinicSession)).json()).appointment, appointment);
  const other = createClinicSession();
  assert.equal((await (await request({ action: 'receipt' }, other)).json()).appointment, null);
  for (const fields of [{}, { phone: '' }]) {
    const session = createClinicSession();
    const { options: openings } = await (await request(liveSearch, session)).json();
    const selected = { ...booking, slotId: openings[0].id, patientName: contact.patientName, confirmed: true };
    assert.equal((await (await request({ ...selected, ...fields }, session)).json()).status, 'pending');
    await setImmediate();
    const result = await (await request({ action: 'booking_status', slotId: selected.slotId }, session)).json();
    assert.equal(result.status, 'booked');
    assert.equal(result.appointment.phoneLastFour, undefined);
  }
  const verify = { action: 'front_desk', demoRecord: 'DEMO-1042', lastName: 'wrong' };
  assert.equal((await (await request(verify, clinicSession)).json()).status, 'not_verified');
  assert.equal((await (await request({ action: 'receipt' }, clinicSession)).json()).frontDesk, false);
  assert.equal((await (await request({ ...verify, lastName: 'Morgan' }, clinicSession)).json()).status, 'verified');
  assert.equal((await (await request({ action: 'receipt' }, clinicSession)).json()).frontDesk, true);
  assert.equal((await (await request({ action: 'front_desk_contact' }, other)).json()).status, 'contact_front_desk');
}

verifyScheduling().then(verifyApi).then(() => console.log('Clinic scheduling, contact validation, conflict recovery and receipt checks passed.'))
  .catch((error) => { console.error(error); process.exitCode = 1; });
