export const BOOKING_QUESTION = 'Shall I book this appointment?';

export function spokenWords(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// A model's "confirm" cannot override a correction, negative or condition in the same answer.
export function needsConsentClarification(reply: string) {
  return /\b(?:no|nope|not|don t|do not|can t|cannot|won t|wait|hold on|i mean|instead|but|unless|if|maybe|unsure)\b/.test(spokenWords(reply));
}

export interface ClinicReviewFacts {
  patient: string;
  visit: string;
  department: string;
  weekday: string;
  date: string;
  time: string;
  reason?: string;
}

function normalizeFact(value: string) {
  return spokenWords(value.replace(/(\d+)(?:st|nd|rd|th)\b/gi, '$1')
    .replace(/\b([ap])\.\s*m\./gi, '$1m').replace(/\b(\d{1,2}):00\s*([ap])/gi, '$1 $2'));
}

function normalizedReview(value: string) {
  return normalizeFact(value).replace(
    /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|june|july|august|september|october|november|december)\b/g,
    word => word.slice(0, 3),
  );
}

// Compare the spoken values with the server's original review, allowing reordered facts
// and a missing closing question. An unrecognized paraphrase can still be confirmed on screen.
export function matchesClinicReview(text: string, readBack: string, facts?: ClinicReviewFacts) {
  if (normalizedReview(text) === normalizedReview(readBack)) return true;
  if (!facts) return false;
  let remaining = ' ' + normalizeFact(text) + ' ';
  for (const fact of [facts.patient, facts.visit, facts.department, facts.date, facts.time, facts.reason].filter(Boolean)) {
    const phrase = ' ' + normalizeFact(fact!) + ' ';
    if (!remaining.includes(phrase)) return false;
    remaining = remaining.replace(phrase, ' ');
  }
  remaining = remaining.replace(' ' + facts.weekday.toLowerCase() + ' ', ' ');
  return !/\b(?:cancel|reschedule|different|but|change|unless|instead|except|not|no|or|\d+|am|pm|monday|tuesday|wednesday|thursday|friday|saturday|sunday|adult|pediatrics|initial|follow)\b/.test(remaining);
}
