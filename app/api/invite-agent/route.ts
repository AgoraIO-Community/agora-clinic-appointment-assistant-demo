import { getClinicContactErrors } from '@/lib/clinic-intake';
import { randomInt } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  AgoraClient,
  Agent,
  DeepgramSTT,
  MiniMaxTTS,
  OpenAI,
} from 'agora-agents';
import { ConvoAITokenBuilder } from 'agora-token';
import { ClientStartRequest, AgentResponse } from '@/types/conversation';
import { TOKEN_LIFETIME_SECONDS } from '@/lib/agora';
import { RUNTIME_PROFILE } from '@/lib/runtime-profile';
import { getScenarioConfig, getScenarioPrompt } from '@/lib/agent-config';
import { getAgentToolServerUrl, getScenarioTools } from '@/lib/agent-tools';
import { createClinicSession, getClinicSession } from '@/lib/clinic-session';
import { calConfig } from '@/lib/cal-provider';
import { setClinicIdentityContact } from '@/lib/clinic-identity';
import { bindClinicChannel, clinicRtmEnabled } from '@/lib/clinic-events';

const MAX_CONVERSATION_HISTORY = 50;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export async function POST(request: NextRequest) {
  try {
    // --- 1. Parse request ---

    const body: ClientStartRequest = await request.json();
    const { requester_id, channel_name } = body;

    // Validate required env vars on first request so misconfiguration surfaces
    // with a clear error message rather than a silent failure.
    const appId = requireEnv('NEXT_PUBLIC_AGORA_APP_ID');
    const appCertificate = requireEnv('NEXT_AGORA_APP_CERTIFICATE');

    if (!channel_name || !requester_id) {
      return NextResponse.json(
        { error: 'channel_name and requester_id are required' },
        { status: 400 },
      );
    }

    // --- 2. Build and start the agent ---

    // AgoraClient authenticates API calls to the Agora Conversational AI v3 API
    // (https://agents.api.agora.io by default).
    const scenario = getScenarioConfig();
    calConfig();
    const contactErrors = body.clinicContact ? getClinicContactErrors(body.clinicContact) : undefined;
    if (contactErrors) {
      return NextResponse.json({ error: contactErrors.patientName ?? contactErrors.email }, { status: 400 });
    }
    const clinicSession = createClinicSession();
    const clinicSessionId = getClinicSession(clinicSession)!;
    let scenarioTools = getScenarioTools(getAgentToolServerUrl(), clinicSession);
    let bookingUnavailableReason: string | undefined;
    if (scenarioTools.length) {
      try {
        await bindClinicChannel(clinicSessionId, channel_name);
        if (body.clinicContact) await setClinicIdentityContact(clinicSessionId, body.clinicContact);
      } catch {
        // Preserve general voice assistance when the optional booking store is unavailable.
        scenarioTools = [];
        bookingUnavailableReason = 'The appointment service is unavailable. General clinic questions are still available.';
      }
    }
    const bookingEnabled = scenarioTools.length > 0;

    // RTM identities span channels under one App ID. Browser UIDs are below 10,000,000.
    let agentUid: string;
    do {
      agentUid = String(randomInt(10_000_000, 0x8000_0000));
    } while (Number(agentUid) === Number(requester_id));

    // The explicit builder avoids the SDK 2.14 / agora-token 2.0.7
    // positional-argument mismatch that otherwise creates a one-second token.
    const token = ConvoAITokenBuilder.buildToken(
      appId, appCertificate, channel_name, agentUid,
      TOKEN_LIFETIME_SECONDS, TOKEN_LIFETIME_SECONDS,
    );
    const client = new AgoraClient({
      appId,
      appCertificate,
      authToken: token,
    });

    // Pipeline: Deepgram (reseller) STT → OpenAI (reseller) LLM → MiniMax (reseller) TTS.
    // Omit vendor API keys for supported models — AgentKit infers reseller presets on start (see Agora Console / billing).
    const agent = new Agent({
      client,
      instructions: getScenarioPrompt(scenario.id, bookingEnabled, body.clinicContact?.patientName),
      greeting: scenario.greeting,
      // VAD controls how the agent detects the start and end of a user's turn.
      turnDetection: {
        speechThreshold: 0.5,
        // interruptDurationMs: ms of speech before interruption triggers
        // prefixPaddingMs: audio captured before speech is detected
        startOfSpeech: { type: 'vad', interruptDurationMs: 160, prefixPaddingMs: 300 },
        // silenceDurationMs: ms of silence before the turn ends
        endOfSpeech: { type: 'vad', silenceDurationMs: 480 },
      },
      // v3 sessions always deliver transcripts, state, metrics and errors over RTM,
      // and enable tools whenever the LLM defines them.
    })
      .withStt(
        new DeepgramSTT({
          model: RUNTIME_PROFILE.recognition.model,
          language: RUNTIME_PROFILE.recognition.language,
        }),
        // BYOK: uncomment the following block and set NEXT_DEEPGRAM_API_KEY
        // new DeepgramSTT({
        //   apiKey: requireEnv('NEXT_DEEPGRAM_API_KEY'),
        //   model: 'nova-3',
        //   language: 'en',
        // }),
      )
      .withLlm(
        new OpenAI({
          model: RUNTIME_PROFILE.reasoning.model,
          failureMessage: 'Please wait a moment.',
          maxHistory: MAX_CONVERSATION_HISTORY,
          tools: scenarioTools.length > 0 ? scenarioTools : undefined,
          params: {
            max_tokens: 1024,
            temperature: 0.2,
            top_p: 0.9,
          },
        }),
        // BYOK: uncomment the following block and set NEXT_LLM_API_KEY and NEXT_LLM_URL
        // new OpenAI({
        //   apiKey: requireEnv('NEXT_LLM_API_KEY'),
        //   url: requireEnv('NEXT_LLM_URL'),
        //   model: 'gpt-4o-mini',
        //   failureMessage: 'Please wait a moment.',
        //   maxHistory: MAX_CONVERSATION_HISTORY,
        //   maxTokens: 1024,
        //   temperature: 0.7,
        //   topP: 0.9,
        // }),
      )
      .withTts(
        new MiniMaxTTS({
          model: RUNTIME_PROFILE.synthesis.model,
          voiceId: RUNTIME_PROFILE.synthesis.voice,
        }),
        // BYOK — ElevenLabs (set NEXT_ELEVENLABS_API_KEY; optional NEXT_ELEVENLABS_VOICE_ID)
        // new (await import('agora-agents')).ElevenLabsTTS({
        //   key: requireEnv('NEXT_ELEVENLABS_API_KEY'),
        //   modelId: 'eleven_flash_v2_5',
        //   voiceId: process.env.NEXT_ELEVENLABS_VOICE_ID ?? 'pNInz6obpgDQGcFmaJgB',
        //   sampleRate: 24000,
        // }),
      );

    // remoteUids restricts the agent to only process audio from this user
    const session = agent.createSession({
      channel: channel_name,
      token,
      agentUid,
      remoteUids: [requester_id],
      idleTimeout: 30,
      // Hard stop that matches the agent token lifetime (seconds).
      maxDuration: TOKEN_LIFETIME_SECONDS,
      audioScenario: 'chorus', // web client → ultra-low-latency chorus profile
      debug: false, // enable debug to show restful API calls in the console
    });

    // start() returns the v3 session ID, which the stop route needs.
    const agentId = await session.start();

    return NextResponse.json({
      agent_id: agentId,
      agent_uid: agentUid,
      create_ts: Math.floor(Date.now() / 1000),
      state: 'RUNNING',
      clinicSession: bookingEnabled ? clinicSession : undefined,
      bookingEnabled,
      clinicProvider: 'cal',
      rtmUpdates: bookingEnabled && clinicRtmEnabled(),
      bookingUnavailableReason,
    } as AgentResponse);
  } catch (error) {
    console.error('Error starting conversation:', error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Failed to start conversation',
      },
      { status: 500 },
    );
  }
}
