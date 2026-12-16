import type { LlmTool } from 'agora-agents';
import { CLINIC_DEPARTMENTS, VISIT_TYPES } from './clinic-schedule';

function toolServerOrigin(value?: string): string | undefined {
  const configured = value?.trim();
  if (!configured) return undefined;
  const url = URL.parse(configured);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.href !== url.origin + '/') {
    throw new Error('AGENT_TOOL_SERVER_URL must be a public HTTPS origin without a path, query or credentials.');
  }
  return url.origin;
}

export function getAgentToolServerUrl(): string | undefined {
  return toolServerOrigin(process.env.AGENT_TOOL_SERVER_URL);
}

export function getScenarioTools(baseUrl?: string, session?: string): LlmTool[] {
  if (!session) return [];
  const origin = toolServerOrigin(baseUrl);
  if (!origin) return [];
  const url = new URL('/api/clinic', origin);

  function tool(action: string, name: string, description: string, properties: Record<string, unknown>, required = Object.keys(properties)): LlmTool {
    return {
      type: 'function',
      function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } },
      server: {
        method: 'POST', url: url.href,
        headers: { Authorization: 'Bearer ' + session, 'Content-Type': 'application/json' },
        body: { action, audience: 'voice', ...Object.fromEntries(required.map((key) => [key, '{{args.' + key + '}}'])) },
      },
    };
  }

  const visitType = { type: 'string', enum: Object.keys(VISIT_TYPES) };
  const department = { type: 'string', enum: Object.keys(CLINIC_DEPARTMENTS), description: 'The department the caller agreed to, adult or pediatrics' };
  const originalAppointment = { type: 'object', properties: {
        weekday: { type: 'string', enum: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] },
        date: { type: 'string', description: 'Original Boston date YYYY-MM-DD, only when explicitly supplied' },
        time: { type: 'string', description: 'Original Boston local start HH:mm if specified' },
      }, additionalProperties: false };
  const tools = [
    tool('select_slot', 'select_clinic_opening', 'Select a single matched opening. For multiple openings, ask for a specific start time, then narrow the search with date and preferredTime. Never infer a choice from general agreement. Read the returned review exactly and wait for consent.', {
      slotId: { type: 'string', description: 'Exact slot ID returned by the latest search' },
    }),
    tool('selected_slot', 'show_selected_clinic_opening', 'Read the current server-validated opening selected on screen or by voice. Use after a screen selection message, or selection_changed, before reading back the details and asking for booking confirmation. This does not book or reserve.', {}),
    // An explicit "any" has the same meaning as omission. Only bind the two required fields.
    tool('search', 'search_earliest_clinic_openings', 'Find the first available openings when the caller has no scheduling preferences.', {
      department, visitType, period: { type: 'string', enum: ['any'] },
    }, ['department', 'visitType']),
    tool('search', 'search_dated_clinic_openings', 'Use only for a whole Boston day or morning/afternoon. If a start time was spoken use search_clinic_schedule.', {
      department, visitType,
      date: { type: 'string', description: 'Requested Boston date as YYYY-MM-DD' },
      period: { type: 'string', enum: ['any', 'morning', 'afternoon'] },
    }),
    tool('search', 'search_clinic_schedule', 'Find openings for an exact time, excluded times, or a time of day without a date. Put department, visitType and all stated preferences inside input. If matches is false, options are alternatives.', {
      input: {
        type: 'object',
        properties: {
          department, visitType,
          date: { type: 'string', description: 'Clinic-local YYYY-MM-DD. Omit to search upcoming days.' },
          period: { type: 'string', enum: ['any', 'morning', 'afternoon'] },
          preferredTime: { type: 'string', description: 'Clinic-local HH:mm. Omit without an exact preference.' },
          avoidTimes: { type: 'array', items: { type: 'string' }, description: 'Clinic-local HH:mm times to exclude.' },
        },
        required: ['department', 'visitType'],
        additionalProperties: false,
      },
    }),
    tool('book', 'book_clinic_appointment', 'Prepare a read-back with confirmed false. State the returned patient, visit, department, local date/time and optional reason once. Wait for the caller, then use respond_to_clinic_appointment_review for their answer.', {
      department, visitType, slotId: { type: 'string', description: 'ID of the opening selected from the most recent search' },
      patientName: { type: 'string', description: 'Sample patient name provided and confirmed by the caller' },
      reasonForVisit: { type: 'string', maxLength: 240, description: 'Optional brief reason in the caller’s own words, read back and approved for the provider. Pass an empty string if declined. Do not infer a diagnosis or include a transcript.' },
      confirmed: { type: 'boolean', enum: [false], description: 'Always false. Only prepares a proposal.' },
    }),
    tool('edit_visit', 'edit_clinic_visit', 'Use for ANY change to visit type, department or note, even if the caller mentions a time. Send all changes together. Omit unchanged fields. Use only the current verified reference. For a name or email correction open the private screen editor. Return the review before asking for consent.', {
      input: { type: 'object', properties: {
        reference: { type: 'string', description: 'Only for a selected saved appointment. Omit before booking.' },
        department, visitType,
        reasonForVisit: { type: 'string', maxLength: 240, description: 'Caller-approved note. Empty string removes it. Omit to keep it.' },
        date: { type: 'string', description: 'New Boston date YYYY-MM-DD, only if changing it.' },
        time: { type: 'string', description: 'New Boston start HH:mm, only if changing it.' },
        openEditor: { type: 'boolean', description: 'True to open the private on-screen form for contact changes.' },
      }, additionalProperties: false },
    }),
    tool('pending_review', 'show_clinic_review', 'Read the latest proposal after screen edits. Only a returned reviewId can be confirmed.', {}),
    tool('discard_changes', 'discard_clinic_changes', 'End the current draft, lookup, verification or proposed change. Keep all saved visits. Use even without a reviewId. Never cancels a saved appointment.', {}),
    tool('booking_decision', 'respond_to_clinic_appointment_review', 'Respond to the current booking, edit, move or cancellation proposal. Confirm only clear authorization for this exact proposal. Conditions, mixed replies, corrections, questions and refusals never authorize a write. Include the entire current reply verbatim. A refusal ends this task. Use the returned reviewId, never an appointment reference.', {
      reviewId: { type: 'string', description: 'Copy reviewId from the pending confirmation_required result.' },
      decision: { type: 'string', enum: ['confirm', 'decline', 'change', 'unclear'] },
      reply: { type: 'string', description: 'The complete current caller utterance, including any condition or correction. Do not paraphrase or truncate.' },
    }),
    tool('booking_status', 'check_clinic_booking', 'Check the original request after any uncertain booking, edit, cancellation or move. Never resubmit the write.', {}),
    tool('current_appointment', 'show_current_clinic_appointment', 'Required on every question about a current visit, even immediately after a change. Read the live appointment and show its card.', {}),
    tool('prepare_reschedule', 'prepare_clinic_reschedule', 'Time-only move of a saved appointment. Use edit_clinic_visit for changes to visit type or note. Use a new search for an unbooked choice. The service finds the verified original and checks the replacement together. Use only the facts the caller supplied. On later turns the service remembers the original. Read its question verbatim and wait for the answer.', {
      input: { type: 'object', properties: {
        visitType, department,
        reasonForVisit: { type: 'string', maxLength: 240, description: 'Only if also editing the note. Empty removes it.' },
        original: { ...originalAppointment, description: 'Only facts spoken about the OLD appointment. A weekday alone is sufficient. Omit on follow-up turns.' },
        date: { type: 'string', description: 'Requested NEW Boston date as YYYY-MM-DD.' },
        weekday: { type: 'string', description: 'NEW weekday if the caller said one. Copy independently of the date.' },
        time: { type: 'string', description: 'Requested NEW Boston start time as HH:mm.' },
      }, additionalProperties: false },
    }),
    tool('reset_intake', 'reset_clinic_intake', 'Clear the current appointment selection and start a separate visit intake. Existing bookings remain on the calendar and can be retrieved through verified email lookup.', {}),
    tool('front_desk_contact', 'show_clinic_front_desk', 'Show the clinic front desk details when the caller requests staff or there are no suitable new appointments.', {}),
    tool('cancel', 'cancel_clinic_appointment', 'Prepare a cancellation of the selected saved appointment. Call before asking for confirmation. Read the review and submit the next answer through respond_to_clinic_appointment_review.', {
      input: { type: 'object', properties: {
        reference: { type: 'string', description: 'Reference returned by the current or verified appointment tool; never ask the caller to memorize it' },
      }, required: ['reference'], additionalProperties: false },
    }),
    tool('request_verification', 'request_appointment_verification', 'Send a short email verification code to the contact entered before this call. Ask the caller to enter it privately on screen; never ask them to speak the code.', {}),
    tool('find_my_appointments', 'find_my_clinic_appointments', 'Find verified appointments. For a move, include only the ORIGINAL weekday/date/time the caller actually gave in input.original. For "move the Friday one to Monday", use purpose reschedule and original {weekday:"friday"}. This selects the matching original and returns its reference. Ask if ambiguous; search new openings separately.', {
      input: { type: 'object', properties: { purpose: { type: 'string', enum: ['lookup', 'reschedule'] }, original: originalAppointment },
        required: ['purpose'], additionalProperties: false },
    }),
    tool('select_appointment', 'select_my_clinic_appointment', 'Select the EXISTING appointment the caller means from verified results. Use only the weekday, date or time the caller supplied for the ORIGINAL visit. For "the Friday one", pass only weekday friday. If ambiguous ask which local time or date.', {
      choice: originalAppointment,
    }),
  ];
  return tools;
}
