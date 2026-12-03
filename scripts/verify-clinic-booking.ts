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

async function verifyAppointmentManagement() {
  const session = createClinicSession();
  const returning = createClinicSession();
  const fields = { department: 'adult', visitType: 'general_consultation' };
  const searchBody = { action: 'search', input: { ...fields, period: 'afternoon' } };
  async function call(body: Record<string, unknown>, token = session) {
    const result = await request(body, token);
    assert.equal(result.status, 200);
    return result.json();
  }

  const { options } = await call(searchBody);
  const selection = { ...fields, slotId: options[0].id, patientName: 'Alex Taylor', confirmed: true };
  assert.equal((await call({ action: 'book', ...selection })).status, 'pending');
  assert.equal((await call({ action: 'reset_intake' })).status, 'booking_pending');
  await setImmediate();
  const { appointment } = await call({ action: 'current_appointment' });
  assert.match(appointment.reference, /^APPT-/);

  const lookup = { action: 'lookup_appointment', input: { reference: appointment.reference.toLowerCase(), lastName: 'Taylor' } };
  assert.equal((await call({ action: 'current_appointment' }, returning)).status, 'not_found');
  assert.equal((await call({ ...lookup, input: { ...lookup.input, lastName: 'Wrong' } }, returning)).status, 'not_found');
  assert.equal((await call({ action: 'receipt' }, returning)).appointment, null);
  const byTime = { action: 'lookup_appointment_by_time',
    input: { patientName: ' alex   TAYLOR ', date: appointment.date, time: appointment.time } };
  assert.equal((await request(byTime)).status, 401);
  assert.equal((await request({ ...byTime, input: { ...byTime.input, date: '2026-02-30' } }, returning)).status, 400);
  assert.equal((await call({ ...byTime, input: { ...byTime.input, patientName: 'Other Sample' } }, returning)).status, 'needs_reference');
  assert.equal((await call({ action: 'receipt' }, returning)).appointment, null);
  assert.equal((await call(byTime, returning)).status, 'found');
  assert.equal((await call({ action: 'receipt' }, returning)).appointment.reference, appointment.reference);

  const { options: replacements } = await call(searchBody, returning);
  assert.ok(replacements.every((slot: { id: string }) => slot.id !== appointment.id));
  const move = { action: 'reschedule', input: { reference: appointment.reference, slotId: replacements[0].id, confirmed: true } };
  assert.equal((await request({ ...move, input: { ...move.input, confirmed: false } }, returning)).status, 400);
  assert.equal((await call(move, createClinicSession())).status, 'not_found');
  const occupied = createClinicSession();
  const { options: overlapping } = await call(searchBody, occupied);
  assert.equal(overlapping[0].id, move.input.slotId);
  await call({ action: 'book', ...selection, slotId: overlapping[0].id }, occupied);
  await setImmediate();
  assert.equal((await call(move, returning)).status, 'slot_taken');
  assert.equal((await call({ action: 'receipt' }, returning)).appointment.id, appointment.id);

  const { options: available } = await call(searchBody, returning);
  move.input.slotId = available[0].id;
  const changed = await call(move, returning);
  assert.equal(changed.status, 'rescheduled');
  assert.equal(changed.appointment.reference, appointment.reference);
  assert.equal(changed.appointment.id, move.input.slotId);
  assert.deepEqual(await call(move, returning), changed);
  assert.equal((await call({ action: 'receipt' }, session)).appointment.id, move.input.slotId);
  const fresh = createClinicSession();
  assert.equal((await call(searchBody, fresh)).options[0].id, appointment.id);

  assert.equal((await call({ action: 'reset_intake' }, returning)).status, 'ready');
  assert.equal((await call({ action: 'receipt' }, returning)).appointment, null);
  assert.equal((await call({ action: 'book', ...selection }, returning)).status, 'pending');
  await setImmediate();
  assert.equal((await call({ action: 'booking_status', slotId: selection.slotId }, returning)).status, 'search_again');
  const newVisit = { department: 'pediatrics', visitType: 'follow_up' };
  const { options: pediatric } = await call({ action: 'search', input: newVisit }, returning);
  await call({ action: 'book', ...selection, ...newVisit, slotId: pediatric[0].id }, returning);
  await setImmediate();
  const second = (await call({ action: 'receipt' }, returning)).appointment;
  assert.equal(second.department, 'pediatrics');
  assert.notEqual(second.reference, appointment.reference);
  assert.equal((await call(byTime, fresh)).status, 'needs_reference');
  assert.equal((await call(lookup, fresh)).appointment.id, move.input.slotId);

  const collisionDate = new Date(Date.now() + 7 * 86400000);
  while (collisionDate.getUTCDay() === 0 || collisionDate.getUTCDay() === 6) {
    collisionDate.setUTCDate(collisionDate.getUTCDate() + 1);
  }
  const collision = { patientName: 'Jordan Demo', date: collisionDate.toISOString().slice(0, 10), time: '14:00' };
  let reference: string | undefined;
  for (const department of ['adult', 'pediatrics']) {
    const bookingSession = createClinicSession();
    const preferences = { department, visitType: fields.visitType };
    const { options: matches } = await call({ action: 'search',
      input: { ...preferences, date: collision.date, preferredTime: collision.time } }, bookingSession);
    await call({ action: 'book', ...preferences, slotId: matches[0].id, patientName: collision.patientName,
      confirmed: true }, bookingSession);
    await setImmediate();
    reference = (await call({ action: 'receipt' }, bookingSession)).appointment.reference;
  }
  const ambiguous = createClinicSession();
  assert.deepEqual(await call({ action: 'lookup_appointment_by_time', input: collision }, ambiguous), { status: 'needs_reference' });
  assert.equal((await call({ action: 'receipt' }, ambiguous)).appointment, null);
  assert.equal((await call({ action: 'lookup_appointment', input: { reference, lastName: 'Demo' } }, ambiguous)).appointment.reference, reference);
}

verifyScheduling().then(verifyApi).then(verifyAppointmentManagement)
  .then(() => console.log('Clinic booking, lookup, rescheduling and restart checks passed.'))
  .catch((error) => { console.error(error); process.exitCode = 1; });
