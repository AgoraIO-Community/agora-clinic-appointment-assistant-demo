import assert from 'node:assert/strict';
import { validateFeedback, type FeedbackAnswers } from '../lib/demo-feedback';

const empty: FeedbackAnswers = { wantToBuild: '', email: '' };
assert.match(validateFeedback(empty) ?? '', /at least one question/, 'An empty form cannot be sent.');
assert.match(validateFeedback({ ...empty, wantToBuild: '   ' }) ?? '', /at least one question/, 'Whitespace is not an answer.');
assert.equal(validateFeedback({ ...empty, rating: 'poor' }), null);
assert.equal(validateFeedback({ ...empty, wantToBuild: 'A phone agent for clinic bookings' }), null, 'The use-case request needs only the second question.');
assert.match(validateFeedback({ ...empty, rating: 'good', email: 'not-an-email' }) ?? '', /valid email/);
assert.match(validateFeedback({ ...empty, wantToBuild: 'x'.repeat(1001) }) ?? '', /under 1000/);

console.log('Feedback form validation passed.');
