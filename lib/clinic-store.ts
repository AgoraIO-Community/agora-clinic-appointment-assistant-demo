import type Redis from 'ioredis';
import type { Appointment, Slot, SlotResults, SlotSearch } from './clinic-schedule';

export type BookingSelection = Pick<SlotSearch, 'department' | 'visitType'> & { slotId: string };
export type BookingResult =
  | { status: 'booked' | 'already_booked'; appointment: Appointment }
  | { status: 'search_again' | 'booking_conflict' | 'selection_changed' }
  | ({ status: 'slot_taken' } & SlotResults);
export type BookingContact = { patientName: string; phoneLastFour?: string; reasonForVisit?: string };
type BookingRequest = BookingSelection & (
  | { status: 'pending'; requestId: string; contact: BookingContact }
  | { status: 'complete'; result: BookingResult }
);

export interface ClinicState {
  call: {
    identity?: import('./clinic-identity').ClinicIdentityState;
    contact?: { patientName: string; email: string };
    rtm?: { channel: string; revision: number };
    cal?: import('./clinic-cal').CalCallState;
    offer?: { search: SlotSearch; options: Slot[]; expires: number; truncated?: boolean; previousSlotId?: string };
    slotChoice?: Slot;
    availabilityRequest?: number;
    availabilityPending?: number;
    selected?: { reference: string; shownAt: number };
    request?: BookingRequest;
    frontDeskUntil?: number;
  };
  appointments: Record<string, Appointment>;
}

export const SESSION_MS = 60 * 60 * 1000;
const calendarLifetime = 15 * 24 * SESSION_MS;
const runtime = globalThis as typeof globalThis & {
  clinicRedis?: Redis;
  clinicLocalStore?: Map<string, { value: string; expires: number }>;
};
const local = runtime.clinicLocalStore ??= new Map();

// A booking or reschedule changes the call and the shared calendar together.
// Both keys have the same Redis Cluster hash tag.
const commit = `
  if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] or
     (redis.call('GET', KEYS[2]) or '') ~= ARGV[2] then return 0 end
  if ARGV[3] ~= '' then redis.call('SET', KEYS[1], ARGV[3], 'PX', ARGV[5]) end
  if ARGV[4] ~= '' then redis.call('SET', KEYS[2], ARGV[4], 'PX', ARGV[6]) end
  return 1
`;

export async function withClinicState<T>(session: string, action: (state: ClinicState) => T): Promise<T> {
  const namespace = '{clinic-booking:' + (process.env.VERCEL_ENV || 'local') + '}';
  const callKey = namespace + ':call:' + session;
  const calendarKey = namespace + ':appointments';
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
    const [call, calendar] = redis
      ? await redis.mget(callKey, calendarKey)
      : [local.get(callKey)?.value, local.get(calendarKey)?.value];
    const state: ClinicState = { call: JSON.parse(call || '{}'), appointments: JSON.parse(calendar || '{}') };
    const result = action(state);
    const nextCall = JSON.stringify(state.call);
    const nextCalendar = JSON.stringify(state.appointments);
    const callChange = nextCall === (call || '{}') ? '' : nextCall;
    const calendarChange = nextCalendar === (calendar || '{}') ? '' : nextCalendar;
    if (!callChange && !calendarChange) return result;
    if (!redis) {
      if (callChange) local.set(callKey, { value: nextCall, expires: Date.now() + SESSION_MS });
      if (calendarChange) local.set(calendarKey, { value: nextCalendar, expires: Date.now() + calendarLifetime });
      return result;
    }
    if (await redis.eval(commit, 2, callKey, calendarKey, call || '', calendar || '',
      callChange, calendarChange, SESSION_MS, calendarLifetime)) return result;
  }
  throw new Error('Clinic schedule is busy. Retry the request.');
}
