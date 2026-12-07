'use client';

import { useId, useState } from 'react';
import { Check } from 'lucide-react';
import { Button, Field, FieldError, FieldLabel, Input, SegmentedControl, Textarea } from '@/ui';
import {
  RATING_OPTIONS,
  WANT_LIMIT,
  validateFeedback,
  type FeedbackAnswers,
  type FeedbackPlacement,
  type Rating,
} from '@/lib/demo-feedback';
import { sendFeedback } from '@/lib/submit-feedback';
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';

const empty: FeedbackAnswers = { wantToBuild: '', email: '' };

/**
 * Feedback form built from the adopted Agent UI controls. With `askExperience`, it first asks how
 * the call went; it always asks what the visitor wants to build, with an optional email.
 */
export function FeedbackForm({ placement, hadSession, askExperience }: {
  placement: FeedbackPlacement;
  hadSession: boolean;
  askExperience: boolean;
}) {
  const id = useId();
  const [answers, setAnswers] = useState<FeedbackAnswers>(empty);
  const [state, setState] = useState<'editing' | 'sending' | 'sent'>('editing');
  const [error, setError] = useState<string | null>(null);

  if (state === 'sent') {
    return (
      <div className="ui-root feedback">
        <p className="feedback-sent" role="status"><Check aria-hidden="true" /> Thanks. Your feedback was sent.</p>
      </div>
    );
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const problem = validateFeedback(answers);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setState('sending');
    const result = await sendFeedback(answers, placement, hadSession);
    if (result === 'sent') {
      setState('sent');
    } else {
      setState('editing');
      setError(result === 'unavailable'
        ? 'Feedback collection is unavailable in this demo.'
        : 'Your feedback could not be sent. Check your connection and try again.');
    }
  };

  return (
    <form className="ui-root feedback" onSubmit={submit} noValidate>
      {askExperience ? (
        <Field>
          <FieldLabel id={id + '-rating'}>How did the call go?</FieldLabel>
          <SegmentedControl
            size="sm"
            label="How did the call go?"
            options={RATING_OPTIONS}
            value={answers.rating ?? ''}
            onValueChange={value => setAnswers(current => ({ ...current, rating: value as Rating }))}
          />
        </Field>
      ) : null}
      <Field>
        <FieldLabel htmlFor={id + '-build'}>What do you want to build?</FieldLabel>
        <Textarea
          id={id + '-build'}
          rows={3}
          maxLength={WANT_LIMIT}
          value={answers.wantToBuild}
          placeholder="For example: a phone agent that books appointments in our CRM."
          onChange={event => setAnswers(current => ({ ...current, wantToBuild: event.target.value }))}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={id + '-email'}>Email (optional)</FieldLabel>
        <Input
          id={id + '-email'}
          type="email"
          autoComplete="email"
          placeholder="Only if you want a reply"
          value={answers.email}
          onChange={event => setAnswers(current => ({ ...current, email: event.target.value }))}
        />
      </Field>
      {error ? <FieldError>{error}</FieldError> : null}
      <div className="feedback-actions">
        <Button type="submit" size="sm" busy={state === 'sending'}>
          {state === 'sending' ? 'Sending…' : 'Send'}
        </Button>
      </div>
    </form>
  );
}

const drawerCopy = {
  pre_call: { title: 'Don’t see your use case?', description: 'Tell us what you want to build. We pick the next recipes from these requests.' },
  header: { title: 'Share feedback', description: 'Tell us how the demo worked and what you want to build.' },
} as const;

/** Right-side drawer for the header Feedback action and the pre-call request link. */
export function FeedbackDrawer({ placement, hadSession }: { placement: 'pre_call' | 'header'; hadSession: boolean }) {
  const copy = placement === 'header' && !hadSession ? drawerCopy.pre_call : drawerCopy[placement];
  return (
    <DialogContent className="demo-inspector demo-faq-drawer">
      <DialogHeader className="demo-faq-heading">
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
      </DialogHeader>
      <div className="demo-faq-list">
        <FeedbackForm placement={placement} hadSession={hadSession} askExperience={placement === 'header' && hadSession} />
      </div>
    </DialogContent>
  );
}

/** Inline form shown after a call ends. */
export function PostCallFeedback() {
  return (
    <section className="demo-post-call-feedback" aria-labelledby="post-call-feedback-title">
      <h3 id="post-call-feedback-title">How was this demo?</h3>
      <p>Your answers decide which recipes and features we build next.</p>
      <FeedbackForm placement="post_call" hadSession askExperience />
    </section>
  );
}

/** Entry link under the start actions. */
export function UseCaseRequestLink({ onOpen }: { onOpen: () => void }) {
  return (
    <p className="demo-use-case-request">
      Don’t see your use case?{' '}
      <button type="button" onClick={onOpen}>Tell us what you want to build</button>
    </p>
  );
}
