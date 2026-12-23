'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import AgoraRTC, {
  useRTCClient,
  useLocalMicrophoneTrack,
  useRemoteUsers,
  useClientEvent,
  useJoin,
  usePublish,
  RemoteUser,
  UID,
} from 'agora-rtc-react';
import {
  AgoraVoiceAI,
  AgoraVoiceAIEvents,
  AgentState,
  MessageSalStatus,
  TranscriptHelperMode,
  type TranscriptHelperItem,
  type UserTranscription,
  type AgentTranscription,
} from 'agora-agent-client-toolkit';
import { VoiceDock } from './agent-ui/voice-dock';
import type { VoiceState } from './status';
import {
  normalizeTimestampMs,
  normalizeTranscript,
} from '@/lib/conversation';
import { MicrophoneSelector } from './MicrophoneSelector';
import {
  getConversationIssueSeverity,
  type ConnectionIssue,
} from './ConversationErrorCard';
import { ConnectionStatusPanel } from './ConnectionStatusPanel';
import { QuickstartConversationLayout } from './QuickstartConversationLayout';
import { mapSignalState, type MicrophoneState } from '@/lib/agent-signal';
import {
  appendInspectionEvent,
  normalizeSdkTurn,
  parseRawTurn,
  upsertTurn,
  validModuleMetric,
  type InspectionEvent,
  type ModuleMetric,
  type TurnMeasurement,
} from '@/lib/inspection';
import { ClinicCaptions } from './ClinicCaptions';
import { clinicRequest } from '@/lib/clinic-client';
import { clinicVoicePreferences } from '@/lib/clinic-preferences';
import { clinicBookingReply, clinicCaptionTurns } from './clinic-caption-turn';
import type { ConversationComponentProps } from '@/types/conversation';

// Cap the displayed issues list to avoid overwhelming the UI during a cascade of errors.
const MAX_CONNECTION_ISSUES = 6;

type AgoraRtcWithParameters = typeof AgoraRTC & {
  setParameter?: (key: string, value: unknown) => void;
};

// Payload shape for signaling-level errors forwarded by the agent over RTM.
// The `module` field identifies which backend subsystem (LLM / ASR / TTS) raised the error.
type RtmMessageErrorPayload = {
  object: 'message.error';
  module?: string;
  code?: number;
  message?: string;
  send_ts?: number;
};

// Payload shape for SAL (Session Abstraction Layer) registration status messages.
// VP_REGISTER_FAIL and VP_REGISTER_DUPLICATE indicate RTM channel subscription problems.
type RtmSalStatusPayload = {
  object: 'message.sal_status';
  status?: string;
  timestamp?: number;
};

// Type guard for RTM signaling-level error payloads (object: 'message.error').
function isRtmMessageErrorPayload(
  value: unknown,
): value is RtmMessageErrorPayload {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as { object?: unknown }).object === 'message.error'
  );
}

// Type guard for RTM SAL status payloads (object: 'message.sal_status').
function isRtmSalStatusPayload(value: unknown): value is RtmSalStatusPayload {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as { object?: unknown }).object === 'message.sal_status'
  );
}

