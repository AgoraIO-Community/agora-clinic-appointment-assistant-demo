# Clinic Appointment Assistant Architecture

## Components

The browser uses Agora RTC for audio and RTM for transcript and Agent events. Next.js signs credentials, starts and stops the managed Agent, and serves the clinic tool API using Cal.com for all calendar operations.

## Session time limit

LandingPage enforces a ten-minute browser session deadline from successful startup. It reuses the manual stop flow, checks wall time every second and on focus/visibility changes, and retries failed stops every five seconds. Successful stop retains session history internally, keeps the appointment workspace and shows a timeout notice; starting again resets the deadline. Effect cleanup removes the timer/listeners. This is not a server-side usage cap: closed pages, suspended devices and network failures can delay Agent shutdown.

The conversation header shows a small, muted countdown (10:00 left) immediately before the connection status. The last minute is highlighted, with an automatic-stop notice for screen readers. At the deadline the timer stays at 00:00 until stopping succeeds. Screen readers do not announce every tick.

## Start and stop

The page requests an RTC/RTM token and starts the managed Agent using requester_id and channel_name. RTM is ready before the RTC conversation component mounts. End conversation stops the Agent, logs out RTM and unmounts hook-owned media. No customer, shopping, follow-up or event session participates in startup.

## State

Cal.com is the only calendar integration. Missing API key or event type configuration returns an unavailable state, never seeded availability. Simulated provider responses exist only in tests.

Scenario instructions and static public reference material are bundled with the app. The transcript, Inspector and displayed appointment snapshot live in browser memory. The clinic API stores per-call offers, booking requests and receipt selections in a process-wide in-memory Map by default, both locally and on a deployed single Node process. Setting REDIS_URL selects Redis for shared state. Vercel API deployments require Redis. The store keeps a private per-call contact, verification grant, offered slots, operation records and safe appointment selections; Cal.com owns calendar bookings. Neither memory nor Redis is a second calendar. Do not mistake Redis transactions for atomic Cal.com operations.

