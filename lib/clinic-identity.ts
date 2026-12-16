import { createHmac, randomUUID } from 'node:crypto';
import { withClinicState } from './clinic-store';

const CHALLENGE_MS = 10 * 60_000;
const GRANT_MS = 15 * 60_000;
const RESEND_MS = 60_000;
const RATE_WINDOW_MS = 60 * 60_000;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_EMAIL = 3;
const MAX_ATTEMPTS_PER_EMAIL = 10;
const API_ROOT = 'https://api.cal.com/v2/bookings/verification/email/';

export type ClinicContact = { patientName: string; email: string };
export interface ClinicIdentityState {
  challenge?: { id: string; email: string; requestedAt: number; expiresAt: number; attempts: number; ready: boolean; verifying: boolean };
  grant?: { email: string; expiresAt: number };
  // These fields are used only in private, address-scoped rate-limit records.
  rate?: { startedAt: number; sends: number; attempts: number };
  usedCodes?: Record<string, number>;
}
export interface ClinicVerificationSummary {
  status: 'unverified' | 'pending' | 'verified' | 'unavailable';
  maskedEmail?: string;
  expiresAt?: number;
}
export interface ClinicIdentityResult {
  status: 'verification_sent' | 'verified' | 'invalid_code' | 'code_already_used' | 'rate_limited' | 'unavailable' | 'contact_required';
  retryAfterSeconds?: number;
  identity: ClinicVerificationSummary;
}

export function normalizeClinicEmail(value: string) {
  return value.trim().toLowerCase();
}

