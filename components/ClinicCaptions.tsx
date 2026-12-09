'use client';

import { useEffect, useRef, useState } from 'react';
import { Captions, Mic } from 'lucide-react';
import type { VoiceState } from './status';

export type ClinicCaptionTurn = { id: string; role: 'agent' | 'user'; text: string; partial: boolean; interrupted?: boolean };
export const CAPTION_LINGER_MS = 4500;

/** Captions are a presentation of actual transcript events, never business state. */
export function ClinicCaptions({ turn, state, visible = true, interruptions = 0 }: {
  turn: ClinicCaptionTurn | null;
  state: VoiceState;
  visible?: boolean;
  interruptions?: number;
}) {
  const [shown, setShown] = useState<ClinicCaptionTurn | null>(null);
  const previousState = useRef(state);
  const captionBody = useRef<HTMLDivElement>(null);
  const lastVisibleTurn = useRef<string | undefined>(undefined);
  const following = useRef(true);
  const [followingTurn, setFollowingTurn] = useState(true);
  const id = turn?.id;
  const text = turn?.text;
  const partial = turn?.partial;
  const role = turn?.role;
  const interrupted = turn?.interrupted;
  useEffect(() => {
    if (!id || !text?.trim() || !role) return;
    setShown({ id, text, role, partial: !!partial, interrupted });
  }, [id, text, role, partial, interrupted]);
  useEffect(() => {
    if (!shown || !followingTurn) return;
    if (state === 'speaking' && shown.role === 'agent' && !shown.interrupted) return;
    // A missing terminal transcript must not leave a partial caption forever.
    const lingering = shown.partial && !['muted', 'error', 'ended'].includes(state) ? 12000 : CAPTION_LINGER_MS;
    const timer = window.setTimeout(() => setShown(null), lingering);
    return () => window.clearTimeout(timer);
  }, [shown, state, followingTurn]);
  useEffect(() => {
    const enteringSpeech = state === 'speaking' && previousState.current !== 'speaking';
    previousState.current = state;
    // A new user partial wins even if an agent-speaking event arrives late.
    if (enteringSpeech) setShown(value => value?.role === 'user' && !value.partial ? null : value);
  }, [state]);
  useEffect(() => {
    if (interruptions) setShown(value => value?.role === 'agent' ? null : value);
  }, [interruptions]);
  useEffect(() => {
    if (shown?.id !== lastVisibleTurn.current) {
      lastVisibleTurn.current = shown?.id;
      following.current = true;
      setFollowingTurn(true);
    }
    if (visible && following.current && captionBody.current) {
      captionBody.current.scrollTop = captionBody.current.scrollHeight;
    }
  }, [shown?.id, shown?.text, visible]);
  const shownId = shown?.id;
  useEffect(() => {
    const element = captionBody.current;
    if (!element || !visible || !shownId) return;
    // Rewrapping on resize must keep the newest words in view, unless the caller scrolled back.
    const observer = new ResizeObserver(() => {
      if (following.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, [shownId, visible]);
  const followCurrentTurn = () => {
    following.current = true;
    setFollowingTurn(true);
    if (captionBody.current) captionBody.current.scrollTop = captionBody.current.scrollHeight;
  };
  const copy = state === 'thinking' ? 'The receptionist is checking…'
    : state === 'connecting' ? 'Connecting to the receptionist…'
      : state === 'muted' ? 'Your microphone is muted.'
        : state === 'error' ? 'The connection needs attention.'
          : state === 'ended' ? 'Conversation ended.' : 'Tell the receptionist what you need.';
  return <section id="clinic-live-captions" className="clinic-captions" data-speaker={shown?.role} aria-label="Live conversation captions" hidden={!visible || !shown}>
    <div className="clinic-caption-speaker" aria-hidden="true">{shown?.role === 'user' ? <Mic /> : <Captions />}<span>{shown ? shown.role === 'user' ? 'You' : 'AI receptionist' : 'Voice receptionist'}</span>{shown?.interrupted ? <small>Interrupted</small> : null}</div>
    <div className="clinic-caption-text" aria-label={shown?.role === 'user' ? 'You, current turn' : 'AI receptionist, current turn'} ref={captionBody} aria-live="off" tabIndex={shown ? 0 : undefined} onScroll={event => {
      const element = event.currentTarget;
      const nearEnd = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
      following.current = nearEnd;
      setFollowingTurn(nearEnd);
    }}>
      {shown ? <p key={shown.id}>{shown.text}</p> : <p className="clinic-caption-idle">{copy}</p>}
    </div>
    {shown && !followingTurn ? <button className="clinic-caption-follow" type="button" onClick={followCurrentTurn}>Follow current turn</button> : null}
    <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{shown && !shown.partial ? `${shown.role === 'user' ? 'You' : 'Receptionist'}: ${shown.text}` : ''}</span>
  </section>;
}
