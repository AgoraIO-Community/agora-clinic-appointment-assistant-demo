# Clinic Appointment Assistant Architecture

## Components

The browser uses Agora RTC for audio and RTM for transcript and Agent events. Next.js signs credentials, starts and stops the managed Agent, and serves the fictional scheduling API.

## Session time limit

LandingPage enforces a ten-minute browser session deadline from successful startup. It reuses the manual stop flow, checks wall time every second and on focus/visibility changes, and retries failed stops every five seconds. Successful stop retains the transcript and shows a timeout notice; starting again resets the deadline. Effect cleanup removes the timer/listeners. This is not a server-side usage cap: closed pages, suspended devices and network failures can delay Agent shutdown.

The conversation header shows a small, muted countdown (10:00 left) immediately before the connection status. The last minute is highlighted, with an automatic-stop notice for screen readers. At the deadline the timer stays at 00:00 until stopping succeeds. Screen readers do not announce every tick.

## Start and stop

The page requests an RTC/RTM token and starts the managed Agent using requester_id and channel_name. RTM is ready before the RTC conversation component mounts. End conversation stops the Agent, logs out RTM and unmounts hook-owned media. No customer, shopping, follow-up or event session participates in startup.

## State

Scenario instructions and static public reference material are bundled with the app. The transcript, Inspector and calendar confirmation state live in browser memory. On Vercel the clinic API stores per-call offers, booking requests and receipt selections in Redis. The fictional calendar is shared across calls. Booking and rescheduling update the session and calendar atomically. Only the last four digits of the optional callback number are stored.

Earliest-opening and dated searches bind their required top-level arguments to the existing REST search action. For exact times, exclusions or an undated time of day, the REST tool binds one required `input` object containing the caller’s preferences. A missing variable in an Agora REST template fails before the clinic receives the request. See [Agora custom tools](https://docs.agora.io/en/ai/build/tools/custom-tools).

## Ownership and invariants

LandingPage owns bootstrap and RTM. ConversationComponent owns RTC/toolkit subscriptions and uses the StrictMode guard. Preserve local-user UID normalization and interrupted turns. Token, invite and stop routes own privileged operations. The invite route attaches clinic REST tools when CLINIC_TOOL_BASE_URL is configured.

## Deployment

The browser uses Agora RTC for audio and RTM for transcript and Agent events. Next.js signs credentials, starts and stops the managed Agent, and serves the fictional scheduling API.

Supply NEXT_PUBLIC_AGORA_APP_ID at build and runtime and keep NEXT_AGORA_APP_CERTIFICATE server-only. Set the server-side REDIS_URL for each hosted environment. A local single-process demo can use memory when Redis is omitted. Set CLINIC_TOOL_BASE_URL to its public HTTPS origin to enable booking via Agora voice tools. Verify actual speech and hosted access separately.

## Usage FAQ ownership

`components/ScenarioFaq.tsx` owns static usage answers; `styles/faq.css` owns disclosure styling, scrolling and transitions. Its header trigger and content share a Radix Dialog root in `LandingPage`. Dialog handles focus trapping, Escape/backdrop dismissal and returning focus to the trigger. FAQ has no session or business API calls.

## Conversation behavior

The assistant handles clinic information and administrative visit classification. An emergency prompt interrupts intake immediately with guidance to call 911 or the local emergency number. For routine symptoms, the assistant uses the patient's age group and the clinic's supported departments to suggest a starting point. The clinic front desk handles cancellations and clinical questions.

For new bookings, confirm Adult care or Pediatrics, then confirm the visit type before searching. The two departments have separate fictional schedules. Booking requires a sample patient name and explicit confirmation. A sample callback number is optional and can be local or international. The service checks the selected opening within its department and returns the same result on retry.

Sample bookings are indexed by reference. A voice session selects a previous booking when the sample patient name and original Boston date and time match one record. If that lookup cannot select a record, use the booking reference and sample last name. Rescheduling checks the latest offer and updates the booking atomically after confirmation. Resetting intake clears the session's selection and offers so the caller can begin a separate booking. A returning call can look up the appointment from any backend process using the same Redis store.

The browser polls the session for booking progress and displays the selected appointment as a card. The card shows the reference, the appointment details and an optional Google Calendar action. A sample callback number is displayed by its last four digits.

## Token lifetime compatibility

Browser RTC/RTM tokens and server-side Agent/REST tokens use the shared ten-minute `TOKEN_LIFETIME_SECONDS` duration. Token builders take durations, not Unix expiry timestamps. Keep the App Certificate and ConvoAI-capable REST tokens on the server.

The Agent start/stop routes explicitly mint tokens with `ConvoAITokenBuilder.buildToken` and pass the supported SDK `authToken` / session `token` options. This avoids the `agora-agents` 2.14.0 / `agora-token` 2.0.7 positional-argument mismatch: the SDK helper otherwise treats publisher role `1` as a one-second token lifetime. Do not patch installed dependencies or add blanket overrides. `verify:api` exercises the real SDK serialization with intercepted network transport, decodes and verifies actual signed tokens, and checks a 600-second lifetime for browser, REST start, Agent RTC/RTM and REST stop tokens. Revisit the explicit-token compatibility path only after an upstream SDK correction passes this regression and live acceptance.

## Lint dependency security compatibility

The registry audit reports GHSA-g3hv-75wg-m249 in minimatch 10.2.6, including the latest typescript-estree 8.72.2 dependency range. A parent-scoped pnpm override selects minimatch 11.0.1 only for `@typescript-eslint/typescript-estree>minimatch`; it does not replace unrelated consumers. Node.js 24 satisfies its runtime requirement, and the caller uses the retained CommonJS `minimatch` function with `dot: true`. Recheck and remove this compatibility override when the upstream dependency range includes a patched version. Run the complete verification suite and an official-registry audit after lockfile updates.

## Optional separate API origin

The frontend can route its existing API paths to a separate backend by setting DEMO_STATEFUL_API_ORIGIN at build time. Configure CLINIC_TOOL_BASE_URL on the backend to its public HTTPS origin. Keep DEMO_STATEFUL_API_ORIGIN empty when the frontend and API share a deployment.

Check the hosted flow by starting a session from Vercel, completing the business transaction, and verifying that the transcript displays the resulting receipt.
