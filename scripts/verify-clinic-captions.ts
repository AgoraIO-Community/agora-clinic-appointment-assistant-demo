import { normalizeTranscript } from '../lib/conversation';
import assert from 'node:assert/strict';
import { CovSubRenderController, MessageType, TranscriptHelperMode, TurnStatus, type TranscriptHelperItem, type UserTranscription, type AgentTranscription } from 'agora-agent-client-toolkit';
import { clinicBookingReply, clinicCaptionTurns } from '../components/clinic-caption-turn';
type Item = TranscriptHelperItem<Partial<UserTranscription | AgentTranscription>>;
const user: Item = { uid: '101', turn_id: 1, stream_id: 1, _time: 1, text: 'I would like', status: TurnStatus.END, metadata: { final: false } };
const agent: Item = { ...user, uid: '100', text: 'We have openings.', metadata: { turn_status: TurnStatus.END } };
const captions = (items: Item[]) => clinicCaptionTurns(items, '100');
assert.equal(captions([user])[0].streaming, true, 'TEXT helper END does not finalize a partial');
assert.equal(captions([{ ...user, metadata: { final: true } }])[0].streaming, false);
assert.equal(captions([{ ...agent, metadata: { turn_status: TurnStatus.INTERRUPTED } }])[0].interrupted, true);
assert.deepEqual(captions([]), []);

const review = { ...agent, text: 'For Sample Caller, I have your initial visit. Shall I book this appointment?', metadata: { turn_status: TurnStatus.END } };
const answer = { ...user, turn_id: 3, text: 'Yes, book it.', metadata: { final: true } };
assert.deepEqual(clinicBookingReply(captions([review, answer]), '101'), { turnId: 3, answerAt: 1000, readBack: review.text, reply: answer.text });
assert.equal(clinicBookingReply(captions([review, { ...answer, metadata: { final: false } }]), '101'), null);
assert.equal(clinicBookingReply(captions([{ ...review, metadata: { turn_status: TurnStatus.INTERRUPTED } }, answer]), '101')?.readBack, review.text);
// The server validates the reviewed facts before accepting the reported answer.

// Send protocol messages through the project's pinned SDK, including its uid=0 remap and TEXT snapshots.
const controller = new CovSubRenderController();
controller.setMode(TranscriptHelperMode.TEXT);
const snapshot = () => captions(normalizeTranscript(controller.chatHistory, '101', '100'));
const base = { turn_id: 7, stream_id: 0, user_id: '100', start_ms: 0, duration_ms: 30, language: 'en-US', words: null };
function receiveUser(text: string, final: boolean) {
  controller.handleMessage({ ...base, object: MessageType.USER_TRANSCRIPTION, text, final }, { publisher: '100' });
}
function receiveAgent(text: string, seq: number, status: TurnStatus, stream = 0, turn = 7) {
  controller.handleMessage({ ...base, object: MessageType.AGENT_TRANSCRIPTION, turn_id: turn, stream_id: stream,
    turn_seq_id: seq, turn_status: status, quiet: false, text }, { publisher: '100' });
}
receiveUser('I need', false);
assert.equal(snapshot()[0].streaming, true);
receiveUser('I need a visit.', true);
receiveAgent('Monday', 0, TurnStatus.IN_PROGRESS);
receiveAgent('Monday at nine.', 1, TurnStatus.IN_PROGRESS);
assert.equal(snapshot()[1].text, 'Monday at nine.');
receiveAgent('Monday at nine.', 2, TurnStatus.END);
receiveAgent('Shall I book this appointment?', 0, TurnStatus.END, 1);
assert.deepEqual(snapshot().map(({ role, text, streaming }) => [role, text, streaming]), [
  ['user', 'I need a visit.', false], ['agent', 'Monday at nine. Shall I book this appointment?', false],
]);
controller.handleMessage({ ...base, turn_id: 8, object: MessageType.USER_TRANSCRIPTION, text: 'Yes, book it.', final: true }, { publisher: '100' });
assert.deepEqual(clinicBookingReply(snapshot(), '101'), { turnId: 8, answerAt: snapshot().at(-1)?.createdAt, readBack: 'Monday at nine. Shall I book this appointment?', reply: 'Yes, book it.' });
receiveAgent('Let me', 0, TurnStatus.INTERRUPTED, 0, 8);
receiveAgent('Another turn.', 0, TurnStatus.END, 0, 9);
assert.equal(snapshot().length, 5);
assert.equal(snapshot()[3].interrupted, true);
const interrupted = clinicCaptionTurns(normalizeTranscript(controller.chatHistory, '101', '100'), '100', new Set([7]));
assert.equal(clinicBookingReply(interrupted, '101')?.reply, 'Yes, book it.');
assert.equal(snapshot()[0].text, 'I need a visit.');
controller.cleanup();
console.log('Clinic TEXT protocol, complete turn history, interruptions and booking review passed.');
