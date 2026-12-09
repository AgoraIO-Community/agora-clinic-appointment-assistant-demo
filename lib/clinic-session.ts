import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { SESSION_MS } from './clinic-store';

function signature(value: string) {
  const secret = process.env.NEXT_AGORA_APP_CERTIFICATE?.trim();
  if (!secret) throw new Error('Missing required environment variable: NEXT_AGORA_APP_CERTIFICATE');
  return createHmac('sha256', secret).update('clinic-booking:' + value).digest('hex');
}

export function createClinicSession() {
  const value = randomUUID() + '.' + (Date.now() + SESSION_MS);
  return value + '.' + signature(value);
}

export function getClinicSession(token: string) {
  const [id, expires, hash, extra] = token.split('.');
  if (extra !== undefined || !id || !expires || !hash || !/^[a-f0-9]{64}$/.test(hash) || Number(expires) <= Date.now()) return null;
  const expected = Buffer.from(signature(id + '.' + expires), 'hex');
  return timingSafeEqual(expected, Buffer.from(hash, 'hex')) ? id : null;
}
