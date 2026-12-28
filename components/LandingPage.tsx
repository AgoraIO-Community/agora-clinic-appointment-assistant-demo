'use client';

import { observeRecipePreview } from '@/lib/recipe-embed';
import { type ReactNode } from 'react';
import { EMPTY_INSPECTION, type InspectionSnapshot } from '@/lib/inspection';
import type { AgentSignalSnapshot } from '@/lib/agent-signal';
import { FeedbackDrawer, PostCallFeedback } from './DemoFeedback';
import { ScenarioIdentity } from './ScenarioIdentity';
import { Dialog } from './ui/dialog';
import { ScenarioFaq } from './ScenarioFaq';
import { ConversationWorkspace } from './ConversationWorkspace';
import { QuickstartPreCallCard } from './QuickstartPreCallCard';
import { ScenarioInspector } from './ScenarioInspector';
import { DeveloperGuide } from './DeveloperGuide';
import { type ConversationPanelProps } from './agent-ui/conversation-panel';
import { Button } from './ui/button';
import { ClinicCaptions } from './ClinicCaptions';
import { ClinicAppointmentWorkspace } from './ClinicAppointmentWorkspace';
import type { VisitAction } from './ClinicVisitEditor';
import { getClinicContactErrors } from '@/lib/clinic-intake';
import { clinicRequest } from '@/lib/clinic-client';
import { ClinicContactFields, type ClinicContact } from './ClinicContactFields';
import { ClinicVerification, type ClinicVerificationState } from './ClinicVerification';
import { createClinicSnapshotSync, type ClinicSnapshot } from './clinic-snapshot-sync';
import { CLINIC_FRONT_DESK, type Appointment, type Slot, type SlotSearch } from '@/lib/clinic-schedule';
import { ClinicSpeechPrompt } from './ClinicSpeechPrompt';
import { getClinicSpeechSuggestions, type ClinicSpeechPromptTranscript } from '@/lib/clinic-speech-prompts';

