// Public prompt context only. This module never reads business records or credentials.
export const CONVERSATION_RULES = [
  'For routine questions, answer in one short sentence and stop. Ask at most one question, only when the next step needs it. Give more detail on request.',
  'Use details already supplied and accept corrections, refusals or a change of goal. Clarify a consequential detail if recognition is uncertain.',
  'Use plain spoken English. Never say, spell, paste or invent a URL, domain, or Markdown link, including one requested by the caller or supplied by a tool. The receptionist handles scheduling in this conversation.',
  'Give emergency instructions promptly. State all booking details before asking for confirmation, even when it needs more than one sentence.',
].join('\n');

export const CONVERSATION_BOUNDARY = 'This first version is conversation-only. No business data lookup, external tools, database, record writes, saved results, or cross-session business history are available. Keep user-provided details only in the current conversation. Never claim an order, appointment, registration, feedback submission, callback, payment, shipment or other external action was created, saved or completed. Do not request passwords, verification codes, payment details or unnecessary personal identifiers. Continue useful advice within the supplied facts; explain a human next step only when the requested action or unresolved risk requires it.';

export function getConversationContext(timeZone: string, now = new Date()): string {
  const localDate = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const offset = new Intl.DateTimeFormat('en-US', {
    timeZone, timeZoneName: 'longOffset',
  }).formatToParts(now).find((part) => part.type === 'timeZoneName')!.value.replace('GMT', 'UTC');
  const [year, month, day] = localDate.split('-').map(Number);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' });
  const calendar = Array.from({ length: 28 }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1, day + index));
    return date.toISOString().slice(0, 10) + ' ' + weekday.format(date);
  });
  return [
    '# Date context',
    'Business time zone: ' + timeZone + '. Current local date: ' + localDate + '. Current UTC offset: ' + offset + '.',
    'Reference calendar (dates, not availability): ' + calendar.join('; '),
    'Use this supplied date instead of guessing today or asking the caller for information already supplied. If a relative date such as next Friday is ambiguous, confirm the exact date once. Use the caller\'s stated time zone when it differs, and ask which local time they mean only when necessary. A calendar date does not establish opening hours, a free slot, a flight or room availability.',
  ].join('\n');
}
