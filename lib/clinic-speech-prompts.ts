import type { AgentSignalState } from './agent-signal';
import { CLINIC_TIME_ZONE, type Appointment, type Slot, type SlotSearch } from './clinic-schedule';

export type ClinicSpeechPromptTranscript = {
  agentQuestion?: string;
  agentTurnId?: number;
  agentTurnFinished: boolean;
  userSpeaking: boolean;
};

export type ClinicSpeechPromptContext = ClinicSpeechPromptTranscript & {
  active: boolean;
  ending?: boolean;
  activityState: AgentSignalState;
  micEnabled: boolean;
  connectionError?: boolean;
  appointment?: Appointment;
  selectedSlot?: Slot;
  options?: readonly Slot[];
  search?: SlotSearch;
  bookingReview?: { kind?: 'book' | 'reschedule' | 'update' | 'cancel' } | null;
  edit?: { editing?: boolean };
  pending?: boolean;
  checkingBooking?: boolean;
  operationMessage?: string;
  choiceError?: string;
  receiptError?: boolean;
};

const VISIT_REASON_SUGGESTIONS = [
  'I need a routine checkup.',
  "I'd like to ask about preparation.",
];

const AGE_GROUP_SUGGESTIONS = [
  "It's for an adult.",
  "It's for a child.",
];

const VISIT_STAGE_SUGGESTIONS = [
  "It's an initial visit.",
  "It's a follow-up visit.",
];

function formatSlotForSpeech(slot: Slot) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: CLINIC_TIME_ZONE,
    weekday: 'long',
    hour: 'numeric',
    minute: '2-digit',
  }).formatToParts(new Date(slot.startsAt));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? '';
  const minute = get('minute');
  return `${get('weekday')} at ${get('hour')}${minute === '00' ? '' : `:${minute}`} ${get('dayPeriod')}`;
}

function isAdministrativeQuestion(question: string) {
  return /\b(bring|prepar|arrive|arrival|address|location|hours|open)\b/i.test(question);
}

function isVisitReasonQuestion(question: string) {
  return /\b(visit type|kind of visit|type of visit|reason|what brings|purpose|checkup|preparation)\b/i.test(question);
}

function isAgeGroupQuestion(question: string) {
  return /\b(adult|child|children|under eighteen|under 18|pediatric)\b/i.test(question);
}

function isVisitStageQuestion(question: string) {
  return /\b(initial|follow[- ]?up|new patient|returning)\b/i.test(question);
}

function isSlotQuestion(question: string) {
  return /\b(opening|time|slot|when|which day|available|availability|choose|work for you|prefer)\b/i.test(question);
}

function isBookingConfirmationQuestion(question: string) {
  return /\b(book|confirm|appointment|schedule|keep|change|original|time)\b/i.test(question);
}

function isUncertainResult(context: ClinicSpeechPromptContext) {
  return /\b(result|request)\b.*\b(unknown|uncertain|check)|\bunknown\b/i.test(
    `${context.operationMessage ?? ''} ${context.choiceError ?? ''}`,
  );
}

/**
 * Build read-only voice examples from the committed clinic snapshot and the
 * latest completed agent question. The returned strings are UI copy only.
 */
export function getClinicSpeechSuggestions(context: ClinicSpeechPromptContext): string[] {
  if (
    !context.active ||
    context.ending ||
    context.connectionError ||
    !context.agentTurnFinished ||
    context.userSpeaking ||
    !context.micEnabled ||
    !['listening', 'idle'].includes(context.activityState) ||
    context.pending ||
    context.checkingBooking ||
    context.receiptError ||
    context.edit?.editing
  ) return [];

  if (isUncertainResult(context)) return ['Check the result.'];

  const question = context.agentQuestion ?? '';
  if (isAgeGroupQuestion(question)) return [...AGE_GROUP_SUGGESTIONS];
  if (isVisitStageQuestion(question)) return [...VISIT_STAGE_SUGGESTIONS];
  if (context.bookingReview?.kind === 'reschedule' || context.bookingReview?.kind === 'update') {
    if (!isBookingConfirmationQuestion(question)) return [];
    const suggestions = ['Keep the original time.'];
    if (context.selectedSlot) suggestions.push(`Change it to ${formatSlotForSpeech(context.selectedSlot)}.`);
    return suggestions;
  }

  if (context.bookingReview?.kind === 'book' || context.selectedSlot) {
    return isBookingConfirmationQuestion(question) ? ['Book this appointment.'] : [];
  }
  if (context.bookingReview?.kind === 'cancel' || context.appointment) return [];

  if (context.options?.length && context.search && isSlotQuestion(question)) {
    const visibleOpening = context.options[0];
    return [`${formatSlotForSpeech(visibleOpening)} works.`];
  }

  if (isAdministrativeQuestion(question)) return ['What should I bring?'];
  if (isVisitReasonQuestion(question)) return [...VISIT_REASON_SUGGESTIONS];
  return [];
}

