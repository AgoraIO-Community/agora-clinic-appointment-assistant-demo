import { NextRequest, NextResponse } from 'next/server';
import { getClinicSession } from '@/lib/clinic-session';
import { handleClinicIdentityAction } from '@/lib/clinic-identity';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const respond = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  const session = getClinicSession(request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '');
  if (!session) return respond({ error: 'The session has expired.' }, 401);
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return respond({ error: 'Invalid request.' }, 400);
  const { action, code, purpose, newEmail } = body as Record<string, unknown>;
  if (purpose === 'change_email' && (typeof newEmail !== 'string' || !newEmail.trim())) {
    return respond({ error: 'Enter the new email address.' }, 400);
  }
  if (action !== 'request' && action !== 'verify') return respond({ error: 'Unknown action.' }, 400);
  if (action === 'verify' && (typeof code !== 'string' || !/^\d{6}$/.test(code))) return respond({ error: 'Enter the six-digit email code.' }, 400);
  try {
    return respond(await handleClinicIdentityAction(session, action, typeof code === 'string' ? code : undefined,
      Date.now(), purpose === 'change_email' ? String(newEmail) : undefined));
  } catch {
    return respond({ status: 'unavailable', identity: { status: 'unavailable' } }, 503);
  }
}