export function validClinicContact(contact: unknown): contact is ClinicContact {
  if (!contact || typeof contact !== 'object') return false;
  const { patientName, email } = contact as Partial<ClinicContact>;
  return typeof patientName === 'string' && patientName.trim().length > 0 && patientName.length <= 100 && !/[\r\n]/.test(patientName)
    && typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function configured() {
  return !!process.env.CAL_API_KEY?.trim() && /^[1-9]\d*$/.test(process.env.CAL_EVENT_TYPE_ID?.trim() ?? '');
}

function digest(value: string) {
  const secret = process.env.NEXT_AGORA_APP_CERTIFICATE?.trim();
  if (!secret) throw new Error('Clinic identity signing is not configured.');
  return createHmac('sha256', secret).update('clinic-identity:' + value).digest('hex');
}

export function maskedEmail(email: string) {
  const [local, domain] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

function summary(contact: ClinicContact | undefined, identity: ClinicIdentityState | undefined, now: number): ClinicVerificationSummary {
  if (!configured()) return { status: 'unavailable' };
  if (!contact) return { status: 'unverified' };
  const email = normalizeClinicEmail(contact.email);
  const masked = maskedEmail(email);
  if (identity?.grant?.email === email && identity.grant.expiresAt > now) {
    return { status: 'verified', maskedEmail: masked, expiresAt: identity.grant.expiresAt };
  }
  if (identity?.challenge?.email === email && identity.challenge.ready && identity.challenge.expiresAt > now && identity.challenge.attempts < MAX_ATTEMPTS) {
    return { status: 'pending', maskedEmail: masked, expiresAt: identity.challenge.expiresAt };
  }
  return { status: 'unverified', maskedEmail: masked };
}

export async function setClinicIdentityContact(session: string, contact: ClinicContact) {
  if (!validClinicContact(contact)) throw new Error('Enter a name and valid email address.');
  const normalized = { patientName: contact.patientName.trim().replace(/\s+/g, ' '), email: normalizeClinicEmail(contact.email) };
  await withClinicState(session, state => {
    if (state.call.contact?.email !== normalized.email) {
      // Changing identity must never retain the previous caller's selection/grant.
      delete state.call.identity;
      delete state.call.replacementIdentity;
      delete state.call.slotChoice;
      state.call.availabilityRequest = (state.call.availabilityRequest ?? 0) + 1;
      delete state.call.cal;
    }
    state.call.contact = normalized;
  });
}

export function getClinicVerificationSummary(session: string, now = Date.now()) {
  return withClinicState(session, state => summary(state.call.contact, state.call.identity, now));
}

export function getVerifiedClinicEmail(session: string, now = Date.now()) {
  return withClinicState(session, state => {
    const grant = state.call.identity?.grant;
    const email = state.call.contact?.email;
    return configured() && email && grant?.email === normalizeClinicEmail(email) && grant.expiresAt > now ? grant.email : null;
  });
}

async function emailRate(email: string, kind: 'sends' | 'attempts', now: number) {
  return withClinicState('identity-rate:' + digest(email), state => {
    const identity = state.call.identity ??= {};
    const rate = !identity.rate || now - identity.rate.startedAt >= RATE_WINDOW_MS
      ? identity.rate = { startedAt: now, sends: 0, attempts: 0 } : identity.rate;
    const limit = kind === 'sends' ? MAX_SENDS_PER_EMAIL : MAX_ATTEMPTS_PER_EMAIL;
    if (rate[kind] >= limit) return Math.max(1, Math.ceil((rate.startedAt + RATE_WINDOW_MS - now) / 1000));
    rate[kind] += 1;
    return 0;
  });
}

async function consumeCode(email: string, code: string, now: number) {
  return withClinicState('identity-rate:' + digest(email), state => {
    const identity = state.call.identity ??= {};
    const codes = identity.usedCodes ??= {};
    for (const [key, expiry] of Object.entries(codes)) if (expiry <= now) delete codes[key];
    const key = digest(email + ':' + code);
    if (codes[key]) return false;
    codes[key] = now + RATE_WINDOW_MS;
    return true;
  });
}

async function calVerification(action: 'send-code' | 'verify-code', body: Record<string, unknown>) {
  // The public attendee verification endpoints do not need the organizer API key.
  // No /check shortcut: every new grant needs a successfully submitted code.
  const response = await fetch(API_ROOT + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Agora-clinic-demo/1.0' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(8000), cache: 'no-store', redirect: 'error',
  });
  if (response.status >= 500 || response.status === 429) throw new Error('Email verification is temporarily unavailable.');
  if (!response.ok) return null;
  const payload = await response.json() as { status?: string; data?: { sent?: boolean; verified?: boolean } };
  return payload.status === 'success' ? payload.data ?? null : null;
}

export async function handleClinicIdentityAction(
  session: string, action: 'request' | 'verify', code?: string, now = Date.now(), replacementEmail?: string,
): Promise<ClinicIdentityResult> {
  const contact = await withClinicState(session, state => state.call.contact);
  if (!configured()) return { status: 'unavailable', identity: { status: 'unavailable' } };
  if (!validClinicContact(contact)) return { status: 'contact_required', identity: { status: 'unverified' } };
  const email = normalizeClinicEmail(replacementEmail ?? contact.email);
  // A proposed address never authorizes access to the original address's appointments.
  const identityKey = replacementEmail === undefined ? 'identity' : 'replacementIdentity';
  if (!validClinicContact({ ...contact, email }) || (replacementEmail !== undefined && email === contact.email)) {
    return { status: 'contact_required', identity: { status: 'unverified' } };
  }
  const respond = async (status: ClinicIdentityResult['status'], retryAfterSeconds?: number) => ({
    status, retryAfterSeconds,
    identity: await withClinicState(session, state => summary({ ...contact, email }, state.call[identityKey], now)),
  });

  if (action === 'request') {
    const request = await withClinicState(session, state => {
      if (state.call.contact?.email !== contact.email) return { status: 'changed' } as const;
      const identity = state.call[identityKey] ??= {};
      if (identity.grant?.email === email && identity.grant.expiresAt > now) return { status: 'verified' } as const;
      const previous = identity.challenge;
      if (previous && now - previous.requestedAt < RESEND_MS) {
        return { status: 'wait', seconds: Math.max(1, Math.ceil((previous.requestedAt + RESEND_MS - now) / 1000)) } as const;
      }
      const id = randomUUID();
      identity.challenge = { id, email, requestedAt: now, expiresAt: now + CHALLENGE_MS, attempts: 0, ready: false, verifying: false };
      delete identity.grant;
      return { status: 'send', id } as const;
    });
    if (request.status === 'verified') return respond('verified');
    if (request.status === 'wait') return respond('rate_limited', request.seconds);
    if (request.status !== 'send') return respond('contact_required');
    const wait = await emailRate(email, 'sends', now);
    if (wait) return respond('rate_limited', wait);
    let sent = false;
    try {
      sent = (await calVerification('send-code', { email, eventTypeId: Number(process.env.CAL_EVENT_TYPE_ID), language: 'en', isVerifyingEmail: true }))?.sent === true;
    } catch { /* Never include provider errors, contact details or codes in logs. */ }
    const ready = await withClinicState(session, state => {
      const challenge = state.call[identityKey]?.challenge;
      if (state.call.contact?.email !== contact.email || challenge?.id !== request.id) return false;
      challenge.ready = sent;
      return sent;
    });
    return respond(ready ? 'verification_sent' : 'unavailable');
  }

  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return respond('invalid_code');
  const challenge = await withClinicState(session, state => {
    const current = state.call[identityKey]?.challenge;
    if (state.call.contact?.email !== contact.email || !current?.ready || current.email !== email || current.expiresAt <= now || current.attempts >= MAX_ATTEMPTS || current.verifying) return null;
    current.attempts += 1;
    current.verifying = true;
    return { ...current };
  });
  if (!challenge) return respond('invalid_code');
  const wait = await emailRate(email, 'attempts', now);
  let verified = false;
  let reused = false;
  let unavailable = false;
  if (!wait) {
    try {
      verified = (await calVerification('verify-code', { email, code }))?.verified === true;
    } catch { unavailable = true; }
  }
  if (verified) {
    verified = await consumeCode(email, code, now);
    reused = !verified;
  }
  const granted = await withClinicState(session, state => {
    const identity = state.call[identityKey];
    const current = identity?.challenge;
    if (!identity || current?.id !== challenge.id || state.call.contact?.email !== contact.email || current.expiresAt <= Date.now()) return false;
    current.verifying = false;
    if (!verified) return false;
    identity.grant = { email, expiresAt: now + GRANT_MS };
    delete identity.challenge;
    return true;
  });
  return respond(granted ? 'verified' : wait ? 'rate_limited' : reused ? 'code_already_used' : unavailable ? 'unavailable' : 'invalid_code', wait || (reused ? 900 : undefined));
}
