export const BOOKING_QUESTION = 'Shall I book this appointment?';

export function spokenWords(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function agreesToBook(text: string) {
  const answer = spokenWords(text);
  // Match the complete reply. A qualification or correction needs another read-back.
  const affirmative = /^(yes|yeah|yep|sure|okay|ok|absolutely|certainly)\b/.exec(answer);
  const instruction = (affirmative ? answer.slice(affirmative[0].length) : answer).trim()
    .replace(/^please\b|\bplease$/g, '').trim();
  if (affirmative && ['', 'that s correct', 'that works'].includes(instruction)) return true;
  return ['book it', 'book the appointment', 'book this appointment', 'go ahead', 'go ahead and book it'].includes(instruction);
}
