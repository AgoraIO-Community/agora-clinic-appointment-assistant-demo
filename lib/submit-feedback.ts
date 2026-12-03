import type { FeedbackAnswers, FeedbackPlacement } from './demo-feedback';

export type FeedbackSender = (
  answers: FeedbackAnswers,
  placement: FeedbackPlacement,
  hadSession: boolean,
) => Promise<'sent' | 'unavailable' | 'failed'>;

// Hosted builds can supply a delivery implementation for the feedback form.
export const sendFeedback: FeedbackSender = async () => 'unavailable';
