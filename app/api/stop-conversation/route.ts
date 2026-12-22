import { NextResponse } from 'next/server';
import { AgoraClient, V3Error } from 'agora-agents';
import { ConvoAITokenBuilder } from 'agora-token';
import { TOKEN_LIFETIME_SECONDS } from '@/lib/agora';
import { StopConversationRequest } from '@/types/conversation';

function isSessionAlreadyStoppingOrStopped(error: unknown): boolean {
  if (!(error instanceof V3Error)) return false;
  // 404 TaskNotFound: the session is gone. Any other 404 (for example an unknown project) is a real failure.
  if (error.statusCode === 404) return !error.reason || error.reason === 'TaskNotFound';
  // 409 TaskNotRunning / TaskConflict: the session already stopped or is stopping.
  return (
    error.statusCode === 409 &&
    (error.reason === 'TaskNotRunning' || error.reason === 'TaskConflict')
  );
}

export async function POST(request: Request) {
  try {
    const body: StopConversationRequest = await request.json();
    const { agent_id } = body;

    if (!agent_id) {
      return NextResponse.json(
        { error: 'agent_id is required' },
        { status: 400 },
      );
    }

    const appId = process.env.NEXT_PUBLIC_AGORA_APP_ID;
    const appCertificate = process.env.NEXT_AGORA_APP_CERTIFICATE;
    if (!appId || !appCertificate) {
      throw new Error(
        'Missing Agora configuration. Set NEXT_PUBLIC_AGORA_APP_ID and NEXT_AGORA_APP_CERTIFICATE.',
      );
    }

    const client = new AgoraClient({
      appId,
      appCertificate,
      authToken: ConvoAITokenBuilder.buildToken(
        appId, appCertificate, 'stop', '0',
        TOKEN_LIFETIME_SECONDS, TOKEN_LIFETIME_SECONDS,
      ),
    });
    try {
      // agent_id carries the v3 session ID returned by /api/invite-agent.
      await client.sessions.stop({ agentSessionId: agent_id });
    } catch (error) {
      if (isSessionAlreadyStoppingOrStopped(error)) {
        // Treat stop as idempotent: agent is already exiting (or gone).
        return NextResponse.json({ success: true, state: 'already-stopping' });
      }
      throw error;
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error stopping conversation:', error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Failed to stop conversation',
      },
      { status: 500 },
    );
  }
}
