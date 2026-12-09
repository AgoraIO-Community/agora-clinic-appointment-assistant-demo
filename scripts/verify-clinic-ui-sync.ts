import assert from 'node:assert/strict';
import type { RTMClient, RTMEvents } from 'agora-rtm';
import { createClinicSnapshotSync, type ClinicSnapshot } from '../components/clinic-snapshot-sync';

async function main() {
const listeners = new Map<string, (event: unknown) => void>();
const rtm = {
  addEventListener: (name: string, callback: (event: unknown) => void) => listeners.set(name, callback),
  removeEventListener: (name: string) => listeners.delete(name),
} as unknown as Pick<RTMClient, 'addEventListener' | 'removeEventListener'>;
const snapshots: ClinicSnapshot[] = [];
const errors: boolean[] = [];
const requests: { resolve: (response: Response) => void; signal?: AbortSignal | null }[] = [];
let calls = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (_url, init) => {
  calls++;
  assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer caller.expiry.signature');
  assert.deepEqual(JSON.parse(String(init?.body)), { action: 'receipt' });
  return new Promise<Response>(resolve => { requests.push({ resolve, signal: init?.signal }); });
};
const delay = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const resolveNext = (revision: number) => {
  const request = requests.shift();
  assert.ok(request);
  request.resolve(Response.json({ appointment: null, checking: false, frontDesk: false, revision }));
};
const message = (revision: number, override: Partial<RTMEvents.MessageEvent> = {}, sessionId = 'caller') => {
  listeners.get('message')?.({ publisher: 'clinic-server', channelName: 'clinic-call', message: JSON.stringify({ type: 'clinic.snapshot.changed', sessionId, revision }), ...override });
};
const sync = createClinicSnapshotSync({ session: 'caller.expiry.signature', channel: 'clinic-call', rtmClient: rtm, onSnapshot: value => snapshots.push(value), onError: value => errors.push(value), onLoading: () => {} });
try {
  sync.refresh();
  assert.equal(calls, 1);
  resolveNext(2);
  await delay();
  message(3, {}, 'other-caller');
  message(3, { publisher: 'browser-peer' });
  message(3, { channelName: 'other-channel' });
  message(2);
  message(1);
  await delay(180);
  assert.equal(calls, 1, 'unrelated, duplicate and stale notifications do not read private state');

  message(3);
  message(3);
  message(4);
  await delay(180);
  assert.equal(calls, 2, 'burst notifications coalesce');
  // A second commit occurs while the first fetch is in flight.
  message(5);
  await delay(180);
  assert.equal(calls, 2, 'only one request runs at a time');
  resolveNext(4);
  await delay();
  assert.equal(calls, 3, 'newer commit gets one follow-up read');
  resolveNext(5);
  await delay();
  assert.deepEqual(snapshots.map(value => value.revision), [2, 4, 5]);

  sync.refresh();
  resolveNext(3);
  await delay();
  assert.equal(snapshots.at(-1)?.revision, 5, 'a stale server response cannot overwrite current state');

  listeners.get('linkState')?.({ currentState: 'CONNECTED' });
  assert.equal(calls, 5, 'reconnect refreshes the snapshot');
  requests.shift()!.resolve(new Response('{}', { status: 503 }));
  await delay();
  assert.equal(errors.at(-1), true, 'refresh failure is visible');
  sync.refresh();
  resolveNext(6);
  await delay();
  assert.equal(errors.at(-1), false, 'manual retry recovers');
  await delay(1700);
  assert.equal(calls, 6, 'there is no periodic polling');

  sync.refresh();
  const finalRequest = requests.shift()!;
  sync.dispose();
  assert.equal(finalRequest.signal?.aborted, true);
  finalRequest.resolve(Response.json({ appointment: null, revision: 100 }));
  await delay();
  assert.equal(snapshots.at(-1)?.revision, 6, 'disposed session cannot update UI');
  assert.equal(listeners.size, 0, 'RTM listeners cleaned up');
  console.log('Clinic UI snapshot synchronization checks passed.');
} finally {
  sync.dispose();
  globalThis.fetch = originalFetch;
}

}
void main().catch(error => { console.error(error); process.exitCode = 1; });
