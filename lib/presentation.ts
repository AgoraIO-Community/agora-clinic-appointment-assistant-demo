import type { ScenarioPresentation } from '@/types/presentation';
export type { ScenarioPresentation } from '@/types/presentation';

export const presentation: ScenarioPresentation = {
  "id": "05-medical-triage-booking",
  "name": "Clinic Appointment Assistant",
  "purpose": "Clinic questions and visit planning",
  "summary": "Book or change a visit by voice with the AI receptionist at Agora Family Clinic in Boston.",
  "featuresHeading": "Try saying",
  "features": [
    {
      "icon": "calendarCheck",
      "title": "Book a visit",
      "example": "What’s the earliest opening for a checkup?"
    },
    {
      "icon": "calendarClock",
      "title": "Reschedule",
      "example": "Can I move my visit to Friday morning?"
    },
    {
      "icon": "mapPin",
      "title": "Plan your visit",
      "example": "Where can I park near the clinic?"
    }
  ],
  "builtWith": [
    "Agora Conversational AI",
    "Agents SDK",
    "Next.js"
  ],
  "startLabel": "Talk to clinic reception",
  "boundaryShort": "Fictional clinic with real demo calendar bookings through Cal.com; no medical care is provided.",
  "outcomes": [
    {
      "id": "helpful",
      "label": "The conversation helped"
    },
    {
      "id": "needs-guidance",
      "label": "I need more guidance"
    }
  ],
  "developer": {
    "sourceUrl": "https://github.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo",
    "configurationNote": "Configure Cal.com using server-only CAL_API_KEY and CAL_EVENT_TYPE_ID. Voice tools need a public HTTPS AGENT_TOOL_SERVER_URL; server RTM updates need Agora REST credentials. Redis shares temporary call, verification and retry state across API instances; a single Node process can use memory. Calendar bookings remain in Cal.com. Keep all secrets out of browser code.",
    "runCommand": "pnpm install --frozen-lockfile\npnpm run doctor\npnpm run dev",
    "assistantPrompt": "Help me create and run the Clinic Appointment Assistant using Agora CLI.\n\nCheck that Agora CLI is installed and ready. If installation or an upgrade is needed, ask before proceeding. Guide me through browser login when required.\n\nGet the recipe details:\nagora recipes show agora-clinic-appointment-assistant-demo --json\n\nRead its implementation guide:\nhttps://raw.githubusercontent.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo/main/RECIPE.md\n\nReference source:\nhttps://github.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo\n\nBefore initialization, confirm which Agora project to use. Ask before creating a new Agora project.\n\nInitialize the app in a new or empty directory. Replace <confirmed-project-id> with the actual ID of the project confirmed above before running:\nagora init my-clinic-app --recipe agora-clinic-appointment-assistant-demo --project <confirmed-project-id> --json\n\nLet the CLI configure the credentials. Never print the App Certificate in chat or expose it in browser code.\n\nFollow the returned nextSteps to install dependencies. Help configure the required server-only CAL_API_KEY and CAL_EVENT_TYPE_ID for a dedicated Cal.com demo calendar, plus the public HTTPS AGENT_TOOL_SERVER_URL for voice tools. Do not invent availability or substitute a simulated calendar when configuration is missing. Then start the app. Help diagnose and resolve any errors.\n\nProvide the local URL and guide me through microphone access. Help me test this request:\n\"What are the clinic hours, and how should I prepare for a visit?\"\n\nReport what was verified and what still needs testing. Follow the capabilities and limits in the implementation guide; do not claim external actions were completed without verification.",
    "docsUrl": "https://docs.agora.io/en/ai/build/build-server-client",
    "sdkUrl": "https://github.com/AgoraIO/agora-agents-ts",
    "consoleUrl": "https://console.agora.io/",
    "cliUrl": "https://github.com/AgoraIO/cli",
    "extensionPoints": [
      {
        "title": "Change the conversation",
        "path": "lib/agent-config.ts"
      },
      {
        "title": "Choose models and voice",
        "path": "lib/runtime-profile.ts"
      },
      {
        "title": "Adapt scenario UI copy",
        "path": "lib/presentation.ts"
      }
    ],
    "createCommand": "npx agora-clinic-appointment-assistant-demo@latest my-clinic-app\ncd my-clinic-app",
    "testRequest": "What are the clinic hours, and how should I prepare for a visit?"
  }
};

export function getScenarioPresentation(): ScenarioPresentation { return presentation; }
