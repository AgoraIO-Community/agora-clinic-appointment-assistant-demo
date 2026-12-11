import { getConversationContext } from '../lib/prompt-context';
import assert from 'node:assert/strict';
import { getScenarioConfig, getScenarioPrompt } from '../lib/agent-config';
import { getScenarioPresentation } from '../lib/presentation';
import { formatAssistantTranscript, normalizeSpokenTimeList, normalizeTranscriptSpacing } from '../lib/conversation';
const config = getScenarioConfig();
assert.equal(config.id, "05-medical-triage-booking");
assert.equal(getScenarioPresentation().id, config.id);
for (const key of ['role', 'workflow', 'guardrails', 'greeting'] as const) assert.ok(config[key]);
assert.match(getScenarioPrompt(), /# Goal and conversation flow/);
assert.match(getScenarioPrompt(), /Monday through Friday, 9 AM to 5 PM/);
assert.match(getScenarioPrompt(), /Can you tell me what feels uncomfortable\?/);
assert.match(getScenarioPrompt(), /Stop routine intake, scheduling and tool calls/);
assert.match(getScenarioPrompt(), /A routine cough in a child can start with Pediatrics/);
assert.match(getScenarioPrompt(), /A routine cough in an adult can start with Adult care/);
assert.match(getScenarioPrompt(config.id, true), /obtain explicit agreement before reschedule_clinic_appointment/);
assert.match(getScenarioPrompt(), /Voice booking tools are unavailable/);
assert.match(getScenarioPrompt(config.id, true), /Ask only for missing department, visit type and scheduling preferences/);
assert.match(getScenarioPrompt(config.id, true), /617\) 555-0142/);
assert.match(getScenarioPrompt(config.id, true), /wait for explicit agreement before booking/);
assert.match(getScenarioPrompt(config.id, true), /spokenStartTimes/);
assert.match(getScenarioPrompt(config.id, true), /9 AM to 11 AM/);
assert.doesNotMatch(getScenarioPrompt(config.id, true), /DEMO-1042|lookup_clinic_appointment_by_time/);
assert.doesNotMatch(getScenarioPrompt(), /AG-100[123]|patient-alex|AST-R3001|travelerKey|participantId/);
console.log('Scenario conversation contract passed: ' + config.id);

for (const booking of [false, true]) {
  const prompt = getScenarioPrompt(config.id, booking);
  assert.match(prompt, /one short sentence/);
  assert.match(prompt, /Never say, spell, paste or invent a URL/);
  assert.doesNotMatch(prompt, /cal\.com|https?:\/\//i);
  assert.match(prompt, booking ? /offer to find an opening here/ : /give the sample front-desk number/);
}

// Calendar regressions: U.S. dates can differ from UTC and offsets change with DST.
const localNight = getConversationContext('America/New_York', new Date('2026-11-05T02:30:00Z'));
assert.match(localNight, /Current local date: 2026-11-04/);
assert.match(localNight, /UTC-05:00/);
assert.match(getConversationContext('America/New_York', new Date('2026-03-08T06:30:00Z')), /UTC-05:00/);
assert.match(getConversationContext('America/New_York', new Date('2026-03-08T07:30:00Z')), /UTC-04:00/);
assert.match(getConversationContext('America/Chicago', new Date('2026-07-01T03:30:00Z')), /Current local date: 2026-06-30/);
assert.match(getConversationContext('America/New_York', new Date('2026-12-31T17:00:00Z')), /2027-01-01 Friday/);
assert.match(getConversationContext('America/New_York', new Date('2028-02-28T17:00:00Z')), /2028-02-29 Tuesday; 2028-03-01 Wednesday/);
console.log('Prompt local-date, DST and calendar regressions passed.');

assert.equal(
  formatAssistantTranscript(normalizeTranscriptSpacing('Here are the options:1. **Today at 11:00 AM**2. **Tomorrow at 11:00 AM**3. **Monday at 11:00 AM**Which one would you like to choose?')),
  'Here are the options:\n1. Today at 11:00 AM\n2. Tomorrow at 11:00 AM\n3. Monday at 11:00 AM\n\nWhich one would you like to choose?',
);
assert.equal(
  formatAssistantTranscript(normalizeTranscriptSpacing('To confirm:- **Patient Name:** Charlie Parker- **Department:** Pediatrics- **Visit Type:** Follow-up- **Time:** 11:00 AMShall I book it?')),
  'To confirm:\n• Patient Name: Charlie Parker\n• Department: Pediatrics\n• Visit Type: Follow-up\n• Time: 11:00 AM\n\nShall I book it?',
);
assert.equal(normalizeTranscriptSpacing('First line.\n\nSecond  line.'), 'First line.\n\nSecond line.');
assert.equal(formatAssistantTranscript('A follow-up visit at 10:30 AM.'), 'A follow-up visit at 10:30 AM.');
const transcript = 'I found three openings:1. **09:30 AM** on December 4th2. **11:00 AM** on December 4th3. **02:00 PM** on December 4thWhich one would you like to book?';
const formatted = 'I found three openings:\n1. 09:30 AM on December 4th\n2. 11:00 AM on December 4th\n3. 02:00 PM on December 4th\n\nWhich one would you like to book?';
assert.equal(formatAssistantTranscript(transcript), formatted);
assert.equal(formatAssistantTranscript(formatted), formatted);
assert.equal(formatAssistantTranscript('1. **Tomorrow morning** at the clinicCould you come in?'), '1. Tomorrow morning at the clinic\n\nCould you come in?');
assert.equal(formatAssistantTranscript('Doctor Will Smith is available.'), 'Doctor Will Smith is available.');
console.log('Clinic transcript formatting checks passed.');

assert.match(getScenarioPrompt(), /daughter or son can refer to an adult/);
assert.match(getScenarioPrompt(config.id, true), /skip Markdown, bullets/);
assert.equal(normalizeSpokenTimeList('Times:- 12 AM- 12:30 AM- 1 AMWhich works?'), 'Times: 12 AM, 12:30 AM, 1 AM. Which works?');
assert.equal(normalizeSpokenTimeList('9 AM - 11 AM'), '9 AM - 11 AM');

assert.equal(normalizeSpokenTimeList('9 AM,9:30 AM, or 10 AM'), '9 AM, 9:30 AM, or 10 AM');