import { useState, useRef, Suspense, useEffect, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { getScenarioPresentation } from '@/lib/presentation';
import type { RTMClient } from 'agora-rtm';
import type {
  AgoraTokenData,
  ClientStartRequest,
  AgentResponse,
  AgoraRenewalTokens,
} from '../types/conversation';
import { ErrorBoundary } from './ErrorBoundary';
import { LoadingSkeleton } from './LoadingSkeleton';

// Dynamically import the ConversationComponent with ssr disabled
const ConversationComponent = dynamic(() => import('./ConversationComponent'), {
  ssr: false,
});

// Dynamically import AgoraRTCProvider (browser-only).
// The AgoraVoiceAI toolkit is initialized inside ConversationComponent after
// the RTC join succeeds, so this wrapper only needs to provide the RTC client.
const AgoraProvider = dynamic(
  async () => {
    const { AgoraRTCProvider, default: AgoraRTC } =
      await import('agora-rtc-react');
    return {
      default: function AgoraProviders({
        children,
      }: {
        children: React.ReactNode;
      }) {
        // useRef persists across StrictMode's simulated unmount/remount, so only
        // one RTC client is ever created per session (useMemo creates two in StrictMode).
        const clientRef = useRef<ReturnType<
          typeof AgoraRTC.createClient
        > | null>(null);
        if (!clientRef.current) {
          clientRef.current = AgoraRTC.createClient({
            mode: 'rtc',
            codec: 'vp8',
          });
        }
        return (
          <AgoraRTCProvider client={clientRef.current}>
            {children}
          </AgoraRTCProvider>
        );
      },
    };
  },
  { ssr: false },
);

const SESSION_LIMIT_MS = 10 * 60 * 1000;

type ClinicConfig = {
  provider: 'cal';
  contactRequired: boolean;
  bookingEnabled: boolean;
  verificationMode: string;
  rtmUpdates: boolean;
};


export default function LandingPage() {
  const [showConversation, setShowConversation] = useState(false);
  const [clinicSession, setClinicSession] = useState<string>();
  const [appointment, setAppointment] = useState<Appointment>();
  const [bookingReview, setBookingReview] = useState<ClinicSnapshot['bookingReview']>();
  const [checkingBooking, setCheckingBooking] = useState(false);
  const [showFrontDesk, setShowFrontDesk] = useState(false);
  const [clinicConfig, setClinicConfig] = useState<ClinicConfig>();
  const [clinicConfigError, setClinicConfigError] = useState(false);
  const [contact, setContact] = useState<ClinicContact>({ patientName: '', email: '' });
  const [contactSaving, setContactSaving] = useState(false);
  const [contactSaveError, setContactSaveError] = useState('');
  const verifiedContact = useRef<{ email: string; expiresAt: number } | undefined>(undefined);
  const [showContactErrors, setShowContactErrors] = useState(false);
  const clinicContact = { patientName: contact.patientName.trim(), email: contact.email.trim() };
  const contactErrors = getClinicContactErrors(clinicContact);
  const [options, setOptions] = useState<Slot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<Slot>();
  const [search, setSearch] = useState<SlotSearch>();
  const [offerExpired, setOfferExpired] = useState(false);
  const [offerTruncated, setOfferTruncated] = useState(false);
  const [offerExpiresAt, setOfferExpiresAt] = useState<number | null>(null);
  const [availabilityPending, setAvailabilityPending] = useState(false);
  const [choicePending, setChoicePending] = useState(false);
  const [choiceError, setChoiceError] = useState('');
  const [retryIntent, setRetryIntent] = useState<string>();
  const activeClinicSession = useRef<string | undefined>(undefined);
  useEffect(() => {
    activeClinicSession.current = showConversation ? clinicSession : undefined;
    return () => { activeClinicSession.current = undefined; };
  }, [showConversation, clinicSession]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [verification, setVerification] = useState<ClinicVerificationState>();
  const [receiptError, setReceiptError] = useState(false);
  const [refreshingReceipt, setRefreshingReceipt] = useState(false);
  const [edit, setEdit] = useState<ClinicSnapshot['edit']>();
  const [operationMessage, setOperationMessage] = useState<string>();
  const [rtmUpdates, setRtmUpdates] = useState(false);
  const snapshotSync = useRef<ReturnType<typeof createClinicSnapshotSync> | null>(null);
  const refreshReceipt = useCallback(() => snapshotSync.current?.refresh(), []);
  const ui = useScenarioUi();
  const [buildOpen, setBuildOpen] = useState(false);
  const buildTrigger = useRef<HTMLButtonElement>(null);

  const openBuild: React.MouseEventHandler<HTMLButtonElement> = (event) => {
    buildTrigger.current = event.currentTarget;
    setBuildOpen(true);
  };

  const restoreBuildFocus = (event: Event) => {
    if (buildTrigger.current?.isConnected) {
      event.preventDefault();
      buildTrigger.current.focus();
    }
  };
  const endSession = ui.end;
  const [endedByTimeout, setEndedByTimeout] = useState(false);
  const [sessionTimeRemaining, setSessionTimeRemaining] = useState(SESSION_LIMIT_MS / 1000);
  const [ending, setEnding] = useState(false);
  const stopInFlight = useRef(false);

  // Preload heavy modules on mount so they're already cached when the user
  // clicks "Try it Now" — eliminates the ~1.8s dynamic-import delay.
  useEffect(() => {
    import('agora-rtc-react').catch(() => {});
    import('agora-rtm').catch(() => {});
  }, []);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [agoraData, setAgoraData] = useState<AgoraTokenData | null>(null);
  const [rtmClient, setRtmClient] = useState<RTMClient | null>(null);
  const [agentJoinError, setAgentJoinError] = useState(false);
  const [speechPromptTranscript, setSpeechPromptTranscript] = useState<ClinicSpeechPromptTranscript>();

  const loadClinicConfig = useCallback(async (signal?: AbortSignal) => {
    setClinicConfigError(false);
    try {
      const response = await fetch('/api/clinic/config', { signal, cache: 'no-store' });
      if (!response.ok) throw new Error('Clinic configuration unavailable');
      const result = await response.json() as ClinicConfig;
      if (result.provider !== 'cal') throw new Error('Invalid clinic configuration');
      if (!signal?.aborted) setClinicConfig(result);
    } catch {
      if (!signal?.aborted) setClinicConfigError(true);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadClinicConfig(controller.signal);
    return () => controller.abort();
  }, [loadClinicConfig]);

  useEffect(() => {
    if (!showConversation || !clinicSession) return;
    const sync = createClinicSnapshotSync({
      session: clinicSession, channel: agoraData?.channel, rtmClient,
      onSnapshot: result => {
        setAppointment(result.appointment ?? undefined);
        setSelectedSlot(result.selectedSlot ?? undefined);
        setSearch(result.search ?? undefined);
        setOfferExpired(!!result.offerExpired);
        setOfferTruncated(!!result.offerTruncated);
        setOfferExpiresAt(result.offerExpiresAt ?? null);
        setAvailabilityPending(!!result.availabilityPending);
        setCheckingBooking(result.checking);
        setBookingReview(result.bookingReview);
        setEdit(result.edit);
        setOperationMessage(result.operationMessage);
        setShowFrontDesk(result.frontDesk);
        setOptions(result.options ?? []);
        setAppointments(result.appointments ?? []);
        setVerification(result.verification);
        // Keep the proposed address local until its separate grant becomes the call's active grant.
        const candidate = verifiedContact.current;
        const email = candidate && result.verification?.status === 'verified' &&
          candidate.expiresAt === result.verification.expiresAt ? candidate.email : undefined;
        if (email) verifiedContact.current = undefined;
        if (result.contactName) setContact(previous => ({
          patientName: result.contactName ?? previous.patientName, email: email ?? previous.email,
        }));
      },
      onError: setReceiptError,
      onLoading: setRefreshingReceipt,
    });
    snapshotSync.current = sync;
    const onVisible = () => { if (document.visibilityState === 'visible') sync.refresh(); };
    window.addEventListener('focus', sync.refresh);
    document.addEventListener('visibilitychange', onVisible);
    sync.refresh();
    return () => {
      snapshotSync.current = null;
      sync.dispose();
      window.removeEventListener('focus', sync.refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [showConversation, clinicSession, rtmClient, agoraData?.channel]);

  // Without server push, a voice response is an opportunity to read the committed tool result.
  useEffect(() => {
    if (!rtmUpdates && (ui.activity.state === 'speaking' || ui.activity.state === 'listening')) {
      snapshotSync.current?.refresh();
    }
  }, [rtmUpdates, ui.activity.state]);

  useEffect(() => {
    if (!showConversation || !offerExpiresAt) return;
    const timer = window.setTimeout(() => {
      setOptions([]);
      setSelectedSlot(undefined);
      setOfferExpired(true);
    }, Math.max(0, offerExpiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [showConversation, offerExpiresAt]);

  const handleStartConversation = async () => {
    if (isLoading || showConversation) return;
    if (!clinicConfig || clinicConfigError) return;
    if (clinicConfig.contactRequired && contactErrors) {
      setShowContactErrors(true);
      return;
    }
    setShowContactErrors(false);
    setClinicSession(undefined);
    verifiedContact.current = undefined;
    setAppointment(undefined);
    setCheckingBooking(false);
    setBookingReview(null);
    setEdit(undefined);
    setOperationMessage(undefined);
    setShowFrontDesk(false);
    setSelectedSlot(undefined);
    setSearch(undefined);
    setOfferExpired(false);
    setOfferTruncated(false);
    setOfferExpiresAt(null);
    setAvailabilityPending(false);
    setChoiceError('');
    setRetryIntent(undefined);
    setChoicePending(false);
    setOptions([]);
    setAppointments([]);
    setVerification(undefined);
    setSpeechPromptTranscript(undefined);
    setReceiptError(false);
    setEndedByTimeout(false);
    setSessionTimeRemaining(SESSION_LIMIT_MS / 1000);
    setIsLoading(true);
    ui.start();
    setError(null);
    setAgentJoinError(false);

    try {
      // 1. Fetch RTC token + channel
      // console.log('Fetching Agora token...');
      const agoraResponse = await fetch('/api/generate-agora-token');
      const responseData = await agoraResponse.json();
      // console.log('Agora token response: uid =', responseData.uid, 'channel =', responseData.channel);

      if (!agoraResponse.ok) {
        throw new Error(
          `Failed to generate Agora token: ${JSON.stringify(responseData)}`,
        );
      }

      // 2. Run agent invite and RTM setup in parallel — both only need the token response.
      //    RTM must be ready before ConversationComponent mounts so AgoraVoiceAI
      //    can subscribe immediately. Agent invite is non-fatal.
      const [agentData, rtm] = await Promise.all([
        // 2a. Start the AI agent
        fetch('/api/invite-agent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requester_id: responseData.uid,
            channel_name: responseData.channel,
            ...(clinicConfig.contactRequired ? { clinicContact } : {}),
          } as ClientStartRequest),
        })
          .then(async (res) => {
            if (!res.ok) {
              setAgentJoinError(true);
              return null;
            }
            const agent = (await res.json()) as AgentResponse;
            if (!agent.agent_uid) setAgentJoinError(true);
            return agent;
          })
          .catch((err) => {
            console.error('Failed to start conversation with agent:', err);
            setAgentJoinError(true);
            return null;
          }),

        // 2b. Set up RTM (dynamically imported to keep it client-only)
        (async () => {
          const { default: AgoraRTM } = await import('agora-rtm');
          const rtm: RTMClient = new AgoraRTM.RTM(
            process.env.NEXT_PUBLIC_AGORA_APP_ID!,
            responseData.uid,
          );
          await rtm.login({ token: responseData.token });
          await rtm.subscribe(responseData.channel);
          // console.log('RTM ready, channel:', responseData.channel);
          return rtm;
        })(),
      ]);

      // 3. All dependencies ready — store state and show conversation
      setRtmClient(rtm);
      if (agentData?.bookingEnabled) setClinicSession(agentData.clinicSession);
      setRtmUpdates(agentData?.rtmUpdates === true);
      setAgoraData({
        ...responseData,
        agentId: agentData?.agent_id,
        agentUid: agentData?.agent_uid,
        startedAt: Date.now(),
      });
      setShowConversation(true);
    } catch (err) {
      setError(`Could not connect to ${getScenarioPresentation().name}. Please try again.`);
      console.error('Error starting conversation:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const saveContactForAppointment = async () => {
    if (!clinicSession || contactSaving) return;
    if (contactErrors) {
      setShowContactErrors(true);
      return;
    }
    const session = clinicSession;
    setContactSaving(true);
    setContactSaveError('');
    try {
      const result = await clinicRequest<{ status: string; error?: string }>({
        action: 'set_contact', patientName: clinicContact.patientName, email: clinicContact.email,
      }, session);
      if (result.status !== 'contact_updated') throw new Error(result.error || 'Could not save the appointment contact.');
      setShowContactErrors(false);
      refreshReceipt();
      await sendClinicIntent('I saved my contact details on screen. Use the current contact for my appointment request.', session);
    } catch (error) {
      if (activeClinicSession.current === session) setContactSaveError(error instanceof Error ? error.message : 'Could not save the appointment contact.');
    } finally {
      if (activeClinicSession.current === session) setContactSaving(false);
    }
  };

  const handleTokenWillExpire = useCallback(
    async (uid: string): Promise<AgoraRenewalTokens> => {
      try {
        const channel = agoraData?.channel;
        if (!channel) {
          throw new Error('Missing channel for token renewal');
        }

        // RTC and RTM tokens are renewed independently:
        //   - RTC uses the browser client's assigned UID (passed in from ConversationComponent).
        //   - RTM uses the same UID that was used during RTM login (agoraData.uid).
        // Both are fetched in parallel to stay within the token-expiry grace-period window.
        const [rtcResponse, rtmResponse] = await Promise.all([
          fetch(`/api/generate-agora-token?channel=${channel}&uid=${uid}`),
          fetch(`/api/generate-agora-token?channel=${channel}&uid=${agoraData.uid}`),
        ]);
        const [rtcData, rtmData] = await Promise.all([
          rtcResponse.json(),
          rtmResponse.json(),
        ]);

        if (!rtcResponse.ok || !rtmResponse.ok) {
          throw new Error('Failed to generate renewal tokens');
        }

        return {
          rtcToken: rtcData.token,
          rtmToken: rtmData.token,
        };
      } catch (error) {
        console.error('Error renewing token:', error);
        throw error;
      }
    },
    [agoraData],
  );

  const handleEndConversation = useCallback(async () => {
    if (stopInFlight.current) return;
    stopInFlight.current = true;
    setEnding(true);
    setError(null);
    try {
      if (agoraData?.agentId) {
        const response = await fetch('/api/stop-conversation', {
          keepalive: true,
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agent_id: agoraData.agentId }),
        });
        const result = await response.json();
        if (!response.ok || result.success !== true)
          throw new Error('Agent stop failed');
      }
      activeClinicSession.current = undefined;
      await rtmClient
        ?.logout()
        .catch((err) => console.error('RTM logout error:', err));
      setRtmClient(null);
      setAgoraData(null);
      setChoicePending(false);
      setChoiceError('');
      setRetryIntent(undefined);
      setShowConversation(false);
      setEndedByTimeout(
        agoraData?.startedAt != null &&
          Date.now() >= agoraData.startedAt + SESSION_LIMIT_MS,
      );
      endSession();
    } catch (err) {
      console.error('Error ending voice session:', err);
      setError(
        'Could not end the conversation. Your session is still open. Try ending it again.',
      );
    } finally {
      stopInFlight.current = false;
      setEnding(false);
    }
  }, [agoraData, rtmClient, endSession]);

  // Closing the parent preview can remove the frame before a normal fetch completes.
  useEffect(() => {
    if (!showConversation) return;
    const leave = () => { void handleEndConversation(); };
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, [showConversation, handleEndConversation]);

  useEffect(() => {
    if (!showConversation || agoraData?.startedAt == null) return;

    const deadline = agoraData.startedAt + SESSION_LIMIT_MS;
    let nextAttemptAt = deadline;
    const checkDeadline = () => {
      const now = Date.now();
      setSessionTimeRemaining(Math.max(0, Math.ceil((deadline - now) / 1000)));
      if (now < nextAttemptAt || stopInFlight.current) return;
      // Retry failed stops without flooding the endpoint. Wall time also
      // catches overdue sessions when a background tab becomes active again.
      nextAttemptAt = now + 5000;
      void handleEndConversation();
    };
    const timer = window.setInterval(checkDeadline, 1000);
    document.addEventListener('visibilitychange', checkDeadline);
    window.addEventListener('focus', checkDeadline);
    checkDeadline();
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', checkDeadline);
      window.removeEventListener('focus', checkDeadline);
    };
  }, [showConversation, agoraData, handleEndConversation]);

  const sendClinicIntent = async (message: string, expectedSession: string) => {
    const { AgoraVoiceAI, ChatMessageType, ChatMessagePriority } = await import('agora-agent-client-toolkit');
    if (activeClinicSession.current !== expectedSession || !agoraData?.agentUid) throw new Error('The call has ended.');
    await AgoraVoiceAI.getInstance().sendText(agoraData.agentUid, {
      messageType: ChatMessageType.TEXT, priority: ChatMessagePriority.APPEND,
      responseInterruptable: true, text: message,
    });
  };

  const sendIntent = async (message: string) => {
    if (choicePending || !showConversation || !clinicSession) return;
    const expectedSession = clinicSession;
    setChoicePending(true);
    setChoiceError('');
    try { await sendClinicIntent(message, expectedSession); if (activeClinicSession.current === expectedSession) setRetryIntent(undefined); }
    catch { if (activeClinicSession.current === expectedSession) { setRetryIntent(message); setChoiceError('The receptionist did not receive your request. Retry, or say your preference aloud.'); } }
    finally { if (activeClinicSession.current === expectedSession) setChoicePending(false); }
  };

  const selectOpening = async (slot: Slot) => {
    if (!clinicSession || choicePending || !showConversation) return;
    const expectedSession = clinicSession;
    setChoicePending(true);
    setChoiceError('');
    setRetryIntent(undefined);
    try {
      const result = await clinicRequest<{ status: string; selectedSlot?: Slot; agentMessage?: string }>({ action: 'select_slot', slotId: slot.id }, clinicSession);
      if (activeClinicSession.current !== expectedSession) return;
      if (result.status !== 'selected' || !result.selectedSlot || !result.agentMessage) {
        setChoiceError('That opening is no longer available to select. Ask the receptionist to check again.');
        refreshReceipt();
        return;
      }
      // The snapshot owns display state; a delayed click response must not replace a newer voice selection.
      refreshReceipt();
      try { await sendClinicIntent(result.agentMessage, expectedSession); }
      catch { if (activeClinicSession.current === expectedSession) { setRetryIntent(result.agentMessage); setChoiceError('Your time is selected, but the receptionist did not receive it. Retry, or say the time aloud. Nothing has been booked.'); } }
    } catch { if (activeClinicSession.current === expectedSession) setChoiceError('Could not select that time. Please try again. Nothing has been booked.'); }
    finally { if (activeClinicSession.current === expectedSession) setChoicePending(false); }
  };

  const manageVisit: VisitAction = async (action, fields = {}, candidate) => {
    if (!clinicSession || !showConversation || choicePending) return;
    const session = clinicSession;
    setChoicePending(true);
    setChoiceError('');
    setRetryIntent(undefined);
    try {
      if (candidate) verifiedContact.current = candidate;
      const result = await clinicRequest<{ status: string; message?: string }>({ action, ...fields }, session);
      if (activeClinicSession.current !== session) return;
      if (result.status === 'confirmation_required') {
        void sendClinicIntent('Please use show_clinic_review to read my latest proposed changes. I have not confirmed yet.', session).catch(() => {
          if (activeClinicSession.current === session) setChoiceError('Review the changes on screen. The receptionist could not be reached.');
        });
      } else if (result.status === 'discarded') {
        verifiedContact.current = undefined;
        void sendClinicIntent('I discarded the proposal on screen. Please stop this task and keep any saved visit.', session).catch(() => {});
      } else if (result.status === 'contact_updated') {
        void sendClinicIntent('I updated my contact on screen. Use my current on-screen details.', session).catch(() => {});
      } else if (result.status === 'intake_updated') {
        void sendClinicIntent('I changed the visit details on screen. I still need to choose a time.', session).catch(() => {});
      } else if (!['available', 'editing', 'editing_closed', 'booked', 'updated', 'already_booked', 'cancelled', 'rescheduled', 'awaiting_confirmation'].includes(result.status)) {
        setChoiceError(result.message || (result.status === 'verification_required' ? 'Verify your booking email first.' :
          result.status === 'outcome_unknown' ? 'The result is still unknown. Check again or contact the front desk.' : 'Check the visit details and try again.'));
      }
    } catch {
      if (activeClinicSession.current === session) setChoiceError('Could not check the current visit. Refresh before trying again.');
    } finally {
      if (activeClinicSession.current === session) { setChoicePending(false); refreshReceipt(); }
    }
  };

  const confirmAppointment = async (reviewId: string) => {
    if (!clinicSession || choicePending || !showConversation) return;
    const session = clinicSession;
    setChoicePending(true);
    setChoiceError('');
    try {
      const result = await clinicRequest<{ status: string; message?: string }>({ action: 'confirm_review', reviewId }, session);
      if (activeClinicSession.current !== session) return;
      if (!['booked', 'already_booked', 'awaiting_confirmation', 'rescheduled', 'updated', 'cancelled'].includes(result.status)) {
        setChoiceError(result.status === 'outcome_unknown' ? '' : result.message || 'The request was not confirmed. Check the current visit details.');
      } else {
        void sendClinicIntent('I confirmed the reviewed details on screen. Check the current appointment and tell me its status.', session).catch(() => {});
      }
    } catch {
      if (activeClinicSession.current === session) setChoiceError('Could not check the result. Refresh the appointment view before trying again.');
    } finally {
      if (activeClinicSession.current === session) { setChoicePending(false); refreshReceipt(); }
    }
  };

  const receipt = {
    afterMessageId: '',
    content: <>
      <ClinicAppointmentWorkspace active={showConversation && !!clinicSession} options={options} selectedSlot={selectedSlot}
        session={clinicSession} edit={edit} stale={receiptError} operationMessage={operationMessage}
        onAction={showConversation ? manageVisit : undefined}
        appointment={appointment} appointments={verification?.status === 'verified' ? appointments : []} search={search} offerExpired={offerExpired} offerTruncated={offerTruncated} availabilityPending={availabilityPending}
        patientName={contact.patientName} checking={checkingBooking} pending={choicePending || availabilityPending}
        bookingReview={bookingReview} onConfirm={confirmAppointment} onSelectSlot={slot => void selectOpening(slot)} onRequestDate={date => void sendIntent(`Please check appointment openings on ${date}.`)}
        error={choiceError ? <>{choiceError}{retryIntent ? <Button size="sm" variant="outline" disabled={choicePending} onClick={() => void sendIntent(retryIntent)}>Retry request</Button> : null}</> : undefined}
        verification={showConversation && clinicSession ? <ClinicVerification key={verification?.expiresAt ?? clinicSession} session={clinicSession} verification={verification}
          available={clinicConfig?.verificationMode === 'cal_email'} onRefresh={refreshReceipt} onIdentityChange={identity => {
            if (activeClinicSession.current !== clinicSession) return;
            setVerification(identity);
            refreshReceipt();
          }} /> : undefined}
        sync={showConversation && clinicSession ? <>
          <div className="clinic-sync"><span>{rtmUpdates ? 'Appointment view' : 'Manual refresh available'}</span>
          <Button size="sm" variant="ghost" disabled={refreshingReceipt || choicePending} onClick={() => checkingBooking ? void manageVisit('booking_status') : refreshReceipt()}>{refreshingReceipt ? 'Refreshing…' : checkingBooking ? 'Check result' : 'Refresh'}</Button></div>
        </> : undefined} />
      {showFrontDesk ? <section className="clinic-card" aria-label="Clinic front desk"><h3>Clinic front desk</h3><p>{CLINIC_FRONT_DESK.phone} (sample number)</p><p>{CLINIC_FRONT_DESK.hours}</p></section> : null}
    </>,
  };

  const speechPromptSuggestions = getClinicSpeechSuggestions({
    active: showConversation,
    ending,
    activityState: ui.activity.state,
    micEnabled: ui.activity.micEnabled,
    connectionError: ui.activity.state === 'error' || agentJoinError || !!error,
    ...(speechPromptTranscript ?? { agentTurnFinished: false, userSpeaking: false }),
    appointment,
    selectedSlot,
    options,
    search,
    bookingReview,
    edit,
    pending: choicePending || availabilityPending,
    checkingBooking,
    operationMessage,
    choiceError,
    receiptError,
  });

  return (
    <ScenarioShell ui={ui} active={showConversation} loading={isLoading} error={error} disabled={!clinicConfig || clinicConfigError} onStart={handleStartConversation} endedByTimeout={endedByTimeout}
      onBuild={openBuild} buildOpen={buildOpen} onBuildOpenChange={setBuildOpen} onCloseBuildAutoFocus={restoreBuildFocus}
      receipt={receipt}
      speechPrompt={<ClinicSpeechPrompt suggestions={speechPromptSuggestions} />}
      bookingEnabled={!!clinicConfig?.bookingEnabled}
      activeBookingSetup={showConversation && clinicConfig?.bookingEnabled ? <section className="clinic-active-contact" aria-label="Appointment contact">
        <h2>Contact for this appointment</h2>
        <ClinicContactFields contact={contact} onChange={value => { setContact(value); setContactSaveError(''); }} disabled={contactSaving} bookingEnabled optional errors={showContactErrors ? contactErrors : undefined} />
        <Button type="button" disabled={contactSaving} onClick={() => void saveContactForAppointment()}>{contactSaving ? 'Saving…' : 'Save contact for appointment'}</Button>
        {contactSaveError && <p role="alert">{contactSaveError}</p>}
      </section> : undefined}
      bookingSetup={<>
        <ClinicContactFields
          contact={contact}
          onChange={setContact}
          disabled={isLoading || !clinicConfig || clinicConfigError}
          bookingEnabled={!!clinicConfig?.bookingEnabled}
          optional
          errors={showContactErrors ? contactErrors : undefined}
        />
        {clinicConfigError ? (
          <div className="clinic-mode" role="alert">
            The appointment calendar is unavailable.
            <Button variant="ghost" size="sm" onClick={() => void loadClinicConfig()}>Try again</Button>
          </div>
        ) : !clinicConfig ? (
          <p className="clinic-mode" role="status">Loading appointment settings…</p>
        ) : !clinicConfig.bookingEnabled && (
          <p className="clinic-mode">Voice booking tools are unavailable in this setup. You can still ask general clinic questions.</p>
        )}
      </>}
    >
      {agentJoinError && <p role="alert">The assistant could not connect. End this session and try again.</p>}
      {error && <p className="demo-workspace-fallback" role="alert">{error}</p>}
      {showConversation && agoraData && rtmClient && <Suspense fallback={<LoadingSkeleton />}><ErrorBoundary><AgoraProvider>
        <ConversationComponent agoraData={agoraData} rtmClient={rtmClient} onTokenWillExpire={handleTokenWillExpire} onEndConversation={handleEndConversation}
          onBuild={openBuild}
          onActivityChange={ui.setActivity} onInspectionChange={ui.setInspection} ending={ending} sessionTimeRemaining={sessionTimeRemaining}
          clinicReceipt={receipt} clinicSession={clinicSession} bookingReviewId={bookingReview?.id} onClinicRefresh={refreshReceipt}
          onSpeechPromptChange={setSpeechPromptTranscript}
          startupError={agentJoinError ? "The assistant could not connect. End this session and try again." : undefined} />
      </AgoraProvider></ErrorBoundary></Suspense>}
    </ScenarioShell>
  );
}


function useScenarioUi() {
  const [activity, setActivity] = useState<AgentSignalSnapshot>({ state: 'idle', micEnabled: false });
  const [inspection, setInspection] = useState<InspectionSnapshot>(EMPTY_INSPECTION);
  const [outcome, setOutcome] = useState('');
  const start = useCallback(() => {
    setActivity({ state: 'connecting', micEnabled: false });
    setInspection({ ...EMPTY_INSPECTION, lifecycle: 'starting', startedAt: Date.now() });
    setOutcome('');
  }, []);
  const end = useCallback(() => {
    setActivity({ state: 'ended', micEnabled: false });
    setInspection(previous => ({ ...previous, lifecycle: 'ended', endedAt: Date.now(), agentState: 'ended', microphoneState: null, transport: 'DISCONNECTED' }));
  }, []);
  return { activity, setActivity, inspection, setInspection, outcome, setOutcome, start, end };
}

type ScenarioUi = ReturnType<typeof useScenarioUi>;

function ScenarioShell({ ui, active, loading, error, disabled = false, onStart, onBuild, buildOpen, onBuildOpenChange, onCloseBuildAutoFocus, children, business, endedByTimeout = false, receipt, bookingSetup, activeBookingSetup, bookingEnabled, speechPrompt }: {
  ui: ScenarioUi;
  active: boolean;
  loading: boolean;
  error: string | null;
  disabled?: boolean;
  onStart: () => void;
  onBuild: React.MouseEventHandler<HTMLButtonElement>;
  buildOpen: boolean;
  onBuildOpenChange: (open: boolean) => void;
  onCloseBuildAutoFocus: (event: Event) => void;
  receipt?: ConversationPanelProps['agentRun'];
  bookingSetup?: ReactNode;
  activeBookingSetup?: ReactNode;
  bookingEnabled: boolean;
  speechPrompt?: ReactNode;
  children: ReactNode;
  business?: ReactNode;
  endedByTimeout?: boolean;
}) {
  const scenario = getScenarioPresentation();
  const [feedbackPlacement, setFeedbackPlacement] = useState<'pre_call' | 'header' | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const activity: AgentSignalSnapshot = !active && error
    ? { state: 'error', micEnabled: false }
    : loading ? { state: 'connecting', micEnabled: false } : ui.activity;
  const inspection: InspectionSnapshot = !active && error
    ? { ...ui.inspection, lifecycle: 'error', agentState: 'error', events: [...ui.inspection.events, { id: 'session-error', time: ui.inspection.startedAt ?? 0, kind: 'error', label: 'Session needs attention', detail: error }] }
    : ui.inspection;
  return (
    <div ref={active ? undefined : observeRecipePreview} className="demo-shell">
      <Dialog>
        <ScenarioIdentity
          scenario={scenario}
          onInspect={() => setInspectorOpen(true)}
          onFeedback={() => setFeedbackPlacement('header')}
        />
        <ScenarioFaq />
      </Dialog>
      <Dialog open={feedbackPlacement !== null} onOpenChange={open => { if (!open) setFeedbackPlacement(null); }}>
        {feedbackPlacement ? <FeedbackDrawer placement={feedbackPlacement} hadSession={active || inspection.lifecycle === 'ended'} /> : null}
      </Dialog>
      <ConversationWorkspace scenario={scenario} activity={activity} inspection={inspection} speechPrompt={active ? speechPrompt : undefined}>
        {active ? <>{children}{activeBookingSetup}</> : inspection.lifecycle === 'ended' ? (
          <section className="demo-session demo-session-ended">
            {endedByTimeout && (
              <p className="demo-note" role="status">
                Your 10-minute session has ended. Start again to continue.
              </p>
            )}
            {receipt?.content}
            <ClinicCaptions turns={inspection.messages} />
            {bookingSetup}
            <div className="demo-ended-actions">
              <Button disabled={disabled || loading} onClick={onStart}>Start again</Button>
              <Button variant="outline" data-recipe-build="" onClick={onBuild}>Build Now</Button>
            </div>
            <PostCallFeedback />
          </section>
        ) : (
          <QuickstartPreCallCard
            scenario={scenario}
            isLoading={loading}
            disabled={disabled}
            error={error}
            onStart={onStart}
            onBuild={onBuild}
            onRequestUseCase={() => setFeedbackPlacement('pre_call')}
            bookingSetup={bookingSetup}
            bookingEnabled={bookingEnabled}
          />
        )}
      </ConversationWorkspace>
      {business ? <section className="demo-business" aria-label={`${scenario.name} details`}>{business}</section> : null}
      <ScenarioInspector scenario={scenario} snapshot={inspection} outcome={ui.outcome} onOutcomeChange={ui.setOutcome} open={inspectorOpen} onOpenChange={setInspectorOpen} />
      <DeveloperGuide scenario={scenario} open={buildOpen} onOpenChange={onBuildOpenChange} onCloseAutoFocus={onCloseBuildAutoFocus} />
    </div>
  );
}
