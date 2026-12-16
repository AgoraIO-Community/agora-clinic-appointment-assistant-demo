import type Redis from 'ioredis';
import type { Slot } from './clinic-schedule';

export interface ClinicState {
  call: {
    identity?: import('./clinic-identity').ClinicIdentityState;
    replacementIdentity?: import('./clinic-identity').ClinicIdentityState;
    preferences?: import('./clinic-preferences').VoicePreferences;
    mutationClaim?: { operationId: string; expiresAt: number };
    contact?: { patientName: string; email: string };
    rtm?: { channel: string; revision: number };
    cal?: import('./clinic-cal').CalCallState;
    slotChoice?: Slot;
    lastBookingReplyTurn?: number;
    availabilityRequest?: number;
    availabilityPending?: number;
    frontDeskUntil?: number;
  };
}

export const SESSION_MS = 60 * 60 * 1000;
const runtime = globalThis as typeof globalThis & {
  clinicRedis?: Redis;
  clinicLocalStore?: Map<string, { value: string; expires: number }>;
};
const local = runtime.clinicLocalStore ??= new Map();

// Compare-and-swap only the call/verification record. Cal.com owns appointments.
const commit = `
  if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then return 0 end
  redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
  return 1
`;

export async function withClinicState<T>(session: string, action: (state: ClinicState) => T): Promise<T> {
  const namespace = '{clinic-booking:' + (process.env.VERCEL_ENV || 'local') + '}';
  const callKey = namespace + ':call:' + session;
  const url = process.env.REDIS_URL;
  if (!url && process.env.VERCEL_ENV) throw new Error('REDIS_URL is required when the clinic API runs on Vercel.');
  if (url && !runtime.clinicRedis) {
    const { default: RedisClient } = await import('ioredis');
    runtime.clinicRedis ??= new RedisClient(url, { maxRetriesPerRequest: 1, connectTimeout: 4000 });
  }
  const redis = url ? runtime.clinicRedis : undefined;
  if (!redis) {
    for (const [key, entry] of local) if (entry.expires <= Date.now()) local.delete(key);
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    const call = redis ? await redis.get(callKey) : local.get(callKey)?.value;
    const state: ClinicState = { call: JSON.parse(call || '{}') };
    const result = action(state);
    const nextCall = JSON.stringify(state.call);
    const callChange = nextCall === (call || '{}') ? '' : nextCall;
    if (!callChange) return result;
    if (!redis) {
      if (callChange) local.set(callKey, { value: nextCall, expires: Date.now() + SESSION_MS });
      return result;
    }
    if (await redis.eval(commit, 1, callKey, call || '', callChange, SESSION_MS)) return result;
  }
  throw new Error('Clinic session is busy. Retry the request.');
}
