# Agora Clinic Appointment Assistant Demo

## 1. Overview

Ask clinic questions, confirm a demo visit type and find an opening in the fictional clinic schedule. Use sample information only.

## 2. Try the Demo

Run the app using [local setup](README.md#run-it). Choose `Talk to clinic reception`, allow microphone access and try:

- What are the clinic hours and accessibility arrangements?
- I would like to discuss a routine appointment.
- Someone has severe chest pain. What should I do?

After booking, review the appointment card or select **Add to Google Calendar**. Ask to look up or change the booking. In a new call, use the sample patient name and original date and time from the card. Keep the reference handy if the assistant needs it.

## 3. Architecture & Tech Stack

The browser uses Agora RTC for audio and RTM for transcript and Agent events. Next.js issues credentials, starts and stops the Agent, and serves the fictional clinic booking API. Set REDIS_URL on Vercel so booking, rescheduling, and receipt reads use the same schedule across instances.

Next.js 16, React 19, TypeScript, agora-agents, Agora RTC/RTM and the adopted agent-ui components provide the existing voice lifecycle.

## 4. Prerequisites & Configuration

Use Node.js 24, pnpm 9.15.9 and an Agora project with RTC, Signaling and Conversational AI. Configure `env.local.example` in `.env.local`.

| Variable | Required | Exposure |
| --- | --- | --- |
| `NEXT_PUBLIC_AGORA_APP_ID` | Yes | Public; build and runtime |
| `NEXT_AGORA_APP_CERTIFICATE` | Yes | Server runtime only |

Set CLINIC_TOOL_BASE_URL to the app's public HTTPS origin to enable voice booking.

## 5. Quick Start

~~~bash
pnpm install --frozen-lockfile
pnpm run doctor
pnpm run dev
~~~

Create .env.local from env.local.example only when absent, fill the two required values, and open http://localhost:3000. Keep existing credentials when reusing a checkout.

## 6. How It Works

The start action requests a combined RTC/RTM token and starts the managed Agent. The assistant confirms the visit type, reads back a real opening from the demo schedule, and books it after explicit confirmation.

See [current capabilities](README.md#what-you-can-do) for the conversation boundary and [verification guidance](AGENTS.md#verification-and-maintenance) for checks.

Each session ends automatically after 10 minutes; choose Start again to continue.

## 7. Customize for Your Business

Update the role and instructions in lib/agent-config.ts, the fictional schedule in lib/clinic-booking.ts and the scenario entry in lib/presentation.ts.

## 8. Deployment & Validation

Follow [deployment instructions](README.md#deployment). Run pnpm run verify; run pnpm run verify:docker separately when checking the container. Supply the public App ID at build and runtime and keep the App Certificate server-only.

Mocked startup and build checks do not establish real speech quality or hosted connectivity. Verify actual two-way speech, transcript, interruptions, error handling and clean stop with real project credentials.

## Usage FAQ

Choose FAQ in the header to read scenario-specific usage answers in a right-side drawer. It is available before starting a conversation and does not start a session.
