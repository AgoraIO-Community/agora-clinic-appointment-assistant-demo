import type { LlmTool } from 'agora-agents';
import { CLINIC_DEPARTMENTS, VISIT_TYPES } from './clinic-schedule';
import { clinicProvider } from './cal-provider';

function toolServerOrigin(value?: string): string | undefined {
  const configured = value?.trim();
  if (!configured) return undefined;
  const url = URL.parse(configured);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.href !== url.origin + '/') {
    throw new Error('AGENT_TOOL_SERVER_URL (legacy CLINIC_TOOL_BASE_URL) must be a public HTTPS origin without a path, query or credentials.');
  }
  return url.origin;
}

export function getAgentToolServerUrl(): string | undefined {
  // A nonblank canonical value wins; an invalid value must not fall back silently.
  return toolServerOrigin(process.env.AGENT_TOOL_SERVER_URL?.trim() || process.env.CLINIC_TOOL_BASE_URL);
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
        body: { action, ...Object.fromEntries(required.map((key) => [key, '{{args.' + key + '}}'])) },
      },
    };
  }

  const visitType = { type: 'string', enum: Object.keys(VISIT_TYPES) };
  const department = { type: 'string', enum: Object.keys(CLINIC_DEPARTMENTS), description: 'The department the caller agreed to, adult or pediatrics' };
  const tools = [
    tool('select_slot', 'select_clinic_opening', 'Select an opening from the current availability after the caller chooses by voice. This does not reserve or book it. Read back and get explicit confirmation before booking or moving an appointment.', {
      slotId: { type: 'string', description: 'Exact slot ID returned by the latest search' },
    }),
    tool('selected_slot', 'show_selected_clinic_opening', 'Read the current server-validated opening selected on screen or by voice. Use after a screen selection message, or selection_changed, before reading back the details and asking for booking confirmation. This does not book or reserve.', {}),
    // An explicit "any" has the same meaning as omission. Only bind the two required fields.
    tool('search', 'search_earliest_clinic_openings', 'Find the first available openings when the caller has no scheduling preferences.', {
      department, visitType, period: { type: 'string', enum: ['any'] },
    }, ['department', 'visitType']),
    tool('search', 'search_dated_clinic_openings', 'Find openings on a given Boston date, optionally limited to morning or afternoon. Use any for the whole day.', {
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
    tool('book', 'book_clinic_appointment', 'Submit the selected opening only after the caller confirms the appointment details.', {
      department, visitType, slotId: { type: 'string', description: 'ID of the opening selected from the most recent search' },
      patientName: { type: 'string', description: 'Sample patient name provided and confirmed by the caller' },
      phone: { type: 'string', description: 'Optional sample callback number in local or international format. Pass an empty string if the caller skips it.' },
      reasonForVisit: { type: 'string', maxLength: 240, description: 'Optional brief reason in the caller’s own words, read back and approved for the provider. Pass an empty string if declined. Do not infer a diagnosis or include a transcript.' },
      confirmed: { type: 'boolean', description: 'True only after explicit caller confirmation of the time, visit type and optional reason' },
    }),
    tool('booking_status', 'check_clinic_booking', 'Check the original submission for the selected opening. Use after a pending or uncertain submission.', {
      slotId: { type: 'string', description: 'ID of the selected opening in the original submission' },
    }),
    tool('current_appointment', 'show_current_clinic_appointment', 'Read the current sample appointment and show its card.', {}),
    tool('lookup_appointment_by_time', 'lookup_clinic_appointment_by_time', 'Find a single sample appointment using the patient name and the original Boston date and time. If the result needs a reference, ask for the APPT reference and last name.', {
      input: {
        type: 'object',
        properties: {
          patientName: { type: 'string', description: 'Full sample name used for booking' },
          date: { type: 'string', description: 'Original appointment date as YYYY-MM-DD in Boston' },
          time: { type: 'string', description: 'Original appointment time as HH:mm in Boston' },
        },
        required: ['patientName', 'date', 'time'],
        additionalProperties: false,
      },
    }),
    tool('lookup_appointment', 'lookup_clinic_appointment', 'Find a previous sample booking using the APPT reference and patient last name. Show the card when found.', {
      input: {
        type: 'object',
        properties: {
          reference: { type: 'string', description: 'Sample APPT booking reference' },
          lastName: { type: 'string', description: 'Sample patient last name' },
        },
        required: ['reference', 'lastName'],
        additionalProperties: false,
      },
    }),
    tool('reschedule', 'reschedule_clinic_appointment', 'Move an open sample appointment to a returned replacement slot after the caller explicitly confirms the change.', {
      input: {
        type: 'object',
        properties: {
          reference: { type: 'string', description: 'Reference from the current or verified appointment' },
          slotId: { type: 'string', description: 'Replacement slot ID from the most recent schedule search' },
          confirmed: { type: 'boolean', description: 'True after the caller confirms the replacement date and time' },
        },
        required: ['reference', 'slotId', 'confirmed'],
        additionalProperties: false,
      },
    }),
    tool('reset_intake', 'reset_clinic_intake', 'Clear the current appointment selection and start a separate visit intake. Existing bookings remain available by reference.', {}),
    tool('front_desk_contact', 'show_clinic_front_desk', 'Show the clinic front desk details when the caller requests staff or there are no suitable new appointments.', {}),
    tool('front_desk', 'verify_demo_front_desk', 'Verify the sample record before discussing an existing appointment. Never collect real identifiers.', {
      demoRecord: { type: 'string' }, lastName: { type: 'string' },
    }),
    tool('cancel', 'cancel_clinic_appointment', 'Cancel the selected appointment only after reading back the time and receiving explicit caller agreement.', {
      input: { type: 'object', properties: {
        reference: { type: 'string', description: 'Reference returned by the current or verified appointment tool; never ask the caller to memorize it' },
        confirmed: { type: 'boolean', description: 'True only after explicit cancellation confirmation' },
      }, required: ['reference', 'confirmed'], additionalProperties: false },
    }),
    tool('request_verification', 'request_appointment_verification', 'Send a short email verification code to the contact entered before this call. Ask the caller to enter it privately on screen; never ask them to speak the code.', {}),
    tool('find_my_appointments', 'find_my_clinic_appointments', 'After email verification, find only this caller’s upcoming appointments. No name, email or confirmation code argument is accepted. If verification is required, request it.', {}),
    tool('select_appointment', 'select_my_clinic_appointment', 'Select one of the appointments returned by verified lookup, using the reference internally. The caller can choose by date and time.', {
      reference: { type: 'string', description: 'Reference from the verified appointment list' },
    }),
  ];
  const cal = clinicProvider() === 'cal';
  const unsupported = cal
    ? ['lookup_clinic_appointment', 'lookup_clinic_appointment_by_time', 'verify_demo_front_desk']
    : ['request_appointment_verification', 'find_my_clinic_appointments', 'select_my_clinic_appointment'];
  return tools.filter(item => !unsupported.includes(item.function.name));
}
