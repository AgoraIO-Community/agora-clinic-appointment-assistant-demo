# Agora Clinic Appointment Assistant Demo

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

> **Conversational AI v3:** this branch uses the Agora Conversational AI v3 API through `agora-agents` 3. The previous v2 Engine version stays on the [`v2` branch](https://github.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo/tree/v2).

A clinic reception voice AI demo built with Agora and Next.js. Ask about a fictional clinic, talk through when you’d like to visit, and prepare questions for clinic staff.

**[Try the live demo →](https://agora-clinic-appointment-assistant.vercel.app/?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_live_demo_v1)**

**[Explore more voice AI demos on Agora Recipes →](https://recipes.agora.io/topics/popular-use-cases?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_topics_v1#recipes)**

[![Agora](https://img.shields.io/badge/Voice_AI-Agora-099DFD)](https://www.agora.io/en/products/conversational-ai-engine/)
[![Next.js](https://img.shields.io/badge/Next.js-black?logo=nextdotjs&logoColor=white)](https://nextjs.org/docs)
[![MIT License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

[Features](#features) · [Tech stack](#tech-stack) · [Run locally](#run-locally) · [Deploy](#deployment) · [How it works](#how-it-works) · [Customize](#customize) · [FAQ](#faq) · [More](#more)

<!-- Recipes URL: add the published Agora Recipes page URL here. -->
<!-- Video placement: add a linked cover image here once the actual demo video is ready. Show a caller asking about clinic services, expressing a routine visit preference, and receiving a preparation recap. Use a descriptive alt and public video URL. Verify playback or fallback links on GitHub and Recipes. -->

<a id="what-you-can-do"></a>

## Features

- **Clinic information:** ask about configured hours, location, specialties, and access.
- **Book a demo visit:** confirm the visit type, say the exact start time or click an opening, then confirm the details. If voice confirmation is unclear, use the appointment card. After an empty verified lookup, you can book a new visit in the same call.
- **Visit details for the provider:** optionally give a brief reason for the appointment. The agent reads it back, and the server saves the visit type and reason in Cal.com booking notes and shows the reason on the receipt.
- **Visit preparation:** ask what information and questions to prepare for the actual clinic.
- **Appointment lifecycle:** book, check, reschedule and cancel through server tools. To cancel by voice, say “Please cancel my appointment” and identify the visit. The server checks the request before asking for confirmation. Use a dedicated Cal.com demo calendar.
- **Edit details:** change the time, department, visit type and note together by voice or on screen. Say which appointment to change and give the new date and time in Boston time. Correct the patient name or verify a new email privately on screen. Review once or choose **Keep original**. A time-only change uses Cal.com rescheduling. Other changes to a confirmed demo visit require a replacement booking and can send invitation and cancellation emails. The original is cancelled only after the replacement is accepted and checked. If the result is uncertain, use **Check result** before making another request.
- **Private returning visits:** verify your booking email with a short code to find your appointments without remembering a reference.
- **Appointment summary:** see server-confirmed status and available times in the conversation. Bookings are saved by Cal.com; the browser does not create a second calendar event.
- **Appointment workspace and captions:** compare openings and tentative versus confirmed details while following live speech or reviewing earlier turns.
- **Feedback:** after a call, tell us how it went and what you want to build. If the demo is not your use case, choose **Don't see your use case?** under the start button. For a self-hosted demo, configure delivery in `lib/submit-feedback.ts` to collect responses.

## Tech Stack

- **Frontend:** Next.js, React, TypeScript.
- **Voice AI:** Agora Conversational AI, Agents SDK, RTC and RTM.
- **Models:** Deepgram STT, OpenAI LLM, MiniMax TTS.

<a id="quick-start"></a>
<a id="run-it"></a>
<a id="try-it"></a>
<a id="conversation"></a>

## Getting Started

### Create with npm

Use Node.js 24 to create a complete editable project:

```bash
npx agora-clinic-appointment-assistant-demo@latest my-app
cd my-app
```

Then follow the installation and configuration steps below. The destination must be new or empty; the creator does not install dependencies or configure credentials. `@latest` uses the latest published version, which may differ from this repository. Maintainers: see [npm releases and Vercel automation](https://github.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo/blob/main/docs/npm-release.md).

### Run Locally

You need Node.js 24, pnpm 9.15.9, and an [Agora project](https://console.agora.io/) with Conversational AI enabled.

**1. Install and configure**

Clone or download this repository, then open a terminal in its directory.

```bash
pnpm install --frozen-lockfile

if [ ! -f .env.local ]; then
  cp env.local.example .env.local
fi
```

The first local install records its start time in `.agora-demo-install-time`. pnpm writes it before dependency resolution. With `npm install`, the install script reads the npm process start time when available. Reinstalling preserves the original value.

Create or select a project in [Agora Console](https://console.agora.io/). Open **Manage credentials** and copy its **App ID** and **Primary certificate** into `.env.local` ([instructions](https://docs.agora.io/en/introduction/console-setup)):

```dotenv
NEXT_PUBLIC_AGORA_APP_ID=your_agora_app_id
NEXT_AGORA_APP_CERTIFICATE=your_agora_app_certificate
```

You don’t need separate API keys for the default speech and language models. Put the App Certificate in `.env.local` and never expose it in browser code.

See [env.local.example](env.local.example) for the configuration template. Complete the [Cal.com calendar setup](#calcom-calendar) below before starting; the app requires `CAL_API_KEY` and `CAL_EVENT_TYPE_ID` and does not substitute a simulated calendar.

**2. Start the app**

```bash
pnpm run doctor
pnpm run dev
```

Open [http://localhost:3000](http://localhost:3000), choose **Talk to clinic reception**, and allow microphone access. Ask the assistant to summarize the conversation if needed, then click the hang-up button (**End session**).

Each session ends automatically after 10 minutes; choose Start again to continue.

<a id="calcom-calendar"></a>

### Cal.com calendar setup

Cal.com is the calendar integration for this recipe. Use your own [Cal.com individual account](https://cal.com/pricing), connected to Google Calendar or Outlook. The free individual plan is suitable for one calendar owner; team scheduling has separate plan requirements.

1. Create a dedicated demo calendar and a **30-minute, single-attendee event type** with a fictional clinic location and an **America/New_York** availability schedule. This recipe uses one event type for one clinician; Adult care/Pediatrics and visit types are intake labels, not separate live calendars.
2. Set that event type's booking destination and conflict-check calendar to the demo calendar. Keep it separate from personal or work appointments.
   Keep the default booking field with slug `notes` enabled. The server sends a readable visit summary through `bookingFieldsResponses.notes`; structured metadata also preserves the receipt's intake labels. The optional reason is caller-supplied, limited to 240 characters, and retained when rescheduling. Use fictional examples rather than medical histories or full transcripts.
3. Create a server-only API key following [Cal.com's authentication guide](https://cal.com/docs/api-reference/v2/introduction), and obtain the event-type ID. Add these values to gitignored `.env.local`:

```dotenv
CAL_API_KEY=your_private_cal_api_key
CAL_EVENT_TYPE_ID=your_event_type_id
AGENT_TOOL_SERVER_URL=https://your-public-demo-origin.example
```

The HTTPS origin must reach this app's `/api/clinic` route so Agora can execute its tools. A localhost browser alone does not make that callback reachable. Hosted multi-instance deployments also need `REDIS_URL` for shared sessions and verification limits. Never put provider keys in `NEXT_PUBLIC_*` variables.

For local testing, run `pnpm run dev` on port 3000 and, in a second terminal with ngrok authenticated, run `ngrok http 3000`. Set `AGENT_TOOL_SERVER_URL` in `.env.local` to the HTTPS origin ngrok reports, for example `https://your-demo.ngrok-free.app` (omit `/api/clinic`; the tool builder appends it). Restart the app and start a new call after changing this value: existing agents retain the callback registered at startup. Keep ngrok running during the call. The callback uses a signed per-call bearer token; do not put credentials in the URL. HTTPS validation alone does not prove public reachability.

Tools are defined in `lib/agent-tools.ts` and passed to Agora in the agent start configuration with `enable_tools`. Agora executes their HTTP bindings against this app. The active LLM is the configured OpenAI provider; this recipe does not host a custom LLM proxy or a `/chat/completions` tool loop.

For server-pushed UI notifications, configure server-only `AGORA_CUSTOMER_ID` and `AGORA_CUSTOMER_SECRET` (Agora REST credentials, different from the App Certificate). Without server push, the browser refreshes when the receptionist starts speaking or listening. Callers can also select **Refresh**. With RTM configured, committed tool actions send a notification and the browser fetches its authenticated snapshot; refresh and reconnect recover missed notifications.

Enter a sample name and an email you control before starting. Booking creates real calendar events and may send booking emails. Returning callers request Cal.com's native email code, enter it in the browser, then ask the agent to find, reschedule or cancel their appointments. Codes never enter model context. Returning lookup covers upcoming and pending appointments, not full past/cancelled history. Only the verified email and configured event type are eligible; a name, email or reference alone cannot unlock another caller's booking. The code may repeat within Cal.com's verification window: if it was already used in another call, continue in the original call or wait 15 minutes before trying again. Email verification proves access to the booking contact, not legal or patient identity. If the caller cannot access that email, use the front-desk fallback; do not bypass verification.

`AGENT_TOOL_SERVER_URL` is a server runtime setting for **Agora → tool server** requests. Use this exact variable name in local and deployed environments. A blank/unset value disables voice tools; an invalid nonblank origin is a configuration error.

By default, the same Next.js backend serves `/api/generate-agora-token`, `/api/invite-agent`, `/api/stop-conversation` and the clinic tools. The browser starts/stops the agent through Next.js; Agora calls `/api/clinic` on the configured tool server and receives the structured result. `DEMO_STATEFUL_API_ORIGIN` is a different, optional **frontend → whole app backend** proxy setting, read at frontend build time. Leave it empty for the default deployment. The split-frontend recipe still sends start/stop and tools to the same backend; changing the tool URL alone does not create an independent tool service because startup initializes contact/channel/session state there. A future separate tool service needs an explicit session-bootstrap/state-sharing contract.


<a id="deployment"></a>

<a id="deploy-single-instance"></a>

### Deploy one server without Redis

For this demo, host the app as **one long-lived Node process or one Docker container**. Leave `REDIS_URL` and `DEMO_STATEFUL_API_ORIGIN` empty. The same in-memory store works locally and on that deployed server; Cal.com remains the source of real appointments. No Redis account is needed.

Use Node.js 24 and pnpm 9.15.9. Fill `.env.local` from `env.local.example` without overwriting existing credentials. Set `AGENT_TOOL_SERVER_URL` to the server's public HTTPS origin (no `/api/clinic` suffix); configure the required Cal.com credentials and the RTM credentials above for pushed UI updates. Build and run:

```bash
pnpm install --frozen-lockfile
pnpm run build
cp -R public .next/standalone/
cp -R .next/static .next/standalone/.next/
NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 \
  node --env-file=.env.local .next/standalone/server.js
```

Or use the existing Dockerfile, which starts one `node server.js` process. Supply only the public App ID at build time; `.env.local` is excluded from the image and supplies runtime variables:

```bash
export NEXT_PUBLIC_AGORA_APP_ID=your_public_app_id
docker build --build-arg NEXT_PUBLIC_AGORA_APP_ID -t clinic-demo .
docker run --name clinic-demo --env-file .env.local \
  -p 127.0.0.1:3000:3000 clinic-demo
```

Put an HTTPS reverse proxy on the same host in front of port 3000, or use your container host's HTTPS ingress to that container port. Keep **one replica and one Node worker**: no PM2 cluster, autoscaling, or overlapping old/new replicas during deployment. A process manager may restart this single worker, with the state-loss behavior below. All browser API requests and Agora tool callbacks must reach this same process; sticky browser sessions alone are insufficient. Check the host's process/replica settings rather than assuming a service URL means one process.

After startup, check the page and the non-secret configuration response:

```bash
curl --fail http://127.0.0.1:3000/ --output /dev/null
curl --fail http://127.0.0.1:3000/api/clinic/config
```

With the callback origin configured, `bookingEnabled` should be `true`. These checks confirm HTTP/config readiness, not public callback reachability, actual voice or provider operations; verify those separately over HTTPS. There is no dedicated health endpoint.

**Restart behavior:** memory clears on restart/redeploy, including active calls, verification grants/attempts/used-code markers and retry records. Real Cal.com appointments remain. End active calls before a planned restart, start a fresh call and verify email again to retrieve existing appointments. If a booking/change was interrupted, check its provider outcome before retrying; replay protection and duplicate-write recovery do not survive a lost process.

**Optional separate frontend:** keep this one backend and set `DEMO_STATEFUL_API_ORIGIN=https://your-backend.example` at build time on a separately hosted Next.js frontend, including Vercel. Its rewrites proxy token/start/stop plus `/api/clinic`, `/api/clinic/config` and `/api/clinic/identity` to the backend. Set `AGENT_TOOL_SERVER_URL` on the backend to that same backend origin. Keep provider secrets there and use the same public Agora App ID for both builds. This uses a Next.js frontend, not a static export. Leave the rewrite variable empty on the backend. Only the frontend may scale without shared state; every stateful request must reach the one backend.

### Deploy to Vercel

If the clinic API itself runs on Vercel, configure `REDIS_URL` for shared state; a single deployment does not guarantee one persistent API process. Alternatively, host only the frontend here and use the single-instance backend above.

[![Import into Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAgoraIO-Community%2Fagora-clinic-appointment-assistant-demo&env=NEXT_PUBLIC_AGORA_APP_ID%2CNEXT_AGORA_APP_CERTIFICATE&envDescription=Agora%20App%20ID%20and%20App%20Certificate%20from%20Agora%20Console.%20Enable%20Conversational%20AI%20for%20the%20project.&envLink=https%3A%2F%2Fdocs.agora.io%2Fen%2Fintroduction%2Fconsole-setup&project-name=agora-clinic-appointment-assistant-demo&repository-name=agora-clinic-appointment-assistant-demo)

1. Click the button to clone this repository into your Git account and import it into Vercel.
2. Select **Next.js** and Node.js 24.
3. Add `NEXT_PUBLIC_AGORA_APP_ID` and `NEXT_AGORA_APP_CERTIFICATE` under **Environment Variables**. For clinic tools hosted here, also set `REDIS_URL` and `AGENT_TOOL_SERVER_URL`, plus the required Cal.com credentials and RTM credentials for pushed UI updates described above, then deploy.

The maintained Community demo uses GitHub Actions for production deployment after verification. README/documentation-only updates do not deploy; application, asset, dependency and build configuration changes on `main` do. See [maintainer deployment setup](https://github.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo/blob/main/docs/npm-release.md#production-website-deployment-with-github-actions) for credentials, path filters and manual deployment. The production workflow runs only in the Community repository.

## How It Works

1. **Start a conversation:** Choose **Talk to clinic reception** and allow microphone access.
2. **Explain your request:** Ask about clinic services or describe a routine visit preference.
3. **Choose and confirm:** The agent calls availability and booking tools; the server validates the request and executes the Cal.com operation.
4. **Review or change:** The model receives the structured result and the UI shows the same appointment state. For an existing Cal.com appointment, verify your email before asking to retrieve, reschedule or cancel it.

### Architecture

```mermaid
flowchart TB
  Browser[Browser voice workspace] <-->|Audio over RTC| Agent[Agora voice AI Agent]
  Agent -->|Transcript and events over RTM| Browser
  Browser -->|Start and stop requests| Server[Next.js server]
  Server -->|RTC and RTM tokens| Browser
  Server -->|Start and stop| Agent
  Reference[Bundled scenario reference] -->|Prompt context| Server
  Agent -->|Explicit appointment tool call| Server
  Server -->|Validated operation| Calendar[Cal.com API]
  Calendar -->|Structured result| Server
  Server -->|Tool result| Agent
  Server -->|RTM change notification| Browser
  Browser -->|Authenticated snapshot| Server
```

Next.js issues browser tokens and supplies the scenario instructions when starting the Agora Agent. The clinic API uses Cal.com for availability and appointment operations. A single deployed Node process uses memory; optional server-side REDIS_URL shares call state and verification limits when using multiple API processes or Vercel. Set AGENT_TOOL_SERVER_URL to this app's public HTTPS origin for voice booking. See [ARCHITECTURE.md](ARCHITECTURE.md) for details.

<a id="faq-and-limitations"></a>

## FAQ

### Do I need to connect a clinic system to try this demo?

No EHR or clinic system is required. Configure a Cal.com account and dedicated demo calendar. The clinic information is fictional, but bookings are real calendar events. Missing Cal.com configuration shows an unavailable state rather than simulated slots.

### What can I ask the assistant?

Ask about clinic services, visit preparation, or how to describe your appointment needs. Try “I would prefer a morning visit. What should I prepare before contacting the clinic?” Use fictional details for practice; patient identifiers and medical records are not needed.

### Why do I still need to contact the clinic?

The clinic is fictional and provides no medical care. The agent can book, check, reschedule and cancel demo appointments. Verify the booking email to retrieve an existing appointment without a reference. Contact a real clinic directly for medical care.

### Can I ask it about symptoms?

It can discuss routine reception and visit preparation, but it does not diagnose, prescribe, or interpret tests. For an immediate emergency, contact 911 or your local emergency service; the demo cannot dispatch help.

### Why can’t I start a voice session?

Check browser microphone permission, the selected input device, and your Agora App ID, App Certificate, and Conversational AI access. Use localhost or HTTPS. Run `pnpm run doctor` for local configuration checks, then use the page’s error message to guide a retry.

### Can I save a copy of the conversation?

Yes. Open Inspector and select **Export session evidence** to download the current or latest call as JSON. Export it before starting another call or refreshing the page.

<a id="customize"></a>

### How do I make this demo more realistic?

Configure the Cal.com calendar above, or replace its server adapter with your scheduling service. Keep verified ownership checks and structured tool results. Connect your own knowledge base and business services using [RAG](https://docs.agora.io/en/ai/build/custom-model-integration/custom-llm), [tool calling](https://docs.agora.io/en/ai/build/tools/custom-tools), or [MCP](https://docs.agora.io/en/ai/build/tools/mcp-tools). When adding tools, set `advancedFeatures.enable_tools` to `true` in [Agent setup](app/api/invite-agent/route.ts).

### How do I adapt this demo to my own use case?

Customize the agent’s prompt, business tools, and interface for your scenario.

## License and Attribution

Licensed under the [MIT License](LICENSE). Retain the [third-party notices](THIRD_PARTY_NOTICES.md).

## More

- **[Recipes](https://recipes.agora.io/):** Explore more Agora demos and integrations.
- **[Docs](https://docs.agora.io/en/ai):** Learn how to build and extend voice agents.
- **[Console](https://console.agora.io/):** Create projects and manage credentials and usage.

## Appointment workspace and captions

The main view shows server-returned days and openings, a tentative selection, and the confirmed appointment with visit details. Choosing a time only selects a current server-validated offer; the agent still reads back the details and asks for confirmation before booking. You can agree in your own words or select **Confirm appointment**. A conditional answer never books a visit. If you correct an unbooked time or visit detail, the previous confirmation expires. Review the revised details before confirming, even if checking the new time takes another try. If you decline, the clinic clears the selection and closes the confirmation card. You can select a time again to start a new review. The transcript shows both speakers as they talk and stays available after the call. Scroll back to read earlier turns and use **Scroll to end** to follow new text. The agent summarizes actual availability windows and offers examples instead of reading the whole grid.

On larger screens, the receptionist and live transcript sit beside the appointment panel. On phones, the call controls sit below the transcript. Switch between week and month, choose a day, then browse six times per page. Dots mean returned openings; unqueried dates request a fresh search. Selection review and confirmed receipt replace the calendar instead of stacking extra cards. Captions identify **You** and **AI receptionist** with a label, icon and separate accent. The calendar appears when scheduling begins. After a verification code is sent, the code field opens automatically. Small screens and enlarged text can scroll.

## Start with Agora CLI

With Node.js 24, pnpm 9.15.9 and the authenticated Agora CLI, choose an existing project with RTC, Signaling and Conversational AI enabled. Replace `PROJECT_NAME` with its name.

```sh
agora init my-app --recipe agora-clinic-appointment-assistant-demo --project "PROJECT_NAME"
cd my-app
pnpm install --frozen-lockfile
```

Keep the CLI-generated `.env.local`. For scheduling, configure `CAL_API_KEY`, `CAL_EVENT_TYPE_ID` and the public HTTPS `AGENT_TOOL_SERVER_URL`. Use a dedicated demo calendar. Booking creates a real event and can send email. Run `pnpm run dev` and open http://localhost:3000.

For an embedded preview, append `?embed=true` and delegate microphone access with `allow="microphone"` on an HTTPS iframe. Start voice explicitly. End the session before leaving. If microphone permissions or storage are blocked, open the demo in a new tab.
