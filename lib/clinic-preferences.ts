import type { ClinicDepartment, VisitType } from './clinic-schedule';
import { spokenDate } from './clinic-dates';
import { containsWebAddress, normalizeVisitReason } from './clinic-intake';

type When = { date?: string; weekday?: string; time?: string };

// Only explicit scheduling facts and a deliberately dictated note travel on this channel.
export type VoicePreferences = When & {
  turnId: number;
  visitType?: VisitType;
  statedVisit?: boolean;
  department?: ClinicDepartment;
  original?: When;
  sameTime?: boolean;
  earliest?: boolean;
  excludedTime?: string;
  after?: string;
  before?: string;
  period?: 'morning' | 'afternoon';
  ambiguous?: boolean;
  reasonForVisit?: string;
  stop?: boolean;
  request?: 'cancel' | 'reset_intake' | 'discard_changes';
};

const hours: Record<string, number> = { twelve: 12, one: 1, two: 2, three: 3, four: 4, nine: 9, ten: 10, eleven: 11 };
const clock = /\b(1[0-6]|0?[1-9]|one|two|three|four|nine|ten|eleven|twelve)(?:(?::|\s+)(\d{2}|thirty|fifteen|forty five))?(?:\s*([ap])\.?\s?m\.?)?\b/g;
const negative = /\b(?:not|except|avoid|anything but|(?:do not|can't|don't|cannot|not)\s+(?:want|take|make|do|choose|book|at|before|after))$/;
const timeContext = /\b(?:at|to|make it|choose|prefer|not|except|avoid|instead|take|want|mean|do|morning|afternoon|tomorrow|how about|for|actually|after|before|than|from|between|and|or)$/;

function localTime(hour: string, minutes?: string, meridiem?: string) {
  let value = hours[hour] ?? Number(hour);
  if (meridiem === 'p' && value < 12) value += 12;
  if (!meridiem && value < 5) value += 12;
  if (value < 9 || value > 16 || (meridiem === 'a' && value >= 12)) return;
  const minute = minutes === 'thirty' ? '30' : minutes === 'fifteen' ? '15' : minutes === 'forty five' ? '45' : minutes ?? '00';
  if (!/^[0-5]\d$/.test(minute)) return;
  return String(value).padStart(2, '0') + ':' + minute;
}

function schedule(value: string, now: Date, original = false) {
  const { date, weekday, ambiguous, rest } = spokenDate(value, now, original);
  const facts: Partial<VoicePreferences> = { date, weekday, ambiguous };
  for (const match of rest.matchAll(clock)) {
    const prefix = rest.slice(0, match.index).trim();
    const suffix = rest.slice(match.index + match[0].length);
    if (/^\s*(?:years?|days?|weeks?|months?|minutes?|people|appointments?|visits?|out of)\b/.test(suffix)) continue;
    if (!match[2] && !match[3] && prefix && !timeContext.test(prefix)) continue;
    const time = localTime(match[1], match[2], match[3]);
    if (!time) { facts.ambiguous = true; continue; }
    if (negative.test(prefix) || /^\s+(?:won't|doesn't|isn't|is not|does not|will not)\b/.test(suffix)) {
      facts.excludedTime = time;
    } else if (/\b(after|later than)$/.test(prefix)) {
      facts.after = time;
    } else if (/\b(before|earlier than)$/.test(prefix)) {
      facts.before = time;
    } else if (/\b(between|from|around|by|at least|about|past|until|quarter to|or|and)$/.test(prefix) && !prefix.endsWith('how about')) {
      facts.ambiguous = true;
    } else {
      if (facts.time && facts.time !== time && !/\b(actually|instead|i mean|make it|sorry)\b/.test(prefix)) facts.ambiguous = true;
      facts.time = time;
    }
  }
  if (facts.ambiguous || facts.time === facts.excludedTime) delete facts.time;
  return facts;
}

function dictatedNote(text: string) {
  if (/\b(?:no (?:visit )?note|(?:remove[ds]?|clear|delete|drop|without) (?:the |my |a )?(?:visit )?note)\b/i.test(text)) return '';
  const match = text.match(/\b(?:add|include|put|change|set|update) (?:the |a |my )?(?:visit )?note\b(?: to| as| saying)?[.:,\s"“]+([^.!?"”]+)/i);
  const reason = normalizeVisitReason(match?.[1]);
  if (reason && !containsWebAddress(reason) && !/@|\b(?:code|email|password|\d{6}|and then|please|appointment|tomorrow)\b/i.test(reason)) return reason;
}

