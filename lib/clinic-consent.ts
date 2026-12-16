import { normalizeDayNumbers } from './clinic-dates';

export const BOOKING_QUESTION = 'Shall I book this appointment?';

export function spokenWords(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// A model's "confirm" cannot override a correction, negative or condition in the same answer.
export function needsConsentClarification(reply: string) {
  return reply.includes('?') || /\b(?:no|nope|not|never|stop|don t|do not|can t|cannot|won t|wait|hold on|i mean|instead|but|unless|if|maybe|unsure|uncertain|perhaps|actually|except|only|provided|rather|before|after|different|or)\b/.test(spokenWords(reply));
}

type Intake = { visit: string; department: string; reason?: string };
export type ClinicReviewFacts = { patient: string } & (
  | (Intake & { kind?: 'book'; weekday: string; date: string; time: string })
  | { kind: 'cancel'; from: string }
  | { kind: 'move'; from: string; to: string }
  | (Intake & { kind: 'update'; from: string; to?: string; removeNote: boolean; newEmail: boolean })
);

function normalizedReview(text: string) {
  const value = normalizeDayNumbers(text.toLowerCase().replace(/[-–]/g, ' '))
    .replace(/\b([ap])\.\s*m\./g, '$1m').replace(/\b(\d{1,2}):00\s*([ap])/g, '$1 $2')
    .replace(/(\d)(am|pm)\b/g, '$1 $2').replace(/\b(eastern standard time|eastern daylight time)\b/g,
      zone => zone.includes('standard') ? 'est' : 'edt');
  return spokenWords(value).replace(
    /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|june|july|august|september|october|november|december)\b/g,
    word => word.slice(0, 3),
  ).replace(/\b(\d{1,2}) at (?=\d{1,2}(?: \d\d)? [ap]m\b)/g, '$1 ');
}

// Consume each fact once. A second date, another name or a conflicting action
// must never be treated as filler. Older reviews can still match their exact wording.
export function matchesClinicReview(text: string, readBack: string, facts?: ClinicReviewFacts) {
  const spoken = normalizedReview(text);
  if (spoken === normalizedReview(readBack)) return true;
  if (!facts) return false;
  let remaining = ' ' + spoken + ' ';
  function consume(value: string, marker = '') {
    const phrase = ' ' + normalizedReview(value) + ' ';
    if (!remaining.includes(phrase)) return false;
    remaining = remaining.replace(phrase, ' ' + marker + ' ').replace(/ +/g, ' ');
    return true;
  }
  if (!consume(facts.patient)) return false;
  if ('visit' in facts) {
    if (!consume(facts.visit) || !consume(facts.department)) return false;
    if (facts.reason && !consume(facts.reason)) return false;
  }
  if ('from' in facts) {
    const consumeSlot = (slot: string, marker: string) =>
      consume(slot, marker) || consume(slot.replace(/ E[SD]T$/, ' Boston time'), marker)
      || consume(slot.replace(/ E[SD]T$/, ''), marker);
    if (!consumeSlot(facts.from, '#old')) return false;
    if ('to' in facts && facts.to) {
      if (!consumeSlot(facts.to, '#new') || remaining.indexOf('#old') > remaining.indexOf('#new')) return false;
    }
    if (facts.kind === 'cancel') {
      if (!consume('cancel')) return false;
    } else if (facts.kind === 'move') {
      if (!/\bfrom #old to #new\b/.test(remaining) || !(consume('move') || consume('reschedule'))) return false;
      remaining = remaining.replace('from #old to #new', '');
    } else {
      if (!consume('replace') || !(consume('book the replacement') || consume('book this replacement')) ||
          !/\bcancel the original (?:only )?(?:once|after) (?:it|the replacement) is confirmed\b/.test(remaining)) return false;
      remaining = remaining.replace(/\bcancel the original (?:only )?(?:once|after) (?:it|the replacement) is confirmed\b/, '');
      if (facts.removeNote && !(consume('note will be removed') || consume('remove the note') || consume('without a note'))) return false;
      if (facts.newEmail && !consume('new verified email')) return false;
      if (!facts.to) consume('at the same time');
    }
    remaining = remaining.replace('#old', '').replace('#new', '');
  } else {
    if (!consume(facts.date) || !consume(facts.time)) return false;
    consume(facts.weekday);
    consume('Boston time');
    remaining = remaining.replace(/\b(?:book|schedule|confirm)\b/, '');
  }
  const filler = /\b(?:i|you|your|we|me|have|propose|would|like|shall|should|can|do|want|to|will|be|use|it|is|this|that|the|an|a|one|on|at|with|for|appointment|visit|reason|note|and|please)\b/g;
  return !remaining.replace(filler, '').trim();
}
