import type { RTMClient, RTMEvents } from 'agora-rtm';
import { clinicRequest } from '@/lib/clinic-client';
import type { Appointment, Slot, SlotSearch } from '@/lib/clinic-schedule';
import type { ClinicVerificationState } from './ClinicVerification';

export type ClinicSnapshot = {
  appointment: Appointment | null;
  shownAt?: number;
  checking: boolean;
  bookingReview?: { id: string; summary: string; kind?: 'book' | 'reschedule' | 'update' | 'cancel'; awaitingDecision?: boolean } | null;
  edit?: {
    editing: boolean;
    version: number;
    patientName: string;
    maskedEmail: string;
    reference?: string;
    slotId?: string;
    date?: string;
    time?: string;
    department?: Appointment['department'];
    visitType?: Appointment['visitType'];
    reasonForVisit?: string;
  };
  operationMessage?: string;
  contactName?: string;
  frontDesk: boolean;
  options?: Slot[];
  selectedSlot?: Slot | null;
  search?: SlotSearch | null;
  offerExpired?: boolean;
  offerTruncated?: boolean;
  offerExpiresAt?: number | null;
  availabilityPending?: boolean;
  appointments?: Appointment[];
  revision?: number;
  verification?: ClinicVerificationState;
};

/** RTM invalidates the view; only an authenticated server read supplies state. */
export function createClinicSnapshotSync({ session, channel, rtmClient, onSnapshot, onError, onLoading }: {
  session: string;
  channel?: string;
  rtmClient: Pick<RTMClient, 'addEventListener' | 'removeEventListener'> | null;
  onSnapshot: (snapshot: ClinicSnapshot) => void;
  onError: (failed: boolean) => void;
  onLoading: (loading: boolean) => void;
}) {
  const controller = new AbortController();
  let pending = false;
  let queued = false;
  let revision = -1;
  let lastEventRevision = -1;
  let notificationTimer: ReturnType<typeof setTimeout> | undefined;
  const expectedSessionId = session.split('.')[0];

  async function checkReceipt() {
    if (controller.signal.aborted) return;
    if (pending) { queued = true; return; }
    pending = true;
    onLoading(true);
    try {
      const result = await clinicRequest<ClinicSnapshot>({ action: 'receipt' }, session, controller.signal);
      if (controller.signal.aborted) return;
      if (result.revision !== undefined && result.revision < revision) return;
      revision = result.revision ?? revision;
      lastEventRevision = revision;
      onSnapshot(result);
      onError(false);
    } catch {
      if (!controller.signal.aborted) onError(true);
    } finally {
      pending = false;
      if (!controller.signal.aborted) {
        onLoading(false);
        if (queued) { queued = false; void checkReceipt(); }
      }
    }
  }
  const refresh = () => { void checkReceipt(); };
  const onMessage = (event: RTMEvents.MessageEvent) => {
    if (event.channelName !== channel || event.publisher !== 'clinic-server') return;
    try {
      const message = typeof event.message === 'string' ? event.message : new TextDecoder().decode(event.message);
      const data = JSON.parse(message);
      if (data?.type !== 'clinic.snapshot.changed' || data.sessionId !== expectedSessionId
        || !Number.isSafeInteger(data.revision) || data.revision <= Math.max(revision, lastEventRevision)) return;
      lastEventRevision = data.revision;
      // Collapse bursts into a single read; if a read is in flight, queue one
      // follow-up so a later commit cannot be lost behind an older response.
      if (!notificationTimer) notificationTimer = setTimeout(() => {
        notificationTimer = undefined;
        refresh();
      }, 150);
    } catch { /* Other messages belong to the conversation toolkit. */ }
  };
  const onStatus = (event: RTMEvents.LinkStateEvent) => {
    if (event.currentState === 'CONNECTED') refresh();
  };
  rtmClient?.addEventListener('message', onMessage);
  rtmClient?.addEventListener('linkState', onStatus);
  return {
    refresh,
    dispose() {
      controller.abort();
      clearTimeout(notificationTimer);
      rtmClient?.removeEventListener('message', onMessage);
      rtmClient?.removeEventListener('linkState', onStatus);
    },
  };
}
