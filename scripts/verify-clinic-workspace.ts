import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/clinic/route';
import { createClinicSession, findClinicSlots, getClinicBookingStatus, getClinicSession, resetClinicIntake, rescheduleClinicAppointment, submitClinicBooking } from '../lib/clinic-booking';
import { summarizeClinicAvailability } from '../lib/clinic-availability';
import { getClinicWorkspace, selectClinicOpening } from '../lib/clinic-workspace';
import { withClinicState } from '../lib/clinic-store';
import { calClinicAction } from '../lib/clinic-cal';
import { clinicSearchDateRange, type Slot, type SlotSearch } from '../lib/clinic-schedule';

process.env.NEXT_AGORA_APP_CERTIFICATE = 'workspace-fixture-secret';
process.env.CLINIC_BOOKING_PROVIDER = 'stub';
delete process.env.REDIS_URL;
delete process.env.VERCEL_ENV;
delete process.env.AGORA_CUSTOMER_ID;
delete process.env.AGORA_CUSTOMER_SECRET;
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error('Unexpected external request in workspace test'); };
const search: SlotSearch = { department: 'adult', visitType: 'follow_up', date: '', preferredTime: '', period: 'any', avoidTimes: [] };

async function call(token: string, body: Record<string, unknown>) {
  return POST(new NextRequest('http://localhost/api/clinic', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(body) }));
}
function sample(time: string, day = '2030-01-10'): Slot {
  const startsAt = new Date(`${day}T${time}:00-05:00`).toISOString();
  return { id: 'sample:' + startsAt, department: 'adult', date: day, time, startsAt, endsAt: new Date(Date.parse(startsAt) + 30 * 60000).toISOString() };
}

