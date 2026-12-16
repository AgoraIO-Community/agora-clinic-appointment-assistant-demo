import { TurnStatus, type TranscriptHelperItem, type UserTranscription, type AgentTranscription } from 'agora-agent-client-toolkit';
import { normalizeTimestampMs } from '../lib/conversation';
import type { InspectionMessage } from '../lib/inspection';

type Item = TranscriptHelperItem<Partial<UserTranscription | AgentTranscription>>;
type CaptionTurn = InspectionMessage & { uid: string; turnId: number; final: boolean };

/** Each TEXT callback contains the whole history. Each stream's text is its latest snapshot. */
export function clinicCaptionTurns(history: Item[], agentUID: string, interruptedTurns?: ReadonlySet<number>) {
  const turns: CaptionTurn[] = [];
  for (const item of history) {
    if (!item.text?.trim()) continue;
    const uid = String(item.uid);
    const agent = uid === agentUID;
    const meta = item.metadata;
    const status = meta && 'turn_status' in meta ? meta.turn_status : undefined;
    const final = agent ? status === TurnStatus.END : !!(meta && 'final' in meta && meta.final);
    const interrupted = status === TurnStatus.INTERRUPTED || item.status === TurnStatus.INTERRUPTED || (agent && !!interruptedTurns?.has(item.turn_id));
    const streaming = !interrupted && (meta && 'final' in meta ? !meta.final : (status ?? item.status) === TurnStatus.IN_PROGRESS);
    const previous = turns.at(-1);
    if (previous && previous.uid === uid && previous.turnId === item.turn_id) {
      previous.text += ' ' + item.text;
      previous.interrupted ||= interrupted;
      previous.streaming = streaming;
      previous.final = final;
    } else {
      turns.push({ id: `${uid}-${item.turn_id}-${item.stream_id}`, uid, turnId: item.turn_id,
        role: agent ? 'agent' : 'user', text: item.text, createdAt: normalizeTimestampMs(item._time),
        streaming, interrupted, final });
    }
  }
  return turns;
}

export function clinicBookingReply(turns: CaptionTurn[], localUID: string) {
  const index = turns.findLastIndex(item => item.uid === localUID);
  const answer = turns[index];
  const review = turns[index - 1];
  if (!answer?.final || answer.interrupted || review?.role !== 'agent' || !review.final || review.interrupted) return null;
  return { turnId: answer.turnId, answerAt: answer.createdAt, readBack: review.text, reply: answer.text };
}
