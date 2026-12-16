import { clinicSearchDateRange } from './clinic-schedule';

const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const months = 'january february march april may june july august september october november december'.split(' ');
const ordinals = [
  'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth',
  'eighteenth', 'nineteenth', 'twentieth', 'twenty first', 'twenty second', 'twenty third',
  'twenty fourth', 'twenty fifth', 'twenty sixth', 'twenty seventh', 'twenty eighth',
  'twenty ninth', 'thirtieth', 'thirty first',
];
const calendarDay = new RegExp('\\b(' + months.join('|') + ') (?:the )?(' + ordinals.join('|')
  + '|\\d{1,2}(?:st|nd|rd|th)?)\\b(?:,? (20\\d\\d))?', 'g');
const weekday = new RegExp('\\b(' + weekdays.join('|') + ')\\b', 'g');

export function normalizeDayNumbers(text: string) {
  return text.replace(calendarDay, (_, month, day, year) => {
    const number = parseInt(day) || ordinals.indexOf(day) + 1;
    return month + ' ' + number + (year ? ' ' + year : '');
  });
}

export function dateWeekday(date: string) {
  return weekdays[new Date(date + 'T12:00:00Z').getUTCDay()];
}

// Do date arithmetic on Boston calendar days, independently of DST and the browser zone.
export function spokenDate(text: string, now: Date, original = false) {
  const { min, max } = clinicSearchDateRange(now);
  const days = [...text.matchAll(weekday)].map(match => match[0]);
  const dates = new Set<string>();
  let ambiguous = new Set(days).size > 1;
  const addDays = (count: number) => new Date(Date.parse(min) + count * 86400000).toISOString().slice(0, 10);
  const rest = normalizeDayNumbers(text).replace(calendarDay, (_, month, day, year) => {
    const suffix = '-' + String(months.indexOf(month) + 1).padStart(2, '0') + '-' + day.padStart(2, '0');
    const localYear = Number(min.slice(0, 4));
    const date = (year ?? (localYear + Number(localYear + suffix < min))) + suffix;
    if (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) ambiguous = true;
    dates.add(date);
    return ' ';
  }).replace(/\b(day after tomorrow|tomorrow|today)\b/g, day => {
    dates.add(addDays(day === 'today' ? 0 : day === 'tomorrow' ? 1 : 2));
    return ' ';
  });
  const namedDay = days[0];
  if (namedDay && !dates.size && !original) {
    const offset = (weekdays.indexOf(namedDay) - weekdays.indexOf(dateWeekday(min)) + 7) % 7;
    if (/\bnext\b/.test(text) || !offset) ambiguous = true;
    else dates.add(addDays(offset));
  }
  const [date] = dates;
  if (dates.size > 1 || (date && (date < min || date > max || (namedDay && dateWeekday(date) !== namedDay)))) ambiguous = true;
  return { date, weekday: namedDay, ambiguous, rest };
}