// Extract only direct requests, independently of the tool selected by the model.
function explicitRequest(value: string): VoicePreferences['request'] {
  const request = value.trim()
    .replace(/^(?:discard|forget|skip|drop|ignore|stop|decline|reject|abandon|cancel) the (?:reschedule|request|move|change|edit)s?[.!]\s+/, '')
    .replace(/[.,!?]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:(?:can|could|would|will) you |(?:i want|i need|i'd like|i would like) to )?(?:please )?/, '');
  if (/^i (?:don't|do not) have (?:an?|any) (?:appointment|booking|visit)\b/.test(request)) return 'discard_changes';
  if (/\b(?:no|not|don't|never|if|unless|maybe|or|but|instead|keep|changes?|move|reschedule|note|except|only|cancellation|reminder)\b/.test(request)) return;
  const cancel = /^cancel (?:my |the |this |that )?(?:(?:original|current|existing|confirmed|initial|follow up|[a-z]+day) )?(?:appointment|booking|visit)\b/;
  if (cancel.test(request)) return 'cancel';
  if (/^(?:start over|(?:book|schedule|make|start) (?:another|a new|a separate) (?:appointment|booking|visit))\b/.test(request)) return 'reset_intake';
}

export function clinicVoicePreferences(turnId: number, utterance: string, now = new Date()): VoicePreferences {
  const value = utterance.toLowerCase().replace(/[-–]/g, ' ').replace(/[’]/g, "'")
    .replace(/\bnoon\b/g, '12 pm').replace(/\bhalf past (\w+)\b/g, '$1 thirty');
  const move = value.match(/\b(?:move|reschedule|switch|change)\b(.*?)\bto\b(.*)/);
  const target = move ? move[2] : value;
  const facts: VoicePreferences = { turnId, ...schedule(target, now) };
  if (move) {
    const { date, weekday, time, ambiguous } = schedule(move[1].replace(/\bfrom\b/, 'at'), now, true);
    facts.original = { date, weekday, time };
    facts.ambiguous ||= ambiguous;
  }
  const type = value.match(/\b(follow\s?up|return visit|returning visit|check back|initial|first (?:visit|appointment|time)|new patient|never been)\b/g)?.at(-1);
  if (type && !/\b(?:not|isn't|don't want) (?:an? )?$/.test(value.slice(0, value.lastIndexOf(type)))) {
    facts.visitType = /^(?:follow|return|check)/.test(type) ? 'follow_up' : 'general_consultation';
  }
  if (/\badult care\b/.test(value)) facts.department = 'adult';
  if (/\bpediatrics\b/.test(value)) facts.department = 'pediatrics';
  if (/\b(earliest|first available|first opening|soonest)\b/.test(target) && !/\bnot the\b/.test(target)) facts.earliest = true;
  if (/\bsame (?:date and )?time\b/.test(value)) facts.sameTime = true;
  if (/\bmorning\b/.test(target)) facts.period = 'morning';
  if (/\bafternoon\b/.test(target)) facts.period = 'afternoon';
  facts.reasonForVisit = dictatedNote(utterance);
  facts.stop = /^(?:no(?: thanks| thank you)?|never mind|nevermind|stop)[.! ]*$|\b(?:do not|don't|please stop) (?:book|schedule|make any changes|change anything|reschedule)\b/.test(value)
    || /^(?:no[,.! ]+)?(?:please )?(?:do not|don't) cancel(?: (?:it|my appointment|my visit))?[.! ]*$/.test(value)
    || /^(?:no[,.! ]+)?(?:please )?(?:discard (?:my |the |these )?(?:changes|draft)|keep (?:my |the )?(?:appointment|visit) as (?:it is|is))[.! ]*$/.test(value);
  if (!facts.stop && !facts.ambiguous) facts.request = explicitRequest(value);
  return facts;
}
