import { NextResponse } from 'next/server';
import { clinicProvider, calConfig } from '@/lib/cal-provider';
import { clinicRtmEnabled } from '@/lib/clinic-events';
export const dynamic = 'force-dynamic';
export async function GET() {
  try {
    const provider = clinicProvider();
    if (provider === 'cal') calConfig();
    return NextResponse.json({ provider, bookingEnabled: Boolean(process.env.CLINIC_TOOL_BASE_URL) && (!process.env.VERCEL_ENV || Boolean(process.env.REDIS_URL)), contactRequired: provider === 'cal', verificationMode: provider === 'cal' ? 'cal_email' : 'unavailable', rtmUpdates: clinicRtmEnabled() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'The calendar integration is not configured. Check the server settings.' }, { status: 503 });
  }
}
