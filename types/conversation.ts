import type { ReactNode } from 'react';
import type { AgentSignalSnapshot } from '@/lib/agent-signal';
import type { InspectionSnapshot } from '@/lib/inspection';
import type { RTMClient } from 'agora-rtm';
import type { ConversationPanelProps } from '@/components/agent-ui/conversation-panel';
import type { ClinicSpeechPromptTranscript } from '@/lib/clinic-speech-prompts';

export interface AgoraTokenData {
  token: string;
  uid: string;
  channel: string;
  agentId?: string;
  agentUid?: string;
  startedAt?: number;
}

export interface ClientStartRequest {
  requester_id: string;
  channel_name: string;
  clinicContact?: { patientName: string; email: string };
}

export interface StopConversationRequest {
  agent_id: string;
}

export interface AgentResponse {
  agent_uid: string;
  agent_id: string;
  create_ts: number;
  state: string;
  clinicSession?: string;
  bookingEnabled?: boolean;
  clinicProvider?: 'cal';
  rtmUpdates?: boolean;
}

export interface AgoraRenewalTokens {
  rtcToken: string;
  rtmToken: string;
}

export interface ConversationComponentProps {
  ending?: boolean;
  sessionTimeRemaining?: number;
  agoraData: AgoraTokenData;
  rtmClient: RTMClient;
  onTokenWillExpire: (uid: string) => Promise<AgoraRenewalTokens>;
  onEndConversation: () => void | Promise<void>;
  onBuild: import('react').MouseEventHandler<HTMLButtonElement>;
  startupError?: string;
  feedback?: ReactNode;
  clinicSession?: string;
  bookingReviewId?: string;
  onClinicRefresh?: () => void;
  clinicReceipt?: ConversationPanelProps['agentRun'];
  onActivityChange?: (snapshot: AgentSignalSnapshot) => void;
  onInspectionChange?: (snapshot: InspectionSnapshot) => void;
  onSpeechPromptChange?: (context: ClinicSpeechPromptTranscript) => void;
}
