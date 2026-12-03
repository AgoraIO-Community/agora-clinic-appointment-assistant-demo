export const RATING_OPTIONS = [
  { value: 'good', label: 'Good' },
  { value: 'okay', label: 'Okay' },
  { value: 'poor', label: 'Poor' },
] as const;

export type Rating = typeof RATING_OPTIONS[number]['value'];
/** Where the form opened. `pre_call` is the "Don't see your use case?" entry. */
export type FeedbackPlacement = 'pre_call' | 'post_call' | 'header';

export type FeedbackAnswers = {
  rating?: Rating;
  wantToBuild: string;
  email: string;
};

export const WANT_LIMIT = 1000;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Returns an error message for the first invalid answer, or null when the answers can be sent. */
export function validateFeedback(answers: FeedbackAnswers): string | null {
  if (!answers.rating && !answers.wantToBuild.trim()) return 'Answer at least one question before sending.';
  if (answers.wantToBuild.length > WANT_LIMIT) return 'Keep your answer under ' + WANT_LIMIT + ' characters.';
  const email = answers.email.trim();
  if (email && (email.length > 254 || !emailPattern.test(email))) return 'Enter a valid email address, or leave it empty.';
  return null;
}
