process.env.CLINIC_BOOKING_PROVIDER = 'stub';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Agent } from 'agora-agents';
import { NextRequest } from 'next/server';
import { getScenarioTools } from '../lib/agent-tools';
import { getScenarioConfig, getScenarioPrompt } from '../lib/agent-config';
import { getScenarioPresentation } from '../lib/presentation';

async function main() {
  const config = getScenarioConfig();
  assert.equal(getScenarioPresentation().id, config.id);
  assert.deepEqual(getScenarioTools(), []);
  assert.match(getScenarioPrompt(), /Voice booking tools are unavailable/);
  const landing = fs.readFileSync('components/LandingPage.tsx', 'utf8');
  assert.doesNotMatch(landing, /api\/scenarios|shopping_session_id|event_session_id|followUpApi|useShopping|useFollowUps/);

  process.env.NEXT_PUBLIC_AGORA_APP_ID = '0123456789abcdef0123456789abcdef';
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';
  const { POST } = await import('../app/api/invite-agent/route');
  const originalCreate = Agent.prototype.createSession;
  const originalOrigin = process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
  const originalClinicOrigin = process.env.CLINIC_TOOL_BASE_URL;
  delete process.env.CLINIC_TOOL_BASE_URL;
  let captured: Agent | null = null;
  let sessionOptions: unknown;
  let starts = 0;
  Agent.prototype.createSession = (function (this: Agent, options: unknown) {
    captured = this;
    sessionOptions = options;
    return { start: async () => { starts += 1; return 'conversation-only-agent'; } };
  }) as unknown as typeof Agent.prototype.createSession;
  try {
    for (const origin of [undefined, 'https://legacy-tools.example.test']) {
      if (origin) process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = origin;
      else delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
      const response = await POST(new NextRequest('http://localhost/api/invite-agent', {
        method: 'POST',
        body: JSON.stringify({ requester_id: 'voice-user', channel_name: 'voice-only-channel' }),
      }));
      const result = await response.json();
      assert.equal(response.status, 200, 'A voice conversation must start without a business session: ' + JSON.stringify(result));
      assert.equal(result.agent_id, 'conversation-only-agent');
      const actual = captured as unknown as Agent;
      assert.equal(actual.advancedFeatures?.enable_rtm, true);
      assert.equal(actual.advancedFeatures?.enable_tools, false);
      assert.deepEqual(actual.llm?.tools ?? [], []);
      assert.deepEqual((sessionOptions as { remoteUids: string[] }).remoteUids, ['voice-user']);
      assert.equal(actual.instructions, getScenarioPrompt(config.id));
    }
    process.env.CLINIC_TOOL_BASE_URL = 'https://clinic.example.test';
    const response = await POST(new NextRequest('http://localhost/api/invite-agent', {
      method: 'POST',
      body: JSON.stringify({ requester_id: 'voice-user', channel_name: 'voice-tools-channel' }),
    }));
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.bookingEnabled, true);
    assert.equal(typeof result.clinicSession, 'string');
    const actual = captured as unknown as Agent;
    assert.equal(actual.advancedFeatures?.enable_tools, true);
    const tools = actual.llm?.tools ?? [];
    assert.deepEqual(tools.map((tool) => tool.function.name), [
      'select_clinic_opening', 'show_selected_clinic_opening',
      'search_earliest_clinic_openings', 'search_dated_clinic_openings', 'search_clinic_schedule',
      'book_clinic_appointment', 'check_clinic_booking',
      'show_current_clinic_appointment', 'lookup_clinic_appointment_by_time', 'lookup_clinic_appointment', 'reschedule_clinic_appointment', 'reset_clinic_intake',
      'show_clinic_front_desk', 'verify_demo_front_desk', 'cancel_clinic_appointment',
    ]);
    for (const tool of tools) {
      assert.equal(tool.server.url, 'https://clinic.example.test/api/clinic');
      assert.equal(tool.server.headers?.Authorization, 'Bearer ' + result.clinicSession);
    }
    assert.equal(starts, 3);
  } finally {
    Agent.prototype.createSession = originalCreate;
    if (originalOrigin === undefined) delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
    else process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = originalOrigin;
    if (originalClinicOrigin === undefined) delete process.env.CLINIC_TOOL_BASE_URL;
    else process.env.CLINIC_TOOL_BASE_URL = originalClinicOrigin;
  }
  console.log('Voice startup with and without configured clinic tools passed: ' + config.id);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
