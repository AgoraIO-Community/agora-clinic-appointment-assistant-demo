# Agora Clinic Appointment Assistant Demo

## 1. Overview

Ask clinic questions and complete an appointment lifecycle through agent tools: find an opening, book, retrieve, reschedule and cancel. Cal.com supplies availability and creates real demo calendar events for the fictional clinic. Use sample patient details and no medical records.

## 2. Try the Demo

Run the app using [local setup](README.md#run-it). Choose `Talk to clinic reception`, allow microphone access and try:

- What are the clinic hours and accessibility arrangements?
- I would like to discuss a routine appointment.
- Someone has severe chest pain. What should I do?

After booking, review the server-confirmed appointment card. Enter a sample name and your email before the call. To retrieve an existing visit, request an email verification code, enter it in the on-screen form, and ask the agent to check, reschedule or cancel your appointment. Returning lookup covers upcoming/pending appointments, not full past/cancelled history. There is no need to remember a booking reference.

The agent can collect a brief optional reason for the visit and read it back before confirmation. The receipt shows that caller-supplied reason. Cal.com receives the visit type and reason as readable booking notes, while structured metadata preserves the intake labels. A short fictional example such as “Routine follow-up to discuss the previous visit” is sufficient; no detailed medical history or transcript is needed.

For voice cancellation, say “Please cancel my appointment” and identify the visit. The server checks the request against the selected visit before preparing a cancellation. If the agent retries a completed edit during the same confirmation turn, the server can return the matching receipt without another calendar write.

Try “Keep the same time, make it a follow-up and remove my note.” Use **Edit details** for name changes and private verification of a new email. Review all changes together or choose **Keep original**. Date and time changes alone use native rescheduling. Other edits of an accepted demo visit require a new invitation followed by cancellation of the original after the replacement is verified. This can send two emails. Use **Check result** for an uncertain operation.

## 3. Architecture & Tech Stack

The browser uses Agora RTC for audio and RTM for transcript and Agent events. Next.js issues credentials, starts and stops the Agent, and executes Cal.com appointment operations. The default deployed recipe uses one long-lived Node process with in-memory sessions, operation state and verification limits. Redis is optional for this topology; set REDIS_URL before adding API instances or running the API on Vercel. The agent receives structured server tool results. Committed changes send RTM notifications; the UI reads an authenticated snapshot and recovers with refresh/reconnect, without periodic polling.

Next.js 16, React 19, TypeScript, agora-agents 3 (Conversational AI v3 API), Agora RTC/RTM and the adopted agent-ui components provide the existing voice lifecycle.

## 4. Prerequisites & Configuration

Use Node.js 24, pnpm 9.15.9 and an Agora project with RTC, Signaling and Conversational AI. Configure `env.local.example` in `.env.local`.

| Variable | Required | Exposure |
| --- | --- | --- |
| `NEXT_PUBLIC_AGORA_APP_ID` | Yes | Public; build and runtime |
| `NEXT_AGORA_APP_CERTIFICATE` | Yes | Server runtime only |
| `CAL_API_KEY` | Yes | Server runtime only |
| `CAL_EVENT_TYPE_ID` | Yes | Server runtime only |

Set `AGENT_TOOL_SERVER_URL` to the app's public HTTPS origin to enable voice booking. See [Cal.com setup](README.md#calcom-calendar) for the required server-only `CAL_API_KEY` and `CAL_EVENT_TYPE_ID`. Missing calendar configuration disables the appointment entry flow; there is no simulated provider fallback. One 30-minute event type represents one clinician; department labels do not create separate live calendars. `AGORA_CUSTOMER_ID` and `AGORA_CUSTOMER_SECRET` enable server RTM notifications; otherwise use the clearly labelled snapshot refresh fallback.

`AGENT_TOOL_SERVER_URL` names the public tool-server origin for Agora callbacks; `/api/clinic` is appended. Use this exact variable name locally and in deployment settings. A blank/unset value disables voice tools; an invalid nonblank origin is an error. The default Next.js server handles both agent token/start/stop and tools. `DEMO_STATEFUL_API_ORIGIN` is an optional frontend build-time proxy for all app APIs; leave it empty unless using a separate frontend. This is not a tool-only service split: startup and tools still need the same initialized clinic session state.

## 5. Quick Start

~~~bash
pnpm install --frozen-lockfile
pnpm run doctor
pnpm run dev
~~~

Create .env.local from env.local.example only when absent, fill the required Agora and Cal.com values, and open http://localhost:3000. Keep existing credentials when reusing a checkout.

## 6. How It Works

The start action requests a combined RTC/RTM token and starts the managed Agent. The assistant confirms the visit type, reads back a server-returned opening, and calls the booking tool after explicit confirmation. The server owns provider credentials, validates offers and identity, executes the operation and returns only safe appointment fields. A provider timeout can leave an uncertain outcome; check the existing operation instead of submitting a duplicate booking.

See [current capabilities](README.md#what-you-can-do) for the conversation boundary and [verification guidance](AGENTS.md#verification-and-maintenance) for checks.

Each session ends automatically after 10 minutes; choose Start again to continue.

## 7. Customize for Your Business

Update the role and instructions in `lib/agent-config.ts`, the signed session helpers in `lib/clinic-session.ts`, the Cal.com boundary in `lib/cal-provider.ts` / `lib/clinic-cal.ts`, and the scenario entry in `lib/presentation.ts`. Preserve verified-email ownership in `lib/clinic-identity.ts`; never replace it with name-only lookup. Codes must stay out of model context. Multiple clinicians, waitlists, reminders and staff work queues are extensions, not implemented integrations.

## 8. Deployment & Validation

Use the [single-instance deployment](README.md#deploy-single-instance) with REDIS_URL empty: one Node worker/container, one replica, and the same backend for browser APIs and Agora callbacks. No new storage service is needed. Restarts erase calls, verification/replay controls and safe-retry records; Cal.com appointments remain. End calls before redeploying, then start a new call, verify email and retrieve existing appointments. Never assume an interrupted provider write failed or blindly repeat it after restart.

A separate Next.js frontend may use DEMO_STATEFUL_API_ORIGIN to proxy every clinic route to that backend. Native Vercel APIs or multiple workers need Redis. Follow [deployment instructions](README.md#deployment). Run pnpm run verify; run pnpm run verify:docker separately when checking the container. Supply the public App ID at build and runtime and keep the App Certificate server-only.

Test book → retrieve in a new verified call → reschedule → cancel → released availability. Include another email, expired/wrong/reused code, concurrent changes, duplicate requests, provider timeouts and missed RTM messages. Mocked startup and build checks do not establish real speech quality or hosted connectivity. Verify actual two-way speech, transcript, interruptions, error handling and clean stop with real project credentials.

## Usage FAQ

Choose FAQ in the header to read scenario-specific usage answers in a right-side drawer. It is available before starting a conversation and does not start a session.

## Appointment workspace

The main view shows offered days and slots, a tentative selection, visit details and the confirmed receipt. The scrollable transcript shows live and completed turns during and after the call. Scroll back to read earlier turns or select **Scroll to end** to follow new text.

When several openings match, give an exact start time or click one. Correcting an unbooked visit retires the previous confirmation. Only confirm the revised proposal after the new availability check. To change a visit by voice, identify the original and give all requested changes together. Review the Boston dates, times and any note before confirming. If the assistant cannot verify spoken confirmation, review and confirm the appointment on screen. A verified lookup that finds no upcoming or pending visits allows a new booking in the same call.

A clicked opening calls signed `select_slot`, which validates the current offer without booking. The browser refreshes its snapshot and delivers the returned intent through toolkit `sendText` using `APPEND`. The agent calls `showSelectedClinicOpening` before confirmation; voice choices use `selectClinicOpening`. Booking and rescheduling stay server tools. Search snapshots carry up to 224 offered openings; the model receives at most three examples plus exact contiguous windows. New searches and expired offers clear stale selections. Pending, expired and empty searches have distinct UI states. This uses event-driven snapshot recovery, without polling or reminders.

The single-column UI uses week/month overview → day with six openings per page → tentative review → receipt. Unknown dates send deliberate search intent; dots mark returned openings only. The state-driven visualizer remains visible, with separately labelled You / AI receptionist transcript turns. Details expand on demand; compactness never authorizes hiding errors or restricting accessible scrolling.

## Start with Agora CLI

With Node.js 24, pnpm 9.15.9 and the authenticated Agora CLI, choose an existing project with RTC, Signaling and Conversational AI enabled. Replace `PROJECT_NAME` with its name.

```sh
agora init my-app --recipe agora-clinic-appointment-assistant-demo --project "PROJECT_NAME"
cd my-app
pnpm install --frozen-lockfile
```

Keep the CLI-generated `.env.local`. For scheduling, configure `CAL_API_KEY`, `CAL_EVENT_TYPE_ID` and the public HTTPS `AGENT_TOOL_SERVER_URL`. Use a dedicated demo calendar. Booking creates a real event and can send email. Run `pnpm run dev` and open http://localhost:3000.

For an embedded preview, append `?embed=true` and delegate microphone access with `allow="microphone"` on an HTTPS iframe. Start voice explicitly. End the session before leaving. If microphone permissions or storage are blocked, open the demo in a new tab.
