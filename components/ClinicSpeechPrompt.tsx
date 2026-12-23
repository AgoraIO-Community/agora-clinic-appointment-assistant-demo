'use client';

import { useEffect, useMemo, useState } from 'react';

export function ClinicSpeechPrompt({ suggestions }: { suggestions: readonly string[] }) {
  const [index, setIndex] = useState(0);
  const suggestionKey = useMemo(() => suggestions.join('\u0000'), [suggestions]);

  useEffect(() => {
    setIndex(current => suggestions.length ? Math.min(current, suggestions.length - 1) : 0);
  }, [suggestionKey, suggestions.length]);

  if (!suggestions.length) return null;
  const suggestion = suggestions[index % suggestions.length];
  const canCycle = suggestions.length > 1;

  return (
    <div className="clinic-speech-prompt" aria-label="Try saying" aria-live="polite">
      <span className="clinic-speech-prompt-label">Try saying</span>
      <button
        type="button"
        className="clinic-speech-prompt-example"
        onClick={() => {
          if (canCycle) setIndex(current => (current + 1) % suggestions.length);
        }}
        disabled={!canCycle}
        aria-label={canCycle ? `Try saying ${suggestion}. Show another example` : `Try saying ${suggestion}`}
      >
        “{suggestion}”
      </button>
      {canCycle ? <span className="clinic-speech-prompt-hint">Another example</span> : null}
    </div>
  );
}

