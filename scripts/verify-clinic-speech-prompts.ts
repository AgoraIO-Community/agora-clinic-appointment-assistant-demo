import assert from 'node:assert/strict';
import { getClinicSpeechSuggestions } from '../lib/clinic-speech-prompts';
import type { Slot } from '../lib/clinic-schedule';

const slot: Slot = {
  id: 'visible-slot',
  department: 'adult',
  date: '2030-01-10',
  time: '10:00',
  startsAt: '2030-01-10T15:00:00.000Z',
  endsAt: '2030-01-10T15:30:00.000Z',
};
const ready = {
  active: true,
  activityState: 'listening' as const,
  micEnabled: true,
  agentTurnFinished: true,
  userSpeaking: false,
};

const search = { department: 'adult' as const, visitType: 'general_consultation' as const, date: slot.date, period: 'morning', preferredTime: '', avoidTimes: [] };
const slotSuggestion = getClinicSpeechSuggestions({ ...ready, agentQuestion: 'Which opening works for you?', search, options: [slot] });
assert.deepEqual(slotSuggestion, ['Thursday at 10 AM works.']);

assert.deepEqual(getClinicSpeechSuggestions({ ...ready, agentQuestion: 'Would you like to book this appointment?', bookingReview: { kind: 'book' } }), ['Book this appointment.']);

const editSuggestions = getClinicSpeechSuggestions({ ...ready, agentQuestion: 'Would you like to keep the original time or change it?', bookingReview: { kind: 'reschedule' }, selectedSlot: slot });
assert.deepEqual(editSuggestions, ['Keep the original time.', 'Change it to Thursday at 10 AM.']);

assert.deepEqual(getClinicSpeechSuggestions({ ...ready, operationMessage: 'The result is still unknown.' }), ['Check the result.']);

assert.deepEqual(getClinicSpeechSuggestions({ ...ready, agentQuestion: 'Is this for an adult or a child under eighteen?' }), [
  "It's for an adult.",
  "It's for a child.",
]);
assert.deepEqual(getClinicSpeechSuggestions({ ...ready, activityState: 'idle', agentQuestion: 'Is this for an adult or a child under eighteen?' }), [
  "It's for an adult.",
  "It's for a child.",
]);
assert.deepEqual(getClinicSpeechSuggestions({ ...ready, agentQuestion: 'Is this an initial visit or a follow-up visit?' }), [
  "It's an initial visit.",
  "It's a follow-up visit.",
]);

assert.deepEqual(getClinicSpeechSuggestions({ ...ready, agentQuestion: 'What brings you in today?' }), [
  'I need a routine checkup.',
  "I'd like to ask about preparation.",
]);
assert.deepEqual(getClinicSpeechSuggestions({ ...ready, agentQuestion: 'What should I bring?', }), ['What should I bring?']);

assert.deepEqual(getClinicSpeechSuggestions({ ...ready, userSpeaking: true, bookingReview: { kind: 'book' } }), []);
assert.deepEqual(getClinicSpeechSuggestions({ ...ready, pending: true, bookingReview: { kind: 'book' } }), []);
assert.deepEqual(getClinicSpeechSuggestions({ ...ready, checkingBooking: true, operationMessage: 'The result is still unknown.' }), []);
assert.deepEqual(getClinicSpeechSuggestions({ ...ready, appointment: { ...slot, reference: 'CLINIC-1', visitType: 'general_consultation', bookedAt: 0, patientName: 'Sample Caller' } }), []);

console.log('Clinic speech prompt state, slot, confirmation, edit and recovery checks passed.');

