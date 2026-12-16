import { withClinicState } from './clinic-store';

export function clinicRtmEnabled() {
  return Boolean(process.env.AGORA_CUSTOMER_ID && process.env.AGORA_CUSTOMER_SECRET && process.env.NEXT_PUBLIC_AGORA_APP_ID);
}
export async function bindClinicChannel(session: string, channel: string) {
  await withClinicState(session, state => {
    state.call.rtm = { channel, revision: 0 };
    state.call.preferences ??= { turnId: -1 };
  });
}
export async function notifyClinicChange(session: string) {
  const rtm = await withClinicState(session, state => {
    if (!state.call.rtm) return null;
    state.call.rtm.revision += 1;
    return { ...state.call.rtm };
  });
  if (!rtm || !clinicRtmEnabled()) return false;
  try {
    const appId = process.env.NEXT_PUBLIC_AGORA_APP_ID!;
    const auth = Buffer.from(process.env.AGORA_CUSTOMER_ID + ':' + process.env.AGORA_CUSTOMER_SECRET).toString('base64');
    const response = await fetch('https://api.agora.io/dev/v2/project/' + encodeURIComponent(appId) + '/rtm/users/clinic-server/channel_messages', {
      method: 'POST', redirect: 'error', headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel_name: rtm.channel, payload: JSON.stringify({ type: 'clinic.snapshot.changed', sessionId: session, revision: rtm.revision }) }),
      signal: AbortSignal.timeout(4000),
    });
    const body = await response.json().catch(() => null);
    return response.ok && body?.result === 'success';
  } catch { return false; } // Booking remains committed; reconnect/manual refresh recovers the authoritative snapshot.
}
