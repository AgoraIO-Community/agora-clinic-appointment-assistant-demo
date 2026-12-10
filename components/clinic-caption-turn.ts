import { TurnStatus, type TranscriptHelperItem, type UserTranscription, type AgentTranscription } from 'agora-agent-client-toolkit';
import { BOOKING_QUESTION, spokenWords } from '../lib/clinic-consent';
import type { ClinicCaptionTurn } from './ClinicCaptions';

/** TEXT mode marks helper items END; metadata retains actual partial/final state. */
export function latestClinicCaptionTurn(
  transcript: TranscriptHelperItem<Partial<UserTranscription | AgentTranscription>>[],
  agentUID: string,
): ClinicCaptionTurn | null {
  const item = [...transcript].reverse().find(entry => typeof entry.text === 'string' && entry.text.trim());
  if (!item) return null;
  const metadata = item.metadata;
  const status = metadata && 'turn_status' in metadata && typeof metadata.turn_status === 'number'
    ? metadata.turn_status : item.status;
  const partial = metadata && 'final' in metadata && typeof metadata.final === 'boolean'
    ? !metadata.final : status === TurnStatus.IN_PROGRESS;
  return { id: `${item.uid}-${item.turn_id}-${item.stream_id}`, role: String(item.uid) === agentUID ? 'agent' : 'user',
    text: item.text, partial, interrupted: status === TurnStatus.INTERRUPTED };
}

/** A completed review and its immediately following final local reply, in SDK order. */
export function clinicBookingReply(
  transcript: TranscriptHelperItem<Partial<UserTranscription | AgentTranscription>>[],
  localUID: string,
  agentUID: string,
) {
  const index = transcript.findLastIndex(item => String(item.uid) === localUID);
  const answer = transcript[index];
  const review = transcript[index - 1];
  if (!answer?.metadata || !('final' in answer.metadata) || answer.metadata.final !== true ||
      !review || String(review.uid) !== agentUID || !review.metadata || !('turn_status' in review.metadata) ||
      review.metadata.turn_status !== TurnStatus.END || !review.text || !answer.text ||
      !spokenWords(review.text).endsWith(spokenWords(BOOKING_QUESTION))) return null;
  return { turnId: answer.turn_id, readBack: review.text, reply: answer.text };
}