export default function ConversationComponent({
  agoraData,
  rtmClient,
  onTokenWillExpire,
  onEndConversation,
  onBuild,
  ending = false,
  sessionTimeRemaining = 600,
  startupError,
  feedback,
  clinicReceipt,
  bookingReviewId,
  onClinicRefresh,
  clinicSession,
  onActivityChange,
  onInspectionChange,
  onSpeechPromptChange,
}: ConversationComponentProps) {
  const client = useRTCClient();
  const remoteUsers = useRemoteUsers();
  const [isEnabled, setIsEnabled] = useState(true);
  const [conversationOpen, setConversationOpen] = useState(true);
  const [micPending, setMicPending] = useState(false);
  const [isAgentConnected, setIsAgentConnected] = useState(false);
  const [isConnectionDetailsOpen, setIsConnectionDetailsOpen] = useState(false);

  // Tracks granular RTC connection state for the status dot.
  // Agora states: DISCONNECTED | CONNECTING | CONNECTED | DISCONNECTING | RECONNECTING
  const [connectionState, setConnectionState] = useState<string>('CONNECTING');
  const agentUID = agoraData.agentUid ?? '';
  const [joinedUID, setJoinedUID] = useState<UID>(0);

  // Transcript + agent state — managed with AgoraVoiceAI (see effect below).
  const [rawTranscript, setRawTranscript] = useState<
    TranscriptHelperItem<Partial<UserTranscription | AgentTranscription>>[]
  >([]);
  const [agentState, setAgentState] = useState<AgentState | null>(null);
  const [agentMetrics, setAgentMetrics] = useState<ModuleMetric[]>([]);
  const [turns, setTurns] = useState<TurnMeasurement[]>([]);
  const [events, setEvents] = useState<InspectionEvent[]>([]);
  const [interruptions, setInterruptions] = useState(0);
  const [interruptedTurns, setInterruptedTurns] = useState<Set<number>>(() => new Set());
  const seenInterruptions = useRef(new Set<string>());
  const pushEvent = useCallback(
    (
      kind: InspectionEvent['kind'],
      label: string,
      detail?: string,
      id?: string,
    ) => {
      const time = Date.now();
      setEvents((previous) =>
        appendInspectionEvent(previous, {
          id: id ?? `${kind}-${time}-${label}`,
          time,
          kind,
          label,
          detail,
        }),
      );
    },
    [],
  );
  const recordTurn = useCallback(
    (turn: TurnMeasurement) => {
      setTurns((previous) => upsertTurn(previous, turn));
      pushEvent(
        'turn',
        `Turn ${turn.turnId} finished`,
        'Completed-turn metrics received.',
        `turn-${turn.agentId}-${turn.turnId}`,
      );
    },
    [pushEvent],
  );
  const [connectionIssues, setConnectionIssues] = useState<ConnectionIssue[]>(
    [],
  );
  const addConnectionIssue = useCallback((issue: ConnectionIssue) => {
    setConnectionIssues((prev) => {
      const isDuplicate = prev.some(
        (x) =>
          x.agentUserId === issue.agentUserId &&
          x.code === issue.code &&
          x.message === issue.message &&
          Math.abs(x.timestamp - issue.timestamp) < 1500,
      );
      if (isDuplicate) return prev;
      return [issue, ...prev].slice(0, MAX_CONNECTION_ISSUES);
    });
  }, []);

  useEffect(() => {
    if (!startupError) return;
    addConnectionIssue({
      id: 'agent-start-failed',
      source: 'rtm-signaling',
      agentUserId: agentUID,
      code: 'AGENT_START_FAILED',
      message: startupError,
      timestamp: Date.now(),
    });
  }, [startupError, agentUID, addConnectionIssue]);

  // Auto-open details panel as soon as a new issue is recorded.
  useEffect(() => {
    if (connectionIssues.length > 0) {
      setIsConnectionDetailsOpen(true);
    }
  }, [connectionIssues.length]);

  // StrictMode guard: delay `useJoin`'s ready flag until after the fake-unmount
  // cycle completes. React StrictMode fires cleanup synchronously before any
  // setTimeout callback, so the first (fake) mount's timeout is always cancelled.
  // Only the real second mount's timeout fires, meaning useJoin joins exactly once.
  const [isReady, setIsReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const id = setTimeout(() => {
      if (!cancelled) setIsReady(true);
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(id);
      setIsReady(false);
    };
  }, []);

  const { isConnected: joinSuccess } = useJoin(
    {
      appid: process.env.NEXT_PUBLIC_AGORA_APP_ID!,
      channel: agoraData.channel,
      token: agoraData.token,
      uid: parseInt(agoraData.uid, 10),
    },
    isReady,
  );

  // Create mic track only after the StrictMode fake-unmount cycle completes (isReady).
  // Passing `true` here creates two tracks in StrictMode — the first publishes, then
  // StrictMode cleanup closes it and the second takes over, causing a ~3s audio gap.
  // isReady uses the same setTimeout(fn,0) pattern as useJoin: StrictMode cleanup fires
  // synchronously before the timeout, so only the real second mount's timer fires.
  // Do NOT pass `isEnabled` — that ties track lifetime to mute state and breaks the Web Audio
  // track lifecycle. Mute uses track.setEnabled() only.
  const { localMicrophoneTrack, error: microphoneError } =
    useLocalMicrophoneTrack(isReady);
  const microphoneState: MicrophoneState = microphoneError
    ? 'unavailable'
    : !localMicrophoneTrack
      ? 'waiting'
      : isEnabled
        ? 'on'
        : 'muted';
  useEffect(() => {
    if (!microphoneError) return;
    addConnectionIssue({
      id: `microphone-${Date.now()}`,
      source: 'rtc',
      agentUserId: agentUID,
      code: 'MICROPHONE_UNAVAILABLE',
      message:
        'Microphone unavailable. Allow microphone access in your browser, then end this session and start again.',
      timestamp: Date.now(),
    });
  }, [microphoneError, addConnectionIssue, agentUID]);

  // ENABLE_AUDIO_PTS is a module-level SDK parameter (not on the client instance).
  // It must be set before publishing audio for transcript timing to be accurate.
  useEffect(() => {
    if (!client) return;
    try {
      (AgoraRTC as AgoraRtcWithParameters).setParameter?.(
        'ENABLE_AUDIO_PTS',
        true,
      );
    } catch (error) {
      console.warn('Could not set ENABLE_AUDIO_PTS:', error);
    }
  }, [client]);

  // Track the auto-assigned RTC UID for token renewal and agent invite.
  useEffect(() => {
    if (joinSuccess && client) {
      const uid = client.uid;
      if (uid !== null && uid !== undefined) {
        setJoinedUID(uid);
      }
    }
  }, [joinSuccess, client]);

  // Initialize AgoraVoiceAI once the channel is joined.
  //
  // Gating on `isReady && joinSuccess` is critical for StrictMode safety:
  //   - `isReady` ensures we are past the initial fake-unmount cycle, so this
  //     effect only runs on the real mount (not the discarded fake one).
  //   - Once `isReady` is true, React does NOT double-invoke this effect for
  //     subsequent state changes (`joinSuccess` becoming true). That means
  //     AgoraVoiceAI.init() is called exactly once.
  useEffect(() => {
    if (!isReady || !joinSuccess) return;

    let cancelled = false;

    (async () => {
      try {
        const ai = await AgoraVoiceAI.init({
          rtcEngine: client,
          rtmEngine: rtmClient,
          renderMode: TranscriptHelperMode.TEXT,
          enableLog: true,
        });

        if (cancelled) {
          try {
            if (AgoraVoiceAI.getInstance() === ai) {
              // Tear down only the instance created by this effect run.
              ai.unsubscribe();
              ai.destroy();
            }
          } catch {}
          return;
        }

        ai.on(AgoraVoiceAIEvents.TRANSCRIPT_UPDATED, (t) => {
          setRawTranscript([...t]);
        });
        // Agent state drives the visualizer, independent of RTC audio presence.
        ai.on(AgoraVoiceAIEvents.AGENT_STATE_CHANGED, (_, event) => {
          setAgentState(event.state);
          pushEvent(
            'state',
            `Agent ${event.state}`,
            event.reason,
            `state-${event.turnID}-${event.state}-${event.timestamp}`,
          );
        });
        ai.on(AgoraVoiceAIEvents.AGENT_METRICS, (_, metrics) => {
          const metric = validModuleMetric(metrics);
          if (metric) setAgentMetrics((prev) => [...prev, metric].slice(-200));
        });
        ai.on(AgoraVoiceAIEvents.AGENT_TURN_FINISHED, (_, turn) =>
          recordTurn(normalizeSdkTurn(turn)),
        );
        ai.on(AgoraVoiceAIEvents.AGENT_INTERRUPTED, (agentUserId, event) => {
          const id = `interrupt-${agentUserId}-${event.turnID}-${event.timestamp}`;
          if (seenInterruptions.current.has(id)) return;
          seenInterruptions.current.add(id);
          setInterruptions((previous) => previous + 1);
          setInterruptedTurns(previous => new Set(previous).add(event.turnID));
          pushEvent(
            'interruption',
            `Turn ${event.turnID} interrupted`,
            undefined,
            id,
          );
        });
        ai.on(AgoraVoiceAIEvents.MESSAGE_ERROR, (agentUserId, error) => {
          addConnectionIssue({
            id: `${Date.now()}-${agentUserId}-message-error-${error.code}`,
            source: 'rtm',
            agentUserId,
            code: error.code,
            message: error.message,
            timestamp: normalizeTimestampMs(error.timestamp),
          });
        });
        // SAL status: capture raw RTM messages so message.sal_status surfaces even if higher-level events don't.
        ai.on(
          AgoraVoiceAIEvents.MESSAGE_SAL_STATUS,
          (agentUserId, salStatus) => {
            if (
              salStatus.status === MessageSalStatus.VP_REGISTER_FAIL ||
              salStatus.status === MessageSalStatus.VP_REGISTER_DUPLICATE
            ) {
              addConnectionIssue({
                id: `${Date.now()}-${agentUserId}-sal-${salStatus.status}`,
                source: 'rtm',
                agentUserId,
                code: salStatus.status,
                message: `SAL status: ${salStatus.status}`,
                timestamp: normalizeTimestampMs(salStatus.timestamp),
              });
            }
          },
        );
        // Agent error: capture raw RTM messages so message.error surfaces even if higher-level events don't.
        ai.on(AgoraVoiceAIEvents.AGENT_ERROR, (agentUserId, error) => {
          addConnectionIssue({
            id: `${Date.now()}-${agentUserId}-agent-error-${error.code}`,
            source: 'agent',
            agentUserId,
            code: error.code,
            message: `${error.type}: ${error.message}`,
            timestamp: normalizeTimestampMs(error.timestamp),
          });
        });
        // subscribeMessage binds the toolkit to both RTC stream messages and RTM payloads.
        ai.subscribeMessage(agoraData.channel);
      } catch (error) {
        if (!cancelled) {
          console.error('[AgoraVoiceAI] init failed:', error);
          addConnectionIssue({
            id: 'toolkit-initialization',
            source: 'agent',
            agentUserId: agentUID,
            code: 'TOOLKIT_INIT_FAILED',
            message:
              'Could not initialize session events. End this session and try again.',
            timestamp: Date.now(),
          });
        }
      }
    })();

    return () => {
      cancelled = true;
      try {
        const ai = AgoraVoiceAI.getInstance();
        if (ai) {
          ai.unsubscribe();
          ai.destroy();
        }
      } catch {}
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady, joinSuccess]);

  // Raw RTM parsing is kept as a fallback for signaling-level errors and SAL status.
  useEffect(() => {
    const handleRtmMessage = (event: {
      message: string | Uint8Array;
      publisher: string;
    }) => {
      const payloadText =
        typeof event.message === 'string'
          ? event.message
          : new TextDecoder().decode(event.message);

      let parsed: unknown;
      try {
        parsed = JSON.parse(payloadText);
      } catch {
        return;
      }

      const turn = parseRawTurn(parsed);
      if (turn) {
        recordTurn(turn);
        return;
      }

      if (isRtmMessageErrorPayload(parsed)) {
        const p = parsed;
        addConnectionIssue({
          id: `${Date.now()}-${event.publisher}-rtm-msg-error-${p.code ?? 'unknown'}`,
          source: 'rtm-signaling',
          agentUserId: event.publisher,
          code: p.code ?? 'unknown',
          message: `${p.module ?? 'unknown'}: ${p.message ?? 'Unknown signaling error'}`,
          timestamp: normalizeTimestampMs(p.send_ts ?? Date.now()),
        });
        return;
      }

      if (isRtmSalStatusPayload(parsed)) {
        const p = parsed;
        if (
          p.status === 'VP_REGISTER_FAIL' ||
          p.status === 'VP_REGISTER_DUPLICATE'
        ) {
          addConnectionIssue({
            id: `${Date.now()}-${event.publisher}-rtm-sal-${p.status}`,
            source: 'rtm-signaling',
            agentUserId: event.publisher,
            code: p.status,
            message: `SAL status: ${p.status}`,
            timestamp: normalizeTimestampMs(p.timestamp ?? Date.now()),
          });
        }
      }
    };

    rtmClient.addEventListener('message', handleRtmMessage);
    return () => {
      rtmClient.removeEventListener('message', handleRtmMessage);
    };
  }, [rtmClient, addConnectionIssue, recordTurn]);

  // The toolkit uses uid="0" for local user speech — remap to actual RTC UID
  // so the transcript panel renders user messages on the correct side.
  // Also normalize punctuation spacing for display when upstream text arrives compacted.
  const transcript = useMemo(() => {
    return normalizeTranscript(rawTranscript, String(client.uid), agentUID);
  }, [rawTranscript, client.uid, agentUID]);

  const captionTurns = useMemo(() => clinicCaptionTurns(transcript, agentUID, interruptedTurns), [transcript, agentUID, interruptedTurns]);

  const speechPromptTranscript = useMemo(() => {
    const latest = captionTurns.at(-1);
    const latestAgent = captionTurns.findLast(item => item.role === 'agent');
    const agentTurnFinished = !!latestAgent?.final && !latestAgent.interrupted;
    return {
      agentQuestion: agentTurnFinished ? latestAgent.text : undefined,
      agentTurnId: agentTurnFinished ? latestAgent.turnId : undefined,
      agentTurnFinished,
      userSpeaking: Boolean(latest && latest.role === 'user' && latest.streaming),
    };
  }, [captionTurns]);
  useEffect(() => {
    onSpeechPromptChange?.(speechPromptTranscript);
  }, [onSpeechPromptChange, speechPromptTranscript]);

  // A completed agent turn may have prepared a review even without RTM notifications.
  const lastTurn = captionTurns.at(-1);
  const finishedTurn = lastTurn && (lastTurn.final || lastTurn.interrupted) ? lastTurn.id : undefined;
  useEffect(() => {
    if (clinicSession && finishedTurn) onClinicRefresh?.();
  }, [clinicSession, finishedTurn, onClinicRefresh]);

  const lastPreferenceTurn = useRef(-1);
  useEffect(() => {
    if (!clinicSession) return;
    const turn = captionTurns.findLast(item => item.uid === String(client.uid) && item.final && !item.interrupted);
    if (!turn || turn.turnId <= lastPreferenceTurn.current) return;
    lastPreferenceTurn.current = turn.turnId;
    const facts = clinicVoicePreferences(turn.turnId, turn.text);
    void clinicRequest<{ reviewChanged: boolean }>({ action: 'voice_preferences', ...facts }, clinicSession).then(result => {
      // The turn-end snapshot may have arrived before the correction.
      if (result.reviewChanged) onClinicRefresh?.();
    }).catch(() => {
      // Missing evidence leaves the caller free to select an offered start on screen.
    });
  }, [captionTurns, client.uid, clinicSession, onClinicRefresh]);

  const reportedReply = useRef('');
  useEffect(() => {
    if (!clinicSession || !bookingReviewId) return;
    const reply = clinicBookingReply(captionTurns, String(client.uid));
    if (!reply) return;
    const key = bookingReviewId + ':' + reply.turnId + ':' + reply.readBack;
    if (reportedReply.current === key) return;
    reportedReply.current = key;
    void clinicRequest({ action: 'booking_reply', reviewId: bookingReviewId, submit: true, ...reply }, clinicSession).then(() => onClinicRefresh?.()).catch(() => {
      // The server will ask for the review again if the reply did not arrive.
      if (reportedReply.current === key) reportedReply.current = '';
    });
  }, [captionTurns, client.uid, clinicSession, bookingReviewId, onClinicRefresh]);

  // Publish local mic once the track exists; usePublish waits for RTC connection.
  usePublish([localMicrophoneTrack]);

  useClientEvent(client, 'user-joined', (user) => {
    if (user.uid.toString() === agentUID) setIsAgentConnected(true);
  });

  useClientEvent(client, 'user-left', (user) => {
    if (user.uid.toString() === agentUID) setIsAgentConnected(false);
  });

  // Sync isAgentConnected with remoteUsers (covers cases where user-joined/left are missed)
  useEffect(() => {
    const isAgentInRemoteUsers = remoteUsers.some(
      (user) => user.uid.toString() === agentUID,
    );
    setIsAgentConnected(isAgentInRemoteUsers);
  }, [remoteUsers, agentUID]);

  useClientEvent(client, 'connection-state-change', (curState) => {
    setConnectionState(curState);
    pushEvent('transport', `RTC ${curState.toLowerCase()}`);
  });

  const connectionSeverity = useMemo<'normal' | 'warning' | 'error'>(() => {
    // RTC transport problems take precedence; otherwise derive severity from captured issues.
    if (
      connectionState === 'DISCONNECTED' ||
      connectionState === 'DISCONNECTING'
    ) {
      return 'error';
    }
    if (
      connectionState === 'CONNECTING' ||
      connectionState === 'RECONNECTING'
    ) {
      return 'warning';
    }
    if (connectionIssues.length === 0) {
      return 'normal';
    }
    return connectionIssues.some(
      (issue) => getConversationIssueSeverity(issue) === 'error',
    )
      ? 'error'
      : 'warning';
  }, [connectionState, connectionIssues]);

  const voiceState: VoiceState =
    connectionSeverity === 'error'
      ? 'error'
      : microphoneError
        ? 'error'
        : !joinSuccess || !isAgentConnected
          ? 'connecting'
          : agentState === 'thinking'
            ? 'thinking'
            : agentState === 'speaking'
              ? 'speaking'
              : !isEnabled
                ? 'muted'
                : agentState === 'listening'
                  ? 'listening'
                  : 'ready';

  const signalState = mapSignalState(
    agentState,
    isAgentConnected,
    connectionState,
    connectionSeverity === 'error' || !!microphoneError,
  );
  const agentAudioTrack = remoteUsers.find(
    (user) => String(user.uid) === agentUID,
  )?.audioTrack;
  useEffect(() => {
    onActivityChange?.({
      state: signalState,
      micEnabled: microphoneState === 'on',
      levelSource:
        signalState === 'speaking'
          ? agentAudioTrack
          : signalState === 'listening' && microphoneState === 'on'
            ? localMicrophoneTrack
            : null,
    });
  }, [
    signalState,
    microphoneState,
    agentAudioTrack,
    localMicrophoneTrack,
    onActivityChange,
  ]);

  useEffect(() => {
    const errorEvents: InspectionEvent[] = connectionIssues.map((issue) => ({
      id: `issue-${issue.id}`,
      time: issue.timestamp,
      kind: 'error',
      label: `${issue.source}: ${issue.code}`,
      detail: issue.message,
    }));
    onInspectionChange?.({
      lifecycle: 'live',
      startedAt: agoraData.startedAt ?? null,
      endedAt: null,
      transport: connectionState,
      agentState: signalState,
      microphoneState,
      metrics: agentMetrics,
      turns,
      events: [...events, ...errorEvents]
        .sort((a, b) => a.time - b.time)
        .slice(-100),
      messages: captionTurns,
      interruptions,
    });
  }, [
    onInspectionChange,
    agoraData.startedAt,
    connectionState,
    signalState,
    microphoneState,
    agentMetrics,
    turns,
    events,
    connectionIssues,
    captionTurns,
    interruptions,
  ]);

  /**
   * Mute/unmute via track.setEnabled() only — usePublish owns publish state.
   * If we also unpublish in the toggle, usePublish and the button fight each other
   * and break microphone ownership.
   */
  const handleMicToggle = useCallback(async () => {
    if (micPending || !localMicrophoneTrack) return;
    setMicPending(true);
    const next = !isEnabled;
    const track = localMicrophoneTrack;
    try {
      await track.setEnabled(next);
      setIsEnabled(next);
    } catch (error) {
      console.error('Failed to toggle microphone:', error);
      addConnectionIssue({
        id: `mic-${Date.now()}`,
        source: 'rtc',
        agentUserId: agentUID,
        code: 'MIC_TOGGLE_FAILED',
        message: 'Could not change microphone state. Please try again.',
        timestamp: Date.now(),
      });
    } finally {
      setMicPending(false);
    }
  }, [
    isEnabled,
    localMicrophoneTrack,
    micPending,
    addConnectionIssue,
    agentUID,
  ]);

  const handleTokenWillExpire = useCallback(async () => {
    if (!onTokenWillExpire || !joinedUID) return;
    try {
      // RTC and RTM renew independently, but the quickstart fetches both in one request.
      const { rtcToken, rtmToken } = await onTokenWillExpire(
        joinedUID.toString(),
      );
      await client?.renewToken(rtcToken);
      await rtmClient.renewToken(rtmToken);
    } catch (error) {
      console.error('Failed to renew Agora token:', error);
    }
  }, [client, onTokenWillExpire, joinedUID, rtmClient]);

  useClientEvent(client, 'token-privilege-will-expire', handleTokenWillExpire);

  const handleEndConversation = useCallback(async () => {
    await onEndConversation();
  }, [onEndConversation]);

  return (
    <QuickstartConversationLayout
      feedback={feedback}
      statusPanel={
        <div className="demo-session-meta">
          <span
            className="demo-session-timer"
            data-urgent={sessionTimeRemaining <= 60}
            role="timer"
            aria-label="Session ends in"
            aria-live="off"
            title="This session ends automatically after 10 minutes."
          >
            Session ends in {Math.floor(sessionTimeRemaining / 60).toString().padStart(2, '0')}:
            {(sessionTimeRemaining % 60).toString().padStart(2, '0')}
          </span>
          {sessionTimeRemaining <= 60 && (
            <span className="sr-only" role="status">
              {sessionTimeRemaining === 0
                ? 'Time limit reached. This session is ending.'
                : 'Session ending soon. It will stop automatically at 00:00.'}
            </span>
          )}
          <ConnectionStatusPanel
            connectionState={connectionState}
            connectionSeverity={connectionSeverity}
            connectionIssues={connectionIssues}
            isOpen={isConnectionDetailsOpen}
            onToggle={() => setIsConnectionDetailsOpen((open) => !open)}
          />
        </div>
      }
      transcriptPanel={
        <div className="clinic-session-content">
          {clinicReceipt?.content}
        </div>
      }
      audio={
        <div className="hidden">
          {remoteUsers.map((user) => (
            <RemoteUser key={user.uid} user={user} />
          ))}
        </div>
      }
      controls={
        <>
        <ClinicCaptions turns={captionTurns} visible={conversationOpen} />
        {!conversationOpen ? <p className="clinic-captions-hidden">Captions are hidden. Use the caption button to show the conversation.</p> : null}
        <VoiceDock
          state={voiceState}
          microphoneState={microphoneState}
          ending={ending}
          micPending={micPending}
          conversationOpen={conversationOpen}
          conversationId="clinic-live-captions"
          onToggleVoice={handleMicToggle}
          onEnd={handleEndConversation}
          onBuild={onBuild}
          onToggleConversation={() => setConversationOpen((open) => !open)}
          devices={
            <MicrophoneSelector localMicrophoneTrack={localMicrophoneTrack} />
          }
        />
        </>
      }
    />
  );
}
