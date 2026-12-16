import type { VisitType } from './clinic-schedule';

// Keep scheduling evidence separate from the model's tool arguments. No raw
// patient utterances, names or email addresses are stored in this channel.
export type VoicePreferences = {
  turnId: number;
  visitType?: VisitType;
  time?: string;
  earliest?: boolean;
  excludedTime?: string;
};

const hours: Record<string, number> = { twelve: 12, one: 1, two: 2, three: 3, four: 4, nine: 9, ten: 10, eleven: 11 };
const clock = /\b(1[0-6]|0?[1-9]|one|two|three|four|nine|ten|eleven|twelve)(?:(?::|\s+)(\d{2}|thirty|fifteen|forty five))?(?:\s*([ap])\.?\s?m\.?)?\b/g;
const negative = /\b(?:not|except|avoid|anything but|(?:do not|can't|don't|cannot|not)\s+(?:want|take|make|do|choose|book|at|before|after))$/;
const range = /\b(?:after|before|around|by|later than|earlier than|at least|about|between|from|past|until|quarter to)$/;
const timeContext = /\b(?:at|to|make it|choose|prefer|not|except|avoid|instead|take|want|mean|do|morning|afternoon|tomorrow|how about|the|for|actually)$/;

function localTime(hour: string, minutes?: string, meridiem?: string) {
  let value = hours[hour] ?? Number(hour);
  if (meridiem === 'p' && value < 12) value += 12;
  if (!meridiem && value < 5) value += 12;
  if (value < 9 || value > 16 || (meridiem === 'a' && value >= 12)) return;
  const minute = minutes === 'thirty' ? '30' : minutes ?? '00';
  if (!/^[0-5]\d$/.test(minute)) return;
  return String(value).padStart(2, '0') + ':' + minute;
}

export function clinicVoicePreferences(turnId: number, utterance: string): VoicePreferences {
  const value = utterance.toLowerCase().replace(/[-–]/g, ' ').replace(/[’]/g, "'")
    .replace(/\bnoon\b/g, '12 pm').replace(/\bhalf past (\w+)\b/g, '$1 thirty');
  const facts: VoicePreferences = { turnId };
  const type = value.match(/\b(follow\s?up|return visit|returning visit|check back|initial|first (?:visit|appointment|time)|new patient|never been)\b/g)?.at(-1);
  if (type && !/\b(?:not|isn't|don't want) (?:an? )?$/.test(value.slice(0, value.lastIndexOf(type)))) {
    facts.visitType = /^(?:follow|return|check)/.test(type) ? 'follow_up' : 'general_consultation';
  }
  if (/\b(earliest|first available|first opening|soonest)\b/.test(value)) facts.earliest = true;
  for (const match of value.matchAll(clock)) {
    const prefix = value.slice(0, match.index).trim();
    const rest = value.slice(match.index + match[0].length);
    if (/^\s*(?:years?|days?|weeks?|months?|minutes?|people|appointments?|visits?|out of)\b/.test(rest)) continue;
    if (range.test(prefix) && !prefix.endsWith('how about')) continue;
    if (!match[2] && !match[3] && prefix && !timeContext.test(prefix)) continue;
    const time = localTime(match[1], match[2], match[3]);
    if (!time) continue;
    if (negative.test(prefix) || /^\s+(?:won't|doesn't|isn't|is not|does not|will not)\b/.test(rest)) {
      facts.excludedTime = time;
    } else if (/\b(?:or|and)\s*$/.test(prefix) || /^\s+(?:or|and)\s+/.test(rest)) {
      delete facts.time;
    } else {
      facts.time = time;
    }
  }
  return facts;
}
