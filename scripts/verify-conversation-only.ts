import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Agent } from 'agora-agents';
import { NextRequest } from 'next/server';
import { getAgentToolServerUrl, getScenarioTools } from '../lib/agent-tools';
import { getClinicContactErrors } from '../lib/clinic-intake';
import { GET as getClinicConfig } from '../app/api/clinic/config/route';
import { getScenarioConfig, getScenarioPrompt } from '../lib/agent-config';
import { getScenarioPresentation } from '../lib/presentation';

async function main() {
  const config = getScenarioConfig();
  assert.equal(getScenarioPresentation().id, config.id);
  assert.deepEqual(getScenarioTools(), []);
  assert.match(getScenarioPrompt(), /Voice booking tools are unavailable/);
  const landing = fs.readFileSync('components/LandingPage.tsx', 'utf8');
  assert.doesNotMatch(landing, /api\/scenarios|shopping_session_id|event_session_id|followUpApi|useShopping|useFollowUps/);

  process.env.CAL_API_KEY = 'synthetic-calendar-key';
  process.env.CAL_EVENT_TYPE_ID = '42';
  const clinicContact = { patientName: 'Sample Caller', email: 'caller@example.test' };
  process.env.NEXT_PUBLIC_AGORA_APP_ID = '0123456789abcdef0123456789abcdef';
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';
  const { POST } = await import('../app/api/invite-agent/route');
  const originalCreate = Agent.prototype.createSession;
  const originalOrigin = process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
  const originalClinicOrigin = process.env.CLINIC_TOOL_BASE_URL;
  const originalToolServerUrl = process.env.AGENT_TOOL_SERVER_URL;
  delete process.env.CLINIC_TOOL_BASE_URL;
  delete process.env.AGENT_TOOL_SERVER_URL;
  let captured: Agent | null = null;
  let sessionOptions: unknown;
  let starts = 0;
  Agent.prototype.createSession = (function (this: Agent, options: unknown) {
    captured = this;
    sessionOptions = options;
    return { start: async () => { starts += 1; return 'conversation-only-agent'; } };
  }) as unknown as typeof Agent.prototype.createSession;
  try {
    for (const [patientName, expected] of [
      ['123', /at least one letter/],
      ['---', /at least one letter/],
      ['🤖', /at least one letter/],
      ['Open https://example.test', /without a link/],
    ] as const) {
      const contact = { ...clinicContact, patientName };
      const invalidContact = await POST(new NextRequest('http://localhost/api/invite-agent', {
        method: 'POST', body: JSON.stringify({ requester_id: 'voice-user', channel_name: 'test', clinicContact: contact }),
      }));
      assert.equal(invalidContact.status, 400);
      const { error } = await invalidContact.json();
      assert.match(error, expected);
      assert.equal(error, getClinicContactErrors(contact)?.patientName);
    }
    assert.equal(starts, 0);
    for (const patientName of ['A123', '\u738B\u660E']) {
      assert.equal(getClinicContactErrors({ ...clinicContact, patientName }), undefined);
    }
    assert.equal(getAgentToolServerUrl(), undefined);
    assert.equal((await (await getClinicConfig()).json()).bookingEnabled, false);
    process.env.CLINIC_TOOL_BASE_URL = 'https://legacy-clinic.example.test/';
    assert.equal(getAgentToolServerUrl(), undefined, 'Old configuration names must not enable tools');
    process.env.AGENT_TOOL_SERVER_URL = '  ';
    assert.equal(getAgentToolServerUrl(), undefined, 'Old configuration names must not enable tools');
    assert.equal((await (await getClinicConfig()).json()).bookingEnabled, false);
    for (const invalid of ['not-a-url', 'http://tools.example.test', 'https://tools.example.test/api/clinic',
      'https://tools.example.test?key=value', 'https://tools.example.test/#fragment', 'https://user:password@tools.example.test']) {
      process.env.AGENT_TOOL_SERVER_URL = invalid;
      assert.throws(() => getAgentToolServerUrl(), /AGENT_TOOL_SERVER_URL.*HTTPS origin/);
      assert.throws(() => getScenarioTools(invalid, 'synthetic-session'), /AGENT_TOOL_SERVER_URL.*HTTPS origin/);
      assert.equal((await getClinicConfig()).status, 503, 'Invalid tool-server origin must fail even when an obsolete variable is set.');
    }
    delete process.env.AGENT_TOOL_SERVER_URL;
    for (const origin of [undefined, 'https://legacy-tools.example.test']) {
      if (origin) process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = origin;
      else delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
      const response = await POST(new NextRequest('http://localhost/api/invite-agent', {
        method: 'POST',
        body: JSON.stringify({ clinicContact, requester_id: 'voice-user', channel_name: 'voice-only-channel' }),
      }));
      const result = await response.json();
      assert.equal(response.status, 200, 'A voice conversation must start without a business session: ' + JSON.stringify(result));
      assert.equal(result.agent_id, 'conversation-only-agent');
      assert.equal(result.clinicSession, undefined, 'Voice-only startup must not issue a clinic capability');
      const actual = captured as unknown as Agent;
      assert.equal(actual.turnDetection?.startOfSpeech?.type, 'vad', 'v3 turn detection uses the flat startOfSpeech shape');
      assert.deepEqual(actual.llm?.tools ?? [], []);
      assert.deepEqual((sessionOptions as { remoteUids: string[] }).remoteUids, ['voice-user']);
      assert.equal(actual.instructions, getScenarioPrompt(config.id, false, clinicContact.patientName));
    }
    process.env.AGENT_TOOL_SERVER_URL = 'https://clinic.example.test';
    const noContactResponse = await POST(new NextRequest('http://localhost/api/invite-agent', {
      method: 'POST', body: JSON.stringify({ requester_id: 'voice-user', channel_name: 'voice-tools-without-contact' }),
    }));
    assert.equal(noContactResponse.status, 200);
    const noContact = await noContactResponse.json();
    assert.equal(noContact.bookingEnabled, true);
    assert.equal(typeof noContact.clinicSession, 'string');
    assert.equal((await (await getClinicConfig()).json()).contactRequired, false);
    const { POST: clinic } = await import('../app/api/clinic/route');
    const savedContact = await clinic(new NextRequest('http://localhost/api/clinic', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + noContact.clinicSession },
      body: JSON.stringify({ action: 'set_contact', patientName: 'Saved Caller', email: 'saved@example.test' }),
    }));
    assert.equal(savedContact.status, 200);
    assert.equal((await savedContact.json()).status, 'contact_updated');
    const response = await POST(new NextRequest('http://localhost/api/invite-agent', {
      method: 'POST',
      body: JSON.stringify({ clinicContact, requester_id: 'voice-user', channel_name: 'voice-tools-channel' }),
    }));
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.bookingEnabled, true);
    assert.equal(typeof result.clinicSession, 'string');
    const actual = captured as unknown as Agent;
    assert.ok(actual.llm?.tools?.length, 'A configured tool server must add voice tools');
    for (const tool of actual.llm?.tools ?? []) assert.match(tool.function.name, /^(?![mM][cC][pP])[A-Za-z][A-Za-z0-9]{0,63}$/, 'v3 tool names must be alphanumeric');
    const tools = actual.llm?.tools ?? [];
    assert.deepEqual(tools.map((tool) => tool.function.name), [
      'selectClinicOpening', 'showSelectedClinicOpening',
      'searchEarliestClinicOpenings', 'searchDatedClinicOpenings', 'searchClinicSchedule',
      'bookClinicAppointment', 'editClinicVisit', 'showClinicReview', 'discardClinicChanges',
      'respondToClinicAppointmentReview', 'checkClinicBooking',
      'showCurrentClinicAppointment', 'prepareClinicReschedule', 'resetClinicIntake',
      'showClinicFrontDesk', 'cancelClinicAppointment', 'requestAppointmentVerification', 'findMyClinicAppointments', 'selectMyClinicAppointment',
    ]);
    for (const tool of tools) {
      assert.equal(tool.server.url, 'https://clinic.example.test/api/clinic');
      assert.equal(tool.server.headers?.Authorization, 'Bearer ' + result.clinicSession);
    }
    process.env.AGENT_TOOL_SERVER_URL = '  https://tools.example.test/  ';
    assert.equal(getAgentToolServerUrl(), 'https://tools.example.test');
    const canonicalResponse = await POST(new NextRequest('http://localhost/api/invite-agent', {
      method: 'POST', body: JSON.stringify({ clinicContact, requester_id: 'voice-user', channel_name: 'canonical-tools-channel' }),
    }));
    assert.equal(canonicalResponse.status, 200);
    assert.equal((await canonicalResponse.json()).bookingEnabled, true);
    const canonicalAgent = captured as unknown as Agent;
    assert.ok(canonicalAgent.llm?.tools?.length);
    for (const tool of canonicalAgent.llm!.tools!) assert.equal(tool.server.url, 'https://tools.example.test/api/clinic');
    assert.equal((await (await getClinicConfig()).json()).bookingEnabled, true);
    assert.equal(starts, 5);
  } finally {
    Agent.prototype.createSession = originalCreate;
    if (originalOrigin === undefined) delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
    else process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = originalOrigin;
    if (originalClinicOrigin === undefined) delete process.env.CLINIC_TOOL_BASE_URL;
    else process.env.CLINIC_TOOL_BASE_URL = originalClinicOrigin;
    if (originalToolServerUrl === undefined) delete process.env.AGENT_TOOL_SERVER_URL;
    else process.env.AGENT_TOOL_SERVER_URL = originalToolServerUrl;
  }
  console.log('Voice startup with and without configured clinic tools passed: ' + config.id);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
