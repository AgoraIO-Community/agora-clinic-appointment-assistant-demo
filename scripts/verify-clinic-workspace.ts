import { nextClinicTestDay } from './clinic-test-fixtures';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ClinicAppointmentWorkspace } from '../components/ClinicAppointmentWorkspace';
import { ClinicReceipt } from '../components/ClinicReceipt';
import { ClinicVerification } from '../components/ClinicVerification';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/clinic/route';
import { createClinicSession, getClinicSession } from '../lib/clinic-session';
import { summarizeClinicAvailability } from '../lib/clinic-availability';
import { getClinicWorkspace, selectClinicOpening } from '../lib/clinic-workspace';
import { withClinicState } from '../lib/clinic-store';
import { calClinicAction } from '../lib/clinic-cal';
import { fitsClinicHours, clinicSearchDateRange, type Slot, type SlotSearch } from '../lib/clinic-schedule';

process.env.NEXT_AGORA_APP_CERTIFICATE = 'workspace-fixture-secret';
process.env.CAL_API_KEY = 'cal_workspace_fixture';
process.env.CAL_EVENT_TYPE_ID = '42';
delete process.env.REDIS_URL;
delete process.env.VERCEL_ENV;
delete process.env.AGORA_CUSTOMER_ID;
delete process.env.AGORA_CUSTOMER_SECRET;
const originalFetch = globalThis.fetch;
const search: SlotSearch = { department: 'adult', visitType: 'follow_up', date: '', preferredTime: '', period: 'any', avoidTimes: [] };
async function call(token: string, body: Record<string, unknown>) {
  return POST(new NextRequest('http://localhost/api/clinic', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(body) }));
}
function sample(time: string, day = '2030-01-10'): Slot {
  const startsAt = new Date(`${day}T${time}:00-05:00`).toISOString();
  return { id: 'sample:' + startsAt, department: 'adult', date: day, time, startsAt, endsAt: new Date(Date.parse(startsAt) + 30 * 60000).toISOString() };
}
function checkWorkspaceDisplay() {
  const appointment = { ...sample('09:00'), visitType: 'follow_up' as const, reference: 'TEST-1', bookedAt: 0, patientName: 'Taylor Example' };
  for (const compact of [false, true]) {
    const renderLocation = (location: string) => renderToStaticMarkup(createElement(ClinicReceipt, { compact, appointment: { ...appointment, location } }));
    assert.match(renderLocation('Video visit: https://meet.example.test/room'), /href="https:\/\/meet\.example\.test\/room"[^>]*>Open appointment location<\/a>/);
    assert.doesNotMatch(renderLocation('https://private@meet.example.test/room'), /private|href=/);
    assert.doesNotMatch(renderLocation('www.example.test/room'), /example\.test/);
    assert.match(renderLocation('120 Maple Street'), /120 Maple Street/);
  }
  const idle = renderToStaticMarkup(createElement(ClinicAppointmentWorkspace, { active: true }));
  assert.doesNotMatch(idle, /Choose a day/);

  const scheduling = renderToStaticMarkup(createElement(ClinicAppointmentWorkspace, { active: true, search }));
  assert.match(scheduling, /Choose a day/);

  const verification = createElement(ClinicVerification, {
    session: 'fixture', available: true, verification: { status: 'pending' },
    onRefresh: () => {}, onIdentityChange: () => {},
  });
  const pending = renderToStaticMarkup(createElement(ClinicAppointmentWorkspace, { active: true, verification }));
  assert.match(pending, /id="clinic-verification-code"/);
  assert.doesNotMatch(pending, /<details|Choose a day/);
}

