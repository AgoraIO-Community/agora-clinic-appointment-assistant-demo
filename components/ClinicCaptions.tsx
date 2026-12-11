'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Captions, Mic } from 'lucide-react';
import type { InspectionMessage } from '@/lib/inspection';

export function ClinicCaptions({ turns, visible = true }: { turns: InspectionMessage[]; visible?: boolean }) {
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [paused, setPaused] = useState(false);
  const latest = turns.at(-1);

  useLayoutEffect(() => {
    const el = viewport.current;
    if (visible && following.current && el) el.scrollTop = el.scrollHeight;
  }, [turns, visible]);

  useEffect(() => {
    const el = viewport.current;
    if (!visible || !el) return;
    const observer = new ResizeObserver(() => {
      if (following.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [visible]);

  return <section id="clinic-live-captions" className="clinic-captions" aria-label="Conversation transcript" hidden={!visible || !latest}>
    <div className="clinic-caption-text" ref={viewport} tabIndex={0} aria-label="Conversation history" onScroll={event => {
      const el = event.currentTarget;
      if (!visible || !el.clientHeight) return;
      following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      setPaused(!following.current);
    }}>
      <div>{turns.map(turn => <div key={turn.id} className="clinic-caption-turn" data-speaker={turn.role}>
        <div className="clinic-caption-speaker">{turn.role === 'user' ? <Mic aria-hidden="true" /> : <Captions aria-hidden="true" />}
          <span>{turn.role === 'user' ? 'You' : 'AI receptionist'}</span>{turn.interrupted && <small>Interrupted</small>}
        </div>
        <p>{turn.text}</p>
      </div>)}</div>
    </div>
    {paused && <button className="clinic-caption-follow" type="button" onClick={() => {
      following.current = true;
      setPaused(false);
      if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
    }}>Scroll to end</button>}
    <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {latest && !latest.streaming ? `${latest.role === 'user' ? 'You' : 'AI receptionist'}: ${latest.text}` : ''}
    </span>
  </section>;
}