Earliest-opening and dated searches bind their required top-level arguments to the existing REST search action. For exact times, exclusions or an undated time of day, the REST tool binds one required `input` object containing the caller’s preferences. A missing variable in an Agora REST template fails before the clinic receives the request. See [Agora custom tools](https://docs.agora.io/en/ai/build/tools/custom-tools).

## Ownership and invariants

LandingPage owns bootstrap and RTM. ConversationComponent owns RTC/toolkit subscriptions and uses the StrictMode guard. Preserve local-user UID normalization and interrupted turns. Token, invite and stop routes own privileged operations. The invite route attaches clinic REST tools when AGENT_TOOL_SERVER_URL is configured.

## Tool server and app API addresses

`AGENT_TOOL_SERVER_URL` is the public HTTPS origin that Agora calls for tools; the application appends `/api/clinic`. It is read at server runtime and is not a model-provider URL. Use this exact variable name in local and deployed environments. A blank/unset value disables voice tools. Paths, queries, fragments, credentials and non-HTTPS URLs are rejected.

The default is one Next.js backend: the browser calls its token/start/stop endpoints, and Agora calls its signed clinic tool endpoint. Startup binds the contact and RTM channel to the same clinic state store used by tools. `DEMO_STATEFUL_API_ORIGIN` changes where a separately deployed Next.js frontend proxies **all** app API routes at build time; it does not move only tools. Keep it empty on the backend and in the default combined deployment.

These are distinct request flows, not independently deployable state owners today. Pointing `AGENT_TOOL_SERVER_URL` at an unrelated process loses the startup-initialized contact/channel/operation state unless that service implements the same session and shared-state contract. A future tool-only service should expose an explicit session-bootstrap interface and own or share the required state; changing the URL is not that implementation.

## Deployment

The browser uses Agora RTC for audio and RTM for transcript and Agent events. Next.js signs credentials, starts and stops the managed Agent, and serves the clinic tool API using Cal.com for all calendar operations.

Supply NEXT_PUBLIC_AGORA_APP_ID at build and runtime and keep NEXT_AGORA_APP_CERTIFICATE server-only. For the lightweight deployed demo, run exactly one long-lived Node worker or Docker container with REDIS_URL empty. The existing Docker command is `node server.js`; use one replica, no cluster workers or autoscaling, and route browser APIs and Agora callbacks to that same process. The synchronous in-memory read/mutate/write section shares state across requests in that process. Use REDIS_URL before adding API processes or running the API on Vercel; sticky browser sessions alone do not pin separate Agora callbacks. See the [single-instance commands](README.md#deploy-single-instance).

Memory is temporary: a restart or redeploy clears active call state, verification grants/attempts/consumed-code markers, operation retry records. It does not cancel or delete Cal.com appointments. End active calls before planned restarts. Start a fresh call and verify email again to retrieve an existing Cal.com booking; if a write was interrupted, check its actual provider outcome before trying again. Retry protection and verification limits do not survive process loss. Existing signed tokens do not restore erased contact/authorization state; do not resume old calls as if their operation records survived. Set AGENT_TOOL_SERVER_URL to its public HTTPS origin to enable booking via Agora voice tools. Set the required `CAL_API_KEY` and `CAL_EVENT_TYPE_ID`; see the README setup. Server RTM publishing additionally requires `AGORA_CUSTOMER_ID` / `AGORA_CUSTOMER_SECRET`. These are REST credentials, not the App Certificate. Verify actual speech and hosted access separately.

## Usage FAQ ownership

`components/ScenarioFaq.tsx` owns static usage answers; `styles/faq.css` owns disclosure styling, scrolling and transitions. Its header trigger and content share a Radix Dialog root in `LandingPage`. Dialog handles focus trapping, Escape/backdrop dismissal and returning focus to the trigger. FAQ has no session or business API calls.

## Conversation behavior

The assistant handles clinic information and administrative visit classification. An emergency prompt interrupts intake immediately with guidance to call 911 or the local emergency number. For routine symptoms, the assistant uses the patient's age group and the clinic's supported departments to suggest a starting point. The agent can cancel a selected demo appointment after confirmation; clinical questions and unsupported operations still go to the clinic front desk.

For new bookings, confirm Adult care or Pediatrics and the visit type. Both use one configured 30-minute event type. The browser forwards scheduling facts from final patient turns. The browser extracts Boston dates, original and requested times, ranges, exclusions and explicitly dictated notes. The server checks model arguments against these facts and narrows a live offer only when the spoken choice identifies one start. Conflicting facts require clarification. A change to intake details uses the same replacement review even when the agent requests a move. Multiple options require a specific voice choice, a delegated earliest opening or a signed screen selection. Patients can leave a tentative search or an unfinished lookup without cancelling a saved visit.

The booking tool also accepts an optional `reasonForVisit` supplied by the caller and read back with the other details. The server normalizes it to a short string (maximum 240 characters), retains it in Cal.com intake metadata, and returns it to the receipt. Cal.com receives a readable visit summary in `bookingFieldsResponses.notes`; the event type must keep its default `notes` field enabled. Rescheduling preserves these details. Never invent a diagnosis or insert the full transcript into provider notes.

Names and booking references are not authentication. The server binds the pre-call contact to the signed session, sends/verifies a native Cal.com email code, and grants time-limited access to the same normalized email. Booking lists and single-booking reads must also match the configured event type and single-attendee owner. Only safe fields and app-owned references reach the model/browser. Codes, raw provider payloads and other attendees never enter model context. Appointments created in the current signed session remain accessible there without a second verification challenge. Email verification proves access to the booking contact, not legal or patient identity. Callers without access to that mailbox use the front-desk fallback; no lookup bypass is provided.

Voice cancellation, draft dismissal and intake reset require a matching request from the latest final browser turn. The server checks the action and any spoken cancellation target inside the transaction that changes the proposal. Conflicts return `clarification_required`. An edit retry on the original confirmation turn can recover the completed `updated` receipt when the requested details and selected appointment still match. A later matching edit returns `unchanged` with the current saved details.

For unbooked visits, a spoken correction retires the previous review and clears its selectable openings before checking availability. The draft retains the revised search and note across failed checks. An echoed proposal ID may identify only that superseded draft for a voice edit. It cannot authorize a saved appointment change or a confirmation. The browser refreshes its snapshot after invalidation, even without RTM.

The signed browser can confirm the current review by ID or report the final voice reply following the matching appointment details. The voice model interprets that entire reply in context and returns its decision, quote and review ID. The server books only when both sources match the current review and the decision is to confirm. Both paths share the server booking claim. A matching final reply suspends screen confirmation while the voice decision is pending. An explicit decline invalidates the current review ID and clears its tentative slot in the same state transaction. The server notifies the browser to refresh the appointment view. Selecting the same time again creates a fresh review after a decline or a missing decision. A verified original weekday, date or local time selects a matching appointment. Ambiguous matches require clarification. Opening the editor suspends the prior proposal. Closing or revising it issues a new review ID. All calendar mutations require the current proposal and a matching final voice reply plus model decision, or an explicit confirmation on screen. Spoken reviews allow equivalent date and time phrasing while checking the patient, action, ordered times and applicable intake changes. Interrupted reviews and partial answers cannot authorize changes.

Use the on-screen editor for patient name and email corrections. Verify a new email in a separate challenge. The existing contact and its lookup authorization remain in effect until the switch succeeds. The agent receives only the review, without the new email or code.

Cal.com v2 [rescheduling](https://cal.com/docs/api-reference/v2/bookings/reschedule-a-booking) keeps the original intake. A confirmed details edit uses an explicitly reviewed replacement for an accepted demo visit with intact notes. The service serializes mutations by original UID, rechecks the current appointment and available starts, and verifies a newly created visit before cancelling the original. For the identical interval only, the [create request](https://cal.com/docs/api-reference/v2/bookings/create-a-booking) uses `allowConflicts` after rechecking [availability excluding the original UID](https://cal.com/docs/api-reference/v2/slots/get-available-time-slots-for-an-event-type). An account that rejects overlapping replacement requests can refuse such changes. This sequence can send calendar emails and cannot be atomic. The service withdraws a pending replacement or compensates a definite cancellation rejection after validating both visits. A lost response keeps the operation unresolved. **Check result** reconciles by request ID and owned booking UIDs, without repeating a submitted write.

The Cal.com adapter records operation intent before sending writes. Repeated submissions reuse the recorded operation; uncertain outcomes require status reconciliation instead of blind rebooking. Rescheduling requires a current offer and caller confirmation; cancellation retains a cancelled receipt. Resetting intake must not erase an unresolved mutation. A later call verifies email and retrieves matching upcoming/pending appointments, choosing by date/time if more than one exists. Past/cancelled history is not a returning lookup feature; a current-session cancellation still retains its receipt.

After a committed tool action, `lib/clinic-events.ts` publishes a `clinic.snapshot.changed` RTM event with the session ID and revision. The browser checks channel/publisher/session/revision, coalesces notifications, and fetches `/api/clinic` with its signed session. The message payload is never appointment truth. Initial reads, reconnect/focus and an explicit Refresh appointment action recover missed updates. There is no routine polling. Without RTM REST credentials, transitions to speaking or listening also trigger an authenticated snapshot read.

The receipt displays booked/pending/cancelled state and server-returned openings. Cards show the actual demo booking result; they do not offer a second Google event-template save.

## Token lifetime compatibility

Browser RTC/RTM tokens and server-side Agent/REST tokens use the shared ten-minute `TOKEN_LIFETIME_SECONDS` duration. Token builders take durations, not Unix expiry timestamps. Keep the App Certificate and ConvoAI-capable REST tokens on the server.

The Agent start/stop routes use the Conversational AI v3 API through `agora-agents` 3 (default host `https://agents.api.agora.io`). They explicitly mint ten-minute tokens with `ConvoAITokenBuilder.buildToken` and pass them as the SDK `authToken` (REST `Authorization: agora token=`) and session `token` (Agent RTC/RTM), so every credential the routes issue keeps the same 600-second lifetime. `start()` returns the v3 session ID, which the browser sends back as `agent_id`; the stop route ends that session with `sessions.stop`. Sessions carry `lifecycle.max_duration_ms` equal to the token lifetime, the `chorus` audio scenario and flat v3 turn detection (`startOfSpeech` / `endOfSpeech`). v3 always delivers transcripts, state, metrics and errors over RTM and enables tools whenever `llm.tools` is set. Function-tool names must match `^[A-Za-z][A-Za-z0-9]{0,63}$`, so tools use camelCase names. `verify:api` exercises the real SDK serialization with intercepted network transport, decodes and verifies actual signed tokens, and checks a 600-second lifetime for browser, REST start, Agent RTC/RTM and REST stop tokens.

## Lint dependency security compatibility

The registry audit reports GHSA-g3hv-75wg-m249 in minimatch 10.2.6, including the latest typescript-estree 8.72.2 dependency range. A parent-scoped pnpm override selects minimatch 11.0.1 only for `@typescript-eslint/typescript-estree>minimatch`; it does not replace unrelated consumers. Node.js 24 satisfies its runtime requirement, and the caller uses the retained CommonJS `minimatch` function with `dot: true`. Recheck and remove this compatibility override when the upstream dependency range includes a patched version. Run the complete verification suite and an official-registry audit after lockfile updates.

## Optional separate API origin

A separately hosted Next.js frontend can proxy token, start, stop and all current clinic API paths (`/api/clinic`, `/api/clinic/config`, `/api/clinic/identity`) to the one backend by setting DEMO_STATEFUL_API_ORIGIN at build time. These beforeFiles rewrites take precedence over its local API handlers; this is a Next.js deployment, not a static export. Configure AGENT_TOOL_SERVER_URL on the backend to its public HTTPS origin. Keep DEMO_STATEFUL_API_ORIGIN empty when the frontend and API share a deployment.

For a Vercel frontend with a separate backend, set DEMO_STATEFUL_API_ORIGIN on the frontend and rebuild. Keep provider credentials and state on the backend; the frontend still needs the same public Agora App ID at build time. The backend can omit Redis only while it is one Node process. Verify that config, verification, browser snapshots and Agora callbacks reach that same backend. Check the hosted flow by completing a business transaction and confirming the resulting receipt in the workspace.

## Workspace and captions

`ClinicAppointmentWorkspace` renders authenticated offered slots, search filters, tentative selection, verification state and confirmed receipts. Day tabs filter only returned slots. Signed `select_slot` validates the offered slot and expiration without booking; the browser refreshes the snapshot rather than overwriting newer selections from the POST result. It sends the canonical intent via toolkit `sendText` with `APPEND`. `showSelectedClinicOpening` gives the model authoritative selection; booking/rescheduling still require explicit confirmation and a current offer. New searches invalidate prior choices. Snapshot fields distinguish pending, expired, truncated and empty offers. One local expiry timer removes expired choices; there is no periodic API polling.

`ClinicCaptions` displays the normalized SDK history during and after the call. TEXT updates replace the current stream snapshot. Consecutive streams from the same speaker and turn appear together. `clinic-caption-turn` reads metadata.final and metadata.turn_status, and the interruption event marks the affected agent turn. Scrolling back pauses following until the reader returns to the end. Inspector uses the same turns. RTC/RTM ownership and UID normalization are unchanged.

Calendar view, page and expanded details are local presentation state. A changed server search moves the day view; authoritative selection and booking results determine review/receipt. Local navigation never creates appointments. Provider-specific calendar bounds come from `clinicSearchDateRange`, shared with backend constants. The existing state-driven AgentSignal remains mounted across views; speaker labels/icons/accent distinguish transcript speakers without changing transcript or RTC ownership.