async function main() {
  try {
    checkWorkspaceDisplay();
    assert.deepEqual(clinicSearchDateRange(new Date('2026-12-09T01:00:00Z')), { min: '2026-12-08', max: '2027-03-08' });
    assert.deepEqual(clinicSearchDateRange(new Date('2026-03-08T04:30:00Z')), { min: '2026-03-07', max: '2026-06-05' });
    assert.deepEqual(clinicSearchDateRange(new Date('2026-11-01T04:30:00Z')), { min: '2026-11-01', max: '2027-01-30' });
    const summary = summarizeClinicAvailability(['09:00', '09:30', '10:00', '14:00', '15:00'].map(time => sample(time)));
    assert.deepEqual(summary.days[0].windows, [
      { firstStart: '09:00', lastStart: '10:00', visitMinutes: 30, count: 3, spokenStartTimes: '9 AM to 10 AM' },
      { firstStart: '14:00', lastStart: '14:00', visitMinutes: 30, count: 1, spokenStartTimes: '2 PM' },
      { firstStart: '15:00', lastStart: '15:00', visitMinutes: 30, count: 1, spokenStartTimes: '3 PM' },
    ]);
    assert.equal(summary.kind, 'appointment_start_times');
    assert.equal(summary.totalSlots, 5);
    assert.equal(summarizeClinicAvailability([sample('11:30'), sample('12:00')]).days[0].windows[0].spokenStartTimes, '11:30 AM to 12 PM');
    assert.equal(summarizeClinicAvailability([sample('00:00')]).days[0].windows[0].spokenStartTimes, '12 AM');
    const acrossDays = summarizeClinicAvailability(['10', '11', '12', '13'].map(day => sample('09:00', '2030-01-' + day)));
    assert.equal(acrossDays.days.length, 3); assert.equal(acrossDays.moreDates, true);
    assert.equal(summarizeClinicAvailability([], true).truncated, true);
    for (const time of ['00:00', '00:30', '01:00', '08:30', '16:45', '17:00'])
      assert.equal(fitsClinicHours(sample(time)), false, time);
    const late = sample('16:30');
    assert.equal(fitsClinicHours({ ...late, endsAt: '2030-01-11T05:00:00Z' }), false, 'A visit crossing midnight exceeds closing time');
    assert.equal(fitsClinicHours(sample('09:00')), true);
    assert.equal(fitsClinicHours(sample('16:30')), true);
    assert.equal(fitsClinicHours(sample('10:00', '2030-01-12')), false, 'Saturday');
    const fixtureDay = nextClinicTestDay();
    let slotData: Record<string, { start: string; end: string }[]> = {};
    globalThis.fetch = async (input, init) => {
      assert.equal(new URL(String(input)).pathname, '/v2/slots'); assert.equal(init?.method, 'GET');
      return Response.json({ status: 'success', data: slotData });
    };
    await calClinicAction('empty-workspace', { action: 'search', ...search });
    const empty = await getClinicWorkspace('empty-workspace');
    assert.deepEqual(empty.options, []); assert.ok(empty.search); assert.equal(empty.offerExpired, false);
    slotData = { [fixtureDay]: ['14:00', '14:30', '15:00', '19:00', '20:00'].map(time => {
      const start = `${fixtureDay}T${time}:00Z`; return { start, end: new Date(Date.parse(start) + 30 * 60000).toISOString() };
    }) };
    // 05:00Z is midnight in Boston in winter and 1 AM in summer.
    const night = fixtureDay + 'T05:00:00Z';
    slotData[fixtureDay].unshift({ start: night, end: fixtureDay + 'T05:30:00Z' });
    const morning = await calClinicAction('friday-morning', { action: 'search', ...search, date: fixtureDay, period: 'morning' });
    assert.ok(morning.options?.length && morning.options.every(s => s.time >= '09:00' && s.time < '12:00'));
    const token = createClinicSession(); const session = getClinicSession(token)!;
    const results = await calClinicAction(session, { action: 'search', ...search });
    const workspace = await getClinicWorkspace(session);
    assert.equal(results.options?.length, 3); assert.equal(workspace.options.length, 5);
    assert.equal(results.availability?.totalSlots, workspace.options.length);
    const later = workspace.options[4];
    assert.equal((await call(token + 'x', { action: 'select_slot', slotId: later.id })).status, 401);
    assert.equal((await call(token, { action: 'select_slot' })).status, 400);
    assert.equal((await selectClinicOpening('unrelated', later.id)).status, 'search_again');
    const selected = await (await call(token, { action: 'select_slot', slotId: later.id })).json();
    assert.equal(selected.status, 'selected'); assert.match(selected.agentMessage, /have not confirmed/);
    const receipt = await (await call(token, { action: 'receipt' })).json();
    assert.equal(receipt.appointment, null); assert.equal(receipt.selectedSlot.id, later.id);
    await withClinicState(session, state => { state.call.cal!.offer!.expires = Date.now() - 1; });
    assert.equal((await selectClinicOpening(session)).status, 'search_again');
    assert.deepEqual((await getClinicWorkspace(session)).options, []);
    assert.equal((await getClinicWorkspace(session)).offerExpired, true);
    await calClinicAction(session, { action: 'search', ...search });
    await withClinicState(session, state => { state.call.cal!.offer!.options = [sample('09:00', '2020-01-01')]; });
    assert.deepEqual((await getClinicWorkspace(session)).options, []);
    await withClinicState(session, state => { state.call.rtm = { channel: 'fixture', revision: 4 }; });
    await calClinicAction(session, { action: 'reset_intake' });
    assert.equal(await withClinicState(session, state => state.call.rtm?.channel), 'fixture');

    const pending: ((response: Response) => void)[] = [];
    let reads = 0;
    globalThis.fetch = async (input, init) => {
      assert.equal(new URL(String(input)).pathname, '/v2/slots');
      assert.equal(init?.method ?? 'GET', 'GET');
      reads += 1;
      return new Promise<Response>(resolve => pending.push(resolve));
    };
    const waitFor = async (count: number) => { while (pending.length < count) await setImmediate(); };
    const day = nextClinicTestDay();
    const calSlot = (hour: string) => ({ start: day + 'T' + hour + ':00:00Z', end: day + 'T' + hour + ':30:00Z' });
    const respond = (index: number, hour: string) => pending[index](new Response(JSON.stringify({ status: 'success', data: { [day]: [calSlot(hour)] } }), { status: 200 }));
    const calSession = 'cal-workspace-race';
    const oldSearch = calClinicAction(calSession, { action: 'search', department: 'adult', visitType: 'follow_up' });
    await waitFor(1);
    assert.equal((await getClinicWorkspace(calSession)).availabilityPending, true);
    const newSearch = calClinicAction(calSession, { action: 'search', department: 'adult', visitType: 'follow_up', period: 'afternoon' });
    await waitFor(2);
    respond(1, '19');
    const newest = await newSearch;
    assert.equal(newest.status, 'available');
    const newestSlot = newest.options![0];
    assert.equal((await selectClinicOpening(calSession, newestSlot.id)).status, 'selected');
    respond(0, '15');
    assert.equal((await oldSearch).status, 'search_superseded');
    assert.equal((await getClinicWorkspace(calSession)).selectedSlot?.id, newestSlot.id);
    assert.equal((await getClinicWorkspace(calSession)).availabilityPending, false);
    await withClinicState(calSession, state => { state.call.contact = { patientName: 'Sample Caller', email: 'sample@example.test' }; });
    const mismatch = await calClinicAction(calSession, { action: 'book', slotId: 'stale-slot', patientName: 'Sample Caller', confirmed: true });
    assert.equal(mismatch.status, 'selection_changed');
    assert.equal(reads, 2, 'A mismatched selection must not reach the booking provider');

    const third = calClinicAction(calSession, { action: 'search', department: 'adult', visitType: 'follow_up' });
    await waitFor(3);
    assert.equal((await selectClinicOpening(calSession, newestSlot.id)).status, 'search_again', 'Old offer is invalidated when a new search starts');
    await calClinicAction(calSession, { action: 'reset_intake' });
    respond(2, '16');
    assert.equal((await third).status, 'search_superseded');
    assert.deepEqual((await getClinicWorkspace(calSession)).options, []);
    const obsoleteFailure = calClinicAction(calSession, { action: 'search', department: 'adult', visitType: 'follow_up' });
    await waitFor(4);
    const latestSuccess = calClinicAction(calSession, { action: 'search', department: 'adult', visitType: 'follow_up' });
    await waitFor(5);
    respond(4, '19');
    assert.equal((await latestSuccess).status, 'available');
    pending[3](new Response('Unavailable', { status: 503 }));
    assert.equal((await obsoleteFailure).status, 'search_superseded', 'An obsolete failure must not replace the latest successful search');
    assert.equal((await getClinicWorkspace(calSession)).options[0].startsAt, new Date(calSlot('19').start).toISOString());
    console.log('Clinic workspace availability, selection, expiry and search-race checks passed.');
  } finally {
    globalThis.fetch = originalFetch;
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
