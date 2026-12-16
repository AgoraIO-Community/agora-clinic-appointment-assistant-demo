import { clinicBookingNotes, normalizeVisitReason } from './clinic-intake';
import { CLINIC_TIME_ZONE, type Appointment, type ClinicDepartment, type VisitType } from './clinic-schedule';

/** Server-only Cal.com boundary. Never return these provider payloads to a caller. */
export class CalError extends Error {
  constructor(public readonly status: number, public readonly uncertain = false) {
    super(uncertain ? 'The calendar outcome is uncertain. Check the original request.' : 'The calendar service could not complete the request.');
  }
}
export function calConfig() {
  const key = process.env.CAL_API_KEY?.trim();
  const eventTypeId = Number(process.env.CAL_EVENT_TYPE_ID);
  if (!key || !Number.isSafeInteger(eventTypeId) || eventTypeId <= 0) throw new Error('Cal.com requires CAL_API_KEY and CAL_EVENT_TYPE_ID.');
  return { key, eventTypeId };
}
export type CalBooking = {
  uid: string; eventTypeId: number; start: string; end: string;
  status: string; attendees: { name: string; email: string }[];
  metadata?: Record<string, unknown>; location?: string; bookingNotes?: string;
};
export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
export async function calRequest(path: string, options: { method?: 'GET' | 'POST'; body?: unknown; version?: string } = {}) {
  const { key } = calConfig();
  let response: Response;
  try {
    response = await fetch('https://api.cal.com/v2/' + path, {
      method: options.method || 'GET', cache: 'no-store', redirect: 'error',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json',
        'cal-api-version': options.version || '2026-02-25', 'User-Agent': 'Agora-clinic-recipe/1.0' },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      signal: AbortSignal.timeout(12000),
    });
  } catch { throw new CalError(503, options.method === 'POST'); }
  if (!response.ok) {
    // Never relay provider errors: they can contain attendee email, internal IDs or secrets.
    throw new CalError(response.status, options.method === 'POST' && (response.status >= 500 || response.status === 408));
  }
  const payload = await response.json().catch(() => { throw new CalError(502, options.method === 'POST'); });
  if (!payload || payload.status !== 'success') throw new CalError(502, options.method === 'POST');
  return payload as { data: unknown; pagination?: { hasMore?: boolean; nextCursor?: string } };
}
export function ownedCalBooking(value: unknown, email: string): CalBooking | null {
  const booking = record(value);
  const { eventTypeId } = calConfig();
  if (booking.eventTypeId !== eventTypeId || typeof booking.uid !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(booking.uid) ||
      typeof booking.start !== 'string' || typeof booking.end !== 'string' || !Number.isFinite(Date.parse(booking.start)) ||
      !Number.isFinite(Date.parse(booking.end)) || !Array.isArray(booking.attendees)) return null;
  const attendees = booking.attendees.map(record);
  // Single-attendee clinic appointments only. Group appointments must use a different privacy contract.
  if (attendees.length !== 1 || typeof attendees[0].email !== 'string' || attendees[0].email.toLowerCase().trim() !== email) return null;
  return { uid: booking.uid, eventTypeId, start: booking.start, end: booking.end,
    status: typeof booking.status === 'string' ? booking.status : 'unknown',
    attendees: [{ name: typeof attendees[0].name === 'string' ? attendees[0].name.slice(0, 100) : 'Demo patient', email }],
    metadata: record(booking.metadata), bookingNotes: typeof record(booking.bookingFieldsResponses).notes === 'string' ? String(record(booking.bookingFieldsResponses).notes).slice(0, 1000) : undefined, location: typeof booking.location === 'string' ? booking.location.slice(0, 250) : undefined };
}
export async function listOwnCalBookings(email: string) {
  const matches = new Map<string, CalBooking>();
  for (const status of ['upcoming', 'unconfirmed']) {
    let cursor: string | undefined;
    let complete = false;
    for (let page = 0; page < 5; page++) {
      const query = new URLSearchParams({ eventTypeId: String(calConfig().eventTypeId), attendeeEmail: email, status, limit: '100' });
      if (cursor) query.set('cursor', cursor);
      const result = await calRequest('bookings?' + query, { version: '2026-05-01' });
      if (!Array.isArray(result.data)) throw new CalError(502);
      for (const raw of result.data) {
        const booking = ownedCalBooking(raw, email);
        if (booking && ['accepted', 'pending'].includes(booking.status)) matches.set(booking.uid, booking);
      }
      if (!result.pagination?.hasMore) { complete = true; break; }
      cursor = result.pagination.nextCursor;
      if (!cursor) throw new CalError(502);
    }
    // Never retry a write after an incomplete reconciliation result.
    if (!complete) throw new CalError(503);
  }
  return [...matches.values()].sort((a, b) => a.start.localeCompare(b.start));
}

export function savedReason(booking: CalBooking, department: ClinicDepartment, visitType: VisitType) {
  const reason = normalizeVisitReason(booking.metadata?.clinicReasonForVisit);
  return reason && booking.bookingNotes === clinicBookingNotes(department, visitType, reason) ? reason : undefined;
}
export function savedDetailsMatch(booking: CalBooking, details: Pick<Appointment, 'department' | 'visitType' | 'reasonForVisit'>) {
  return booking.metadata?.clinicDepartment === details.department && booking.metadata?.clinicVisitType === details.visitType
    && normalizeVisitReason(booking.metadata?.clinicReasonForVisit) === details.reasonForVisit
    && booking.bookingNotes === clinicBookingNotes(details.department, details.visitType, details.reasonForVisit);
}

export function createCalVisit(
  requestId: string, start: string, contact: { patientName: string; email: string },
  details: Pick<Appointment, 'department' | 'visitType' | 'reasonForVisit'>,
  replacingSameSlot = false,
) {
  const { department, visitType, reasonForVisit } = details;
  return calRequest('bookings', { method: 'POST', body: {
    eventTypeId: calConfig().eventTypeId, start,
    attendee: { name: contact.patientName, email: contact.email, timeZone: CLINIC_TIME_ZONE, language: 'en' },
    bookingFieldsResponses: { notes: clinicBookingNotes(department, visitType, reasonForVisit) },
    metadata: { clinicRequestId: requestId, clinicDepartment: department, clinicVisitType: visitType,
      ...(reasonForVisit ? { clinicReasonForVisit: reasonForVisit } : {}) },
    ...(replacingSameSlot ? { allowConflicts: true } : {}),
  } });
}
