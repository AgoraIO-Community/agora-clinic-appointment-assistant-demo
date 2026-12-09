process.env.CLINIC_BOOKING_PROVIDER = 'stub';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { NextRequest } from 'next/server';
import { getScenarioTools } from '../lib/agent-tools';
import { POST } from '../app/api/clinic/route';
import { createClinicSession, findClinicSlots, getClinicBookingStatus, getClinicReceipt, submitClinicBooking } from '../lib/clinic-booking';
import { googleCalendarUrl, type SlotSearch } from '../lib/clinic-schedule';

const search: SlotSearch = { department: 'adult', visitType: 'follow_up', date: '2026-03-09', period: 'afternoon', preferredTime: '13:00', avoidTimes: ['15:00'] };
const contact = { patientName: 'Taylor Morgan', phone: '6175550131', reasonForVisit: 'Routine follow-up requested by caller.' };
async function verifyScheduling() {
  const now = new Date('2026-03-06T15:00:00Z');
  const options = await findClinicSlots('first', search, now);
  assert.equal(options.matches, false);
  assert.deepEqual(options.options.map(slot => slot.time), ['14:00']);
  assert.equal(options.options[0].startsAt, '2026-03-09T18:00:00.000Z');
  const slot = options.options[0];
  const selected = { department: search.department, visitType: search.visitType, slotId: slot.id };
  await findClinicSlots('second', search, now);
  const submitted = await submitClinicBooking('first', selected, contact, now);
  assert.equal(submitted.status, 'pending');
  assert.deepEqual(await submitClinicBooking('first', selected, contact, now), submitted);
  assert.equal((await submitClinicBooking('first', selected, { ...contact, reasonForVisit: 'Different request' }, now)).status, 'booking_conflict');
  assert.equal((await submitClinicBooking('first', { ...selected, slotId: 'another-slot' }, contact, now)).status, 'booking_conflict');
  assert.equal((await submitClinicBooking('first', selected, { patientName: 'Other Patient' }, now)).status, 'booking_conflict');
  const completedReceipt = await getClinicReceipt('first', now);
  assert.equal(completedReceipt.checking, false);
  assert.equal(completedReceipt.appointment?.patientName, contact.patientName);
  assert.equal(completedReceipt.appointment?.reasonForVisit, contact.reasonForVisit);
  await setImmediate();
  const booked = await getClinicBookingStatus('first', slot.id, now);
  assert.equal(booked.status, 'booked');
  assert.deepEqual(await submitClinicBooking('first', selected, contact, now), booked);
  assert.equal((await submitClinicBooking('first', selected, { ...contact, reasonForVisit: 'Different request' }, now)).status, 'booking_conflict');
  assert.equal((await submitClinicBooking('first', selected, { ...contact, phone: '7777' }, now)).status, 'booking_conflict');
  assert.equal((await getClinicBookingStatus('first', 'different-slot', now)).status, 'idle');
  await submitClinicBooking('second', selected, contact, now);
  await setImmediate();
  assert.equal((await getClinicBookingStatus('second', slot.id, now)).status, 'slot_taken');
  const childSearch = { ...search, department: 'pediatrics' } as const;
  const childSlot = (await findClinicSlots('child', childSearch, now)).options.find(option => option.startsAt === slot.startsAt);
  assert.ok(childSlot, 'Adult and Pediatrics can book the same clock time independently');
  assert.notEqual(childSlot.id, slot.id);
  await submitClinicBooking('child', { ...selected, slotId: childSlot.id }, contact, now);
  await setImmediate();
  assert.equal((await getClinicBookingStatus('child', childSlot.id, now)).status, 'search_again');
  await findClinicSlots('child', childSearch, now);
  await submitClinicBooking('child', { ...selected, department: 'pediatrics', slotId: childSlot.id }, contact, now);
  await setImmediate();
  assert.equal((await getClinicReceipt('child', now)).appointment?.department, 'pediatrics');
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
  for (const reasonForVisit of ['x'.repeat(241), 42, { text: 'invalid' }]) {
    assert.equal((await request({ ...booking, ...contact, reasonForVisit, confirmed: true }, clinicSession)).status, 400);
  }
  assert.equal((await (await request(status, clinicSession)).json()).status, 'idle');
  const pending = await (await request({ ...booking, ...contact, phone: '+44 7700 900123', confirmed: true }, clinicSession)).json();
  assert.equal(pending.status, 'pending');
  const firstReceipt = await (await request({ action: 'receipt' }, clinicSession)).json();
  assert.ok(firstReceipt.checking || firstReceipt.appointment?.reference);
  await setImmediate();
  const { appointment } = await (await request(status, clinicSession)).json();
  assert.match(appointment.reference, /^APPT-/);
  assert.equal(appointment.department, 'adult');
  assert.equal(appointment.patientName, contact.patientName);
  assert.equal(appointment.phoneLastFour, '0123');
  assert.equal(appointment.reasonForVisit, contact.reasonForVisit);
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

async function verifyVoiceSearchTransport() {
  const session = createClinicSession();
  const tools = getScenarioTools('https://clinic.example.test', session);
  const base = { department: 'adult', visitType: 'general_consultation' };

  async function searchWith(name: string, args: Record<string, unknown>) {
    const tool = tools.find(tool => tool.function.name === name);
    assert.ok(tool, name + ' must be registered as a REST tool');
    const body = { ...tool.server.body as Record<string, unknown> };
    for (const [key, value] of Object.entries(body)) {
      if (key === 'action') continue;
      assert.equal(value, '{{args.' + key + '}}');
      assert.ok(args[key] != null, 'Unresolved REST argument: ' + key);
      body[key] = args[key];
    }
    const result = await request(body, session);
    assert.equal(result.status, 200);
    return await result.json() as { matches: boolean; options: { date: string; time: string; startsAt: string }[] };
  }

  const earliest = await searchWith('search_earliest_clinic_openings', base);
  assert.ok(earliest.matches && earliest.options.length > 0);
  assert.deepEqual(earliest.options.map(slot => slot.startsAt), earliest.options.map(slot => slot.startsAt).sort());
  assert.deepEqual(await searchWith('search_earliest_clinic_openings', { ...base, period: 'any' }), earliest);
  const monday = new Date(Date.now() + 86400000);
  while (monday.getUTCDay() !== 1) monday.setUTCDate(monday.getUTCDate() + 1);
  const date = monday.toISOString().slice(0, 10);
  const morning = await searchWith('search_dated_clinic_openings', { ...base, date, period: 'morning' });
  assert.ok(morning.matches && morning.options.length > 0);
  assert.ok(morning.options.every(slot => slot.date === date && slot.time < '12:00'));
  const exact = await searchWith('search_clinic_schedule', { input: { ...base, date, preferredTime: '11:00' } });
  assert.ok(exact.matches && exact.options.length === 1 && exact.options[0].time === '11:00');
  const excluded = await searchWith('search_clinic_schedule', {
    input: { ...base, date, period: 'morning', preferredTime: '11:00', avoidTimes: ['11:00'] },
  });
  assert.equal(excluded.matches, false);
  assert.ok(excluded.options.length > 0 && excluded.options.every(slot => slot.time !== '11:00'));
  await assert.rejects(searchWith('search_dated_clinic_openings', base), /Unresolved REST argument: date/);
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

async function verifyCancellation() {
  const owner = createClinicSession();
  const stranger = createClinicSession();
  async function call(token: string, body: Record<string, unknown>) {
    const response = await POST(new NextRequest('https://clinic.example.test/api/clinic', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    assert.equal(response.status, 200);
    return response.json();
  }
  const preferences = { department: 'adult', visitType: 'general_consultation' };
  const selected = (await call(owner, { action: 'search', ...preferences })).options[0];
  await call(owner, { action: 'book', ...preferences, slotId: selected.id, patientName: 'Cancellation Demo', confirmed: true });
  const receipt = await call(owner, { action: 'receipt' });
  const input = { reference: receipt.appointment.reference, confirmed: true };
  assert.equal((await call(stranger, { action: 'cancel', input })).status, 'not_found');
  assert.equal((await call(owner, { action: 'cancel', input: { ...input, confirmed: false } })).status, 'confirmation_required');
  assert.equal((await call(owner, { action: 'cancel', input })).status, 'cancelled');
  assert.equal((await call(owner, { action: 'cancel', input })).status, 'cancelled');
  assert.equal((await call(owner, { action: 'receipt' })).appointment.status, 'cancelled');
  const released = await call(stranger, { action: 'search', input: { ...preferences, date: selected.date, preferredTime: selected.time } });
  assert.ok(released.options.some((slot: { id: string }) => slot.id === selected.id));
}

process.env.NEXT_AGORA_APP_CERTIFICATE = 'test-only-clinic-certificate';
verifyScheduling().then(verifyVoiceSearchTransport).then(verifyApi).then(verifyAppointmentManagement).then(verifyCancellation)
  .then(() => console.log('Clinic booking, lookup, rescheduling, cancellation, slot release and restart checks passed.'))
  .catch((error) => { console.error(error); process.exitCode = 1; });