async function main() {
  try {
    assert.deepEqual(clinicSearchDateRange('stub', new Date('2026-12-09T01:00:00Z')), { min: '2026-12-08', max: '2026-12-21' }, 'Use clinic-local day rather than UTC/browser date');
    assert.deepEqual(clinicSearchDateRange('cal', new Date('2026-12-09T01:00:00Z')), { min: '2026-12-08', max: '2027-03-08' }, 'Cal can search beyond its 14-day query window');
    assert.deepEqual(clinicSearchDateRange('stub', new Date('2026-03-08T04:30:00Z')), { min: '2026-03-07', max: '2026-03-20' }, 'Cross daylight saving by calendar days');
    assert.deepEqual(clinicSearchDateRange('stub', new Date('2026-11-01T04:30:00Z')), { min: '2026-11-01', max: '2026-11-14' }, 'Fall-back does not repeat a calendar day');
    const summary = summarizeClinicAvailability(['09:00', '09:30', '10:00', '14:00', '15:00'].map(time => sample(time)));
    assert.deepEqual(summary.days[0].windows, [
      { firstStart: '09:00', lastStart: '10:00', visitMinutes: 30, count: 3 },
      { firstStart: '14:00', lastStart: '14:00', visitMinutes: 30, count: 1 },
      { firstStart: '15:00', lastStart: '15:00', visitMinutes: 30, count: 1 },
    ]);
    assert.equal(summary.kind, 'appointment_start_times');
    assert.equal(summary.totalSlots, 5);
    const acrossDays = summarizeClinicAvailability(['10', '11', '12', '13'].map(day => sample('09:00', '2030-01-' + day)));
    assert.equal(acrossDays.days.length, 3);
    assert.equal(acrossDays.moreDates, true);
    assert.equal(acrossDays.totalSlots, 4);
    assert.equal(summarizeClinicAvailability([], true).truncated, true);
    const noResultSearch = { ...search, date: '2099-01-01' };
    await findClinicSlots('empty-workspace', noResultSearch);
    const noResults = await getClinicWorkspace('empty-workspace');
    assert.deepEqual(noResults.options, []);
    assert.equal(noResults.search?.date, noResultSearch.date, 'An empty search is different from a workspace never searched');
    assert.equal(noResults.offerExpired, false);

    const token = createClinicSession();
    const session = getClinicSession(token)!;
    const results = await findClinicSlots(session, search);
    const workspace = await getClinicWorkspace(session);
    assert.equal(results.options.length, 3, 'Model gets examples, not the entire grid');
    assert.ok(workspace.options.length > 3, 'UI gets all bounded offered slots');
    assert.equal(results.availability?.totalSlots, workspace.options.length);
    assert.equal(workspace.selectedSlot, null);
    const later = workspace.options[4];
    assert.equal((await call(token + 'x', { action: 'select_slot', slotId: later.id })).status, 401);
    assert.equal((await call(token, { action: 'select_slot' })).status, 400);
    assert.equal((await call(createClinicSession(), { action: 'select_slot', slotId: later.id })).status, 200);
    assert.equal((await selectClinicOpening('unrelated-session', later.id)).status, 'search_again');
    const selected = await (await call(token, { action: 'select_slot', slotId: later.id })).json();
    assert.equal(selected.status, 'selected');
    assert.equal(selected.selectedSlot.id, later.id);
    assert.match(selected.agentMessage, /have not confirmed/);
    assert.equal((await getClinicWorkspace(session)).selectedSlot?.id, later.id);
    const receipt = await (await call(token, { action: 'receipt' })).json();
    assert.equal(receipt.appointment, null, 'Selecting must never create an appointment');
    assert.equal(receipt.selectedSlot.id, later.id);
    const wrong = { department: search.department, visitType: search.visitType, slotId: workspace.options[0].id };
    assert.equal((await submitClinicBooking(session, wrong, { patientName: 'Sample Caller' })).status, 'selection_changed');
    await selectClinicOpening(session, later.id);
    const choice = { ...wrong, slotId: later.id };
    await submitClinicBooking(session, choice, { patientName: 'Sample Caller', reasonForVisit: 'Routine follow-up' });
    const booked = await getClinicBookingStatus(session, choice.slotId);
    assert.equal(booked.status, 'booked');
    assert.equal((await getClinicWorkspace(session)).selectedSlot, null);
    if ('appointment' in booked) assert.equal(booked.appointment.reasonForVisit, 'Routine follow-up');

    await findClinicSlots(session, search);
    await selectClinicOpening(session, (await getClinicWorkspace(session)).options[0].id);
    assert.equal((await submitClinicBooking(session, choice, { patientName: 'Sample Caller', reasonForVisit: 'Routine follow-up' })).status, 'selection_changed', 'A completed old request must not override a new choice');
    if ('appointment' in booked) assert.equal((await rescheduleClinicAppointment(session, booked.appointment.reference, choice.slotId)).status, 'selection_changed');
    await withClinicState(session, state => { state.call.offer!.expires = Date.now() - 1; });
    assert.equal((await selectClinicOpening(session)).status, 'search_again');
    const expired = await getClinicWorkspace(session);
    assert.deepEqual(expired.options, []);
    assert.equal(expired.offerExpired, true);
    await findClinicSlots(session, search);
    await withClinicState(session, state => { state.call.offer!.options = [sample('09:00', '2020-01-01')]; });
    assert.deepEqual((await getClinicWorkspace(session)).options, []);
    await withClinicState(session, state => { state.call.rtm = { channel: 'fixture', revision: 4 }; });
    await resetClinicIntake(session);
    assert.equal(await withClinicState(session, state => state.call.rtm?.channel), 'fixture', 'Reset must preserve RTM ownership');

    process.env.CLINIC_BOOKING_PROVIDER = 'cal';
    process.env.CAL_API_KEY = 'cal_workspace_fixture';
    process.env.CAL_EVENT_TYPE_ID = '42';
    const pending: ((response: Response) => void)[] = [];
    let reads = 0;
    globalThis.fetch = async (input, init) => {
      assert.equal(new URL(String(input)).pathname, '/v2/slots');
      assert.equal(init?.method ?? 'GET', 'GET');
      reads += 1;
      return new Promise<Response>(resolve => pending.push(resolve));
    };
    const waitFor = async (count: number) => { while (pending.length < count) await setImmediate(); };
    const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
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
