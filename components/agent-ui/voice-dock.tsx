'use client';

// Adapted from shczhen/agent-ui ui/agent/voice-dock.tsx (revision 87f2dd6).
import type { MouseEventHandler, ReactNode } from 'react';
import { MessageSquareText, Mic, MicOff, PhoneOff } from 'lucide-react';
import { Button, Surface, cn } from '@/ui';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { VoiceState } from '@/components/status';

import type { MicrophoneState } from '@/lib/agent-signal';

const MICROPHONE_COPY: Record<MicrophoneState, string> = {
  waiting: 'Allow microphone access to speak.',
  unavailable: 'Microphone unavailable. Check browser permissions.',
  on: 'Your microphone is on',
  muted: 'Your microphone is off',
};

export interface VoiceDockProps {
  state: VoiceState;
  microphoneState: MicrophoneState;
  conversationOpen: boolean;
  conversationId: string;
  onToggleConversation: () => void;
  devices: ReactNode;
  ending?: boolean;
  micPending?: boolean;
  onToggleVoice: () => void;
  onEnd: () => void;
  onBuild: MouseEventHandler<HTMLButtonElement>;
  className?: string;
}

export function VoiceDock({
  state,
  microphoneState,
  conversationOpen,
  conversationId,
  onToggleConversation,
  devices,
  ending = false,
  micPending = false,
  onToggleVoice,
  onEnd,
  onBuild,
  className,
}: VoiceDockProps) {
  const micEnabled = microphoneState === 'on';
  const micReady = micEnabled || microphoneState === 'muted';
  const micLabel = micReady ? (micEnabled ? 'Mute microphone' : 'Unmute microphone') : 'Microphone';
  const transcriptLabel = conversationOpen ? 'Hide conversation' : 'Show conversation';
  return (
    <Surface
      role="panel"
      ariaRole="group"
      className={cn('ui-voice-dock demo-voice-dock', className)}
      data-slot="voice-dock"
      data-voice-state={state}
      aria-label="Voice session controls"
    >
      <span className="ui-sr-only" role="status">{ending ? 'Ending session' : MICROPHONE_COPY[microphoneState]}</span>
      <div className="ui-voice-dock-actions demo-voice-dock-call">
        {devices}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              icon
              variant="secondary"
              aria-label={micLabel}
              data-muted={microphoneState === 'muted' || undefined}
              aria-pressed={micReady ? micEnabled : undefined}
              disabled={!micReady || ending || micPending || state === 'ended'}
              onClick={onToggleVoice}
            >
              {micEnabled ? <Mic aria-hidden="true" /> : <MicOff aria-hidden="true" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{micLabel}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button icon variant="secondary" disabled={ending || state === 'ended'} aria-label="End voice session" onClick={onEnd}>
              <PhoneOff aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>End session</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              icon
              variant="secondary"
              aria-label={transcriptLabel}
              aria-controls={conversationId}
              aria-expanded={conversationOpen}
              onClick={onToggleConversation}
            >
              <MessageSquareText aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{transcriptLabel}</TooltipContent>
        </Tooltip>
        <Button variant="primary" onClick={onBuild}>Build Now</Button>
      </div>
    </Surface>
  );
}
