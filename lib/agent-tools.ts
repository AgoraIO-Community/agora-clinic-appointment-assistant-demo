import type { LlmTool } from 'agora-agents';
import { VISIT_TYPES } from './clinic-schedule';

export function getScenarioTools(baseUrl?: string, session?: string): LlmTool[] {
  if (!baseUrl || !session) return [];
  const url = new URL('/api/clinic', baseUrl);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('CLINIC_TOOL_BASE_URL must be a public HTTPS origin.');
  }

  function tool(action: string, name: string, description: string, properties: Record<string, unknown>): LlmTool {
    const required = Object.keys(properties);
    return {
      type: 'function',
      function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } },
      server: {
        method: 'POST', url: url.href,
        headers: { Authorization: 'Bearer ' + session, 'Content-Type': 'application/json' },
        body: { action, ...Object.fromEntries(required.map((key) => [key, '{{args.' + key + '}}'])) },
      },
    };
  }

  const visitType = { type: 'string', enum: Object.keys(VISIT_TYPES) };
  return [
    tool('search', 'search_clinic_schedule', 'Find clinic openings after confirming the visit type. If matches is false, options are alternatives.', {
      visitType,
      date: { type: 'string', description: 'Clinic-local YYYY-MM-DD or empty for next available date' },
      period: { type: 'string', enum: ['any', 'morning', 'afternoon'] },
      preferredTime: { type: 'string', description: 'Clinic-local HH:mm or empty for no exact preference' },
      avoidTimes: { type: 'array', items: { type: 'string' }, description: 'Clinic-local HH:mm times to exclude. Use [] when none.' },
    }),
    tool('book', 'book_clinic_appointment', 'Book the selected opening only after the caller explicitly confirms the read-back.', {
      visitType, slotId: { type: 'string', description: 'ID of the opening selected from the most recent search' },
      confirmed: { type: 'boolean', description: 'True only after explicit caller confirmation' },
    }),
    tool('front_desk', 'verify_demo_front_desk', 'Verify the sample record before discussing an existing appointment. Never collect real identifiers.', {
      demoRecord: { type: 'string' }, lastName: { type: 'string' },
    }),
  ];
}
