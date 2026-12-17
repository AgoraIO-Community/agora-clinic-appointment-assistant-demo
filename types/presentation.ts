export interface ScenarioPresentation {
  id: string;
  name: string;
  purpose: string;
  summary: string;
  featuresHeading: string;
  features: { icon: 'calendarCheck' | 'calendarClock' | 'mapPin'; title: string; example: string }[];
  builtWith: string[];
  startLabel: string;
  boundaryShort: string;
  outcomes: { id: string; label: string }[];
  developer: {
    sourceUrl: string;
    runCommand: string;
    assistantPrompt: string;
    createCommand: string;
    testRequest: string;
    configurationNote?: string;
    docsUrl: string;
    sdkUrl: string;
    consoleUrl: string;
    cliUrl: string;
    extensionPoints: { title: string; path: string }[];
  };
}
