import { channelCode } from '@/scripts/integration-attribution.mjs';
import { readFile } from 'node:fs/promises';
import { NextRequest, NextResponse } from 'next/server';
import { RtcTokenBuilder, RtcRole } from 'agora-token';
import { TOKEN_LIFETIME_SECONDS } from '@/lib/agora';

async function generateChannelName(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const recorded = await readFile('.agora-demo-install-time', 'utf8').catch(() => '');
  const installedAt = recorded.trim();
  const timestampSeconds = /^[1-9]\d{9}$/.test(installedAt) && Number(installedAt) <= now
    ? installedAt
    : now;
  const random = Math.random().toString(36).substring(2, 8);
  const code = await channelCode();
  return `top10-clinic-appointment-${timestampSeconds}-${code ? code + '-' : ''}${random}`;
}

export async function GET(request: NextRequest) {
  // console.log('Generating Agora token...');
  const APP_ID = process.env.NEXT_PUBLIC_AGORA_APP_ID;
  const APP_CERTIFICATE = process.env.NEXT_AGORA_APP_CERTIFICATE;

  if (!APP_ID || !APP_CERTIFICATE) {
    return NextResponse.json(
      { error: 'Agora credentials are not set' },
      { status: 500 },
    );
  }

  const { searchParams } = new URL(request.url);
  const uidStr = searchParams.get('uid');
  const parsedUid = uidStr ? parseInt(uidStr, 10) : Number.NaN;
  const uid = Number.isNaN(parsedUid) || parsedUid <= 0
    ? Math.floor(Math.random() * 9_999_000) + 1000
    : parsedUid;
  const channelName = searchParams.get('channel') || await generateChannelName();

  try {
    // console.log('Building RTC+RTM token: uid =', uid, 'channel =', channelName);
    const token = RtcTokenBuilder.buildTokenWithRtm(
      APP_ID,
      APP_CERTIFICATE,
      channelName,
      uid.toString(),
      RtcRole.PUBLISHER,
      TOKEN_LIFETIME_SECONDS,
      TOKEN_LIFETIME_SECONDS,
    );
    // console.log('Token generated successfully (RTC + RTM)');

    return NextResponse.json({
      token,
      uid: uid.toString(),
      channel: channelName,
    });
  } catch (error) {
    console.error('Error generating Agora token:', error);
    return NextResponse.json(
      {
        error: 'Failed to generate Agora token',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}
