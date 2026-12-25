import { NextResponse } from 'next/server';
import { calConfig } from '@/lib/cal-provider';
import { clinicRtmEnabled } from '@/lib/clinic-events';
import { getAgentToolServerUrl } from '@/lib/agent-tools';
export const dynamic = 'force-dynamic';
export async function GET() {
  try {
    calConfig();
    return NextResponse.json({ provider: 'cal', bookingEnabled: Boolean(getAgentToolServerUrl()) && (!process.env.VERCEL_ENV || Boolean(process.env.REDIS_URL)), contactRequired: false, verificationMode: 'cal_email', rtmUpdates: clinicRtmEnabled() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'The calendar integration is not configured. Check the server settings.' }, { status: 503 });
  }
}
