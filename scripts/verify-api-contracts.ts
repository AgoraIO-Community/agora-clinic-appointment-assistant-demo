import { strict as assertStrict } from 'node:assert';
import { operationShortCode } from '../lib/cli-channel-code.mjs';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { AgoraClient, Agent } from 'agora-agents';
import { RtcTokenBuilder } from 'agora-token';
import { NextRequest } from 'next/server';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function getJson(response: Response) {
  return response.json() as Promise<Record<string, unknown>>;
}

process.env.CAL_API_KEY = 'synthetic-calendar-key';
process.env.CAL_EVENT_TYPE_ID = '42';
process.env.NEXT_PUBLIC_AGORA_APP_ID = '0123456789abcdef0123456789abcdef';
process.env.NEXT_AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';

async function verifyDefaultChannels(getToken: (request: NextRequest) => Promise<Response>) {
  const cwd = process.cwd();
  const env = process.env;
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'demo-channel-'));
  process.env = { ...env, AGORA_HOME: dir, CI: '', VERCEL: '', NEXT_PUBLIC_DEMO_ANALYTICS_ORIGIN: '',
    AGORA_API_BASE_URL: '', AGORA_TELEMETRY_CN_MODE: '', AGORA_TELEMETRY_CN_URL: '',
    AGORA_TELEMETRY_URL: 'http://127.0.0.1:1/api/telemetry/v1/events', DO_NOT_TRACK: '', AGORA_TELEMETRY_ENABLED: '1', AGORA_SENTRY_ENABLED: '1' };
  process.chdir(dir);
  const channel = async () => {
    const response = await getToken(new NextRequest('http://localhost/api/generate-agora-token?uid=42'));
    assertStrict.equal(response.status, 200);
    const body = await response.json();
    assertStrict.equal(body.token, 'mock-rtc-rtm-token');
    assertStrict.ok(Buffer.byteLength(body.channel) <= 64);
    return String(body.channel);
  };
  const prefix = 'top10-clinic-appointment-1700000000-';
  const legacy = new RegExp('^' + prefix + '[a-z0-9]{6}$');
  const correlated = new RegExp('^' + prefix + 'o6nh7ZcyyrI-[a-z0-9]{6}$');
  const id = '550e8400-e29b-41d4-a716-446655440000';
  const marker = '.agora-demo-operation-id';
  const binding = '.agora/project.json';
  try {
    await fs.writeFile('.agora-demo-install-time', '1700000000\n');
    assertStrict.match(await channel(), legacy);
    await fs.writeFile(marker, id);
    assertStrict.match(await channel(), legacy);
    await fs.mkdir('.agora');
    await fs.writeFile(binding, JSON.stringify({ operationId: id }));
    const first = await channel();
    assertStrict.match(first, correlated);
    assertStrict.notEqual(await channel(), first);
    await fs.writeFile(marker, 'invalid');
    assertStrict.match(await channel(), correlated);
    for (const [key, value] of Object.entries({ DO_NOT_TRACK: '1', AGORA_TELEMETRY_ENABLED: '0',
      AGORA_SENTRY_ENABLED: '0', CI: 'true', VERCEL: '1', NEXT_PUBLIC_DEMO_ANALYTICS_ORIGIN: 'https://demo.test' })) {
      const previous = process.env[key];
      process.env[key] = value;
      assertStrict.match(await channel(), legacy);
      process.env[key] = previous;
    }
    await fs.writeFile('config.json', '{"telemetryEnabled":false}');
    assertStrict.match(await channel(), legacy);
    await fs.unlink('config.json');
    assertStrict.match(await channel(), correlated);
    await fs.writeFile(marker, id);
    for (const raw of ['{}', '{', 'null', JSON.stringify({ operationId: id.toUpperCase() }),
      JSON.stringify({ operationId: id.replace('-4', '-3') }), JSON.stringify({ operationId: id + '\n' }),
      JSON.stringify({ operationId: id, pad: 'x'.repeat(17000) })]) {
      await fs.writeFile(binding, raw);
      assertStrict.match(await channel(), legacy);
    }
    await fs.writeFile(binding, JSON.stringify({ operationId: id, region: 'cn' }));
    assertStrict.match(await channel(), correlated);
    await fs.unlink(binding);
    await fs.mkdir(binding);
    assertStrict.match(await channel(), legacy);
    await fs.rmdir(binding);
    await fs.writeFile(marker, 'x'.repeat(17000));
    assertStrict.match(await channel(), legacy);
    await fs.writeFile(marker, id);
    await fs.writeFile(binding, JSON.stringify({ operationId: id }));
    for (const invalidTime of ['invalid', '9999999999']) {
      await fs.writeFile('.agora-demo-install-time', invalidTime);
      assertStrict.match(await channel(), /-unknown-o6nh7ZcyyrI-/);
    }
    await fs.rm('.agora-demo-install-time');
    assertStrict.match(await channel(), /^top10-clinic-appointment-unknown-o6nh7ZcyyrI-[a-z0-9]{6}$/);
    console.log('RTC channel bytes: ' + Buffer.byteLength(first) + '/64; vector 550e8400-e29b-41d4-a716-446655440000 -> o6nh7ZcyyrI.');
  } finally {
    process.chdir(cwd);
    process.env = env;
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function verifyGenerateAgoraTokenRoute() {
  const { GET: generateAgoraToken } =
    await import('../app/api/generate-agora-token/route');
  const originalBuildTokenWithRtm = RtcTokenBuilder.buildTokenWithRtm;
  let tokenBuilderArgs: unknown[] | null = null;

  RtcTokenBuilder.buildTokenWithRtm = ((...args: unknown[]) => {
    tokenBuilderArgs = args;
    return 'mock-rtc-rtm-token';
  }) as typeof RtcTokenBuilder.buildTokenWithRtm;

  try {
    await verifyDefaultChannels(generateAgoraToken);
    const request = new NextRequest(
      'http://localhost:3000/api/generate-agora-token?uid=4321&channel=test-channel',
    );
    const response = await generateAgoraToken(request);
    const body = await getJson(response);

    assert(
      response.status === 200,
      'GET /api/generate-agora-token should return 200',
    );
    assert(
      body.token === 'mock-rtc-rtm-token',
      'GET /api/generate-agora-token should return the built token',
    );
    assert(
      body.uid === '4321',
      'GET /api/generate-agora-token should preserve the requested uid',
    );
    assert(
      body.channel === 'test-channel',
      'GET /api/generate-agora-token should preserve the requested channel',
    );

    assert(
      Array.isArray(tokenBuilderArgs),
      'GET /api/generate-agora-token should call buildTokenWithRtm',
    );
    assert(
      tokenBuilderArgs?.[2] === 'test-channel',
      'buildTokenWithRtm should use the requested channel',
    );
    assert(
      tokenBuilderArgs?.[3] === '4321',
      'buildTokenWithRtm should receive the requested uid as account string',
    );
  } finally {
    RtcTokenBuilder.buildTokenWithRtm = originalBuildTokenWithRtm;
  }
}

async function verifyGenerateAgoraTokenReplacesZeroUid() {
  const { GET: generateAgoraToken } =
    await import('../app/api/generate-agora-token/route');
  const originalBuildTokenWithRtm = RtcTokenBuilder.buildTokenWithRtm;
  let tokenBuilderArgs: unknown[] | null = null;

  RtcTokenBuilder.buildTokenWithRtm = ((...args: unknown[]) => {
    tokenBuilderArgs = args;
    return 'mock-rtc-rtm-token';
  }) as typeof RtcTokenBuilder.buildTokenWithRtm;

  try {
    const request = new NextRequest(
      'http://localhost:3000/api/generate-agora-token?uid=0&channel=test-channel',
    );
    const response = await generateAgoraToken(request);
    const body = await getJson(response);

    assert(
      response.status === 200,
      'GET /api/generate-agora-token?uid=0 should return 200',
    );
    assert(
      typeof body.uid === 'string' && body.uid !== '0',
      'GET /api/generate-agora-token?uid=0 should generate an RTM-safe uid',
    );
    assert(
      Array.isArray(tokenBuilderArgs) && tokenBuilderArgs[3] === body.uid,
      'buildTokenWithRtm should mint the token for the generated uid',
    );
  } finally {
    RtcTokenBuilder.buildTokenWithRtm = originalBuildTokenWithRtm;
  }
}

async function verifyInviteAgentValidation() {
  const { POST: inviteAgent } = await import('../app/api/invite-agent/route');
  const request = new NextRequest('http://localhost:3000/api/invite-agent', {
    body: JSON.stringify({ channel_name: 'missing-requester' }),
    method: 'POST',
  });
  const response = await inviteAgent(request);
  const body = await getJson(response);

  assert(
    response.status === 400,
    'POST /api/invite-agent should reject missing fields',
  );
  assert(
    body.error === 'channel_name and requester_id are required',
    'POST /api/invite-agent should explain validation failure',
  );
}

async function verifyInviteAgentSuccess() {
  const { POST: inviteAgent } = await import('../app/api/invite-agent/route');
  const originalCreateSession = Agent.prototype.createSession;
  let capturedSessionConfig: {
    channel?: string;
    agentUid?: string;
    remoteUids?: string[];
  } | null = null;

  Agent.prototype.createSession = ((sessionConfig: unknown) => {
    capturedSessionConfig = sessionConfig as {
      channel?: string;
      agentUid?: string;
      remoteUids?: string[];
    };
    return {
      start: async () => 'mock-agent-id',
    };
  }) as unknown as typeof Agent.prototype.createSession;

  try {
    const request = new NextRequest('http://localhost:3000/api/invite-agent', {
      body: JSON.stringify({
        clinicContact: { patientName: 'Sample Caller', email: 'caller@example.test' },
        requester_id: 'user-4321',
        channel_name: 'test-channel',
      }),
      method: 'POST',
    });
    const response = await inviteAgent(request);
    const body = await getJson(response);

    assert(
      response.status === 200,
      'POST /api/invite-agent should return 200 on success',
    );
    assert(
      body.agent_id === 'mock-agent-id',
      'POST /api/invite-agent should return the started agent id',
    );
    assert(
      body.state === 'RUNNING',
      'POST /api/invite-agent should return RUNNING state',
    );
    assert(
      capturedSessionConfig !== null,
      'POST /api/invite-agent should call createSession',
    );
    const sessionConfig = capturedSessionConfig as {
      channel?: string;
      agentUid?: string;
      remoteUids?: string[];
    };

    assert(
      sessionConfig.channel === 'test-channel',
      'POST /api/invite-agent should pass the requested channel to createSession',
    );
    assert(
      typeof body.agent_uid === 'string' && body.agent_uid === sessionConfig.agentUid,
      'The browser must receive the agent UID used for the session',
    );
    assert(
      JSON.stringify(sessionConfig.remoteUids) ===
        JSON.stringify(['user-4321']),
      'POST /api/invite-agent should scope the session to the requesting user',
    );
  } finally {
    Agent.prototype.createSession = originalCreateSession;
  }
}

async function verifyStopConversationValidation() {
  const { POST: stopConversation } =
    await import('../app/api/stop-conversation/route');
  const request = new NextRequest(
    'http://localhost:3000/api/stop-conversation',
    {
      body: JSON.stringify({}),
      method: 'POST',
    },
  );
  const response = await stopConversation(request);
  const body = await getJson(response);

  assert(
    response.status === 400,
    'POST /api/stop-conversation should reject missing agent_id',
  );
  assert(
    body.error === 'agent_id is required',
    'POST /api/stop-conversation should explain validation failure',
  );
}

async function verifyStopConversationSuccess() {
  const { POST: stopConversation } =
    await import('../app/api/stop-conversation/route');
  // v3: the route stops the session through client.sessions.stop({ agentSessionId }).
  const sessionsPrototype = Object.getPrototypeOf(
    new AgoraClient({ appId: 'x', appCertificate: 'y' }).sessions,
  ) as { stop: (request: { agentSessionId: string }) => Promise<unknown> };
  const originalStop = sessionsPrototype.stop;
  let stoppedAgentId: string | null = null;

  sessionsPrototype.stop = async function ({ agentSessionId }: { agentSessionId: string }) {
    stoppedAgentId = agentSessionId;
    return { agent_session_id: agentSessionId, status: 'stopping' };
  };

  try {
    const request = new NextRequest(
      'http://localhost:3000/api/stop-conversation',
      {
        body: JSON.stringify({ agent_id: 'mock-agent-id' }),
        method: 'POST',
      },
    );
    const response = await stopConversation(request);
    const body = await getJson(response);

    assert(
      response.status === 200,
      'POST /api/stop-conversation should return 200 on success',
    );
    assert(
      body.success === true,
      'POST /api/stop-conversation should return success',
    );
    assert(
      stoppedAgentId === 'mock-agent-id',
      'POST /api/stop-conversation should stop the requested v3 session id',
    );
  } finally {
    sessionsPrototype.stop = originalStop;
  }
}

async function verifyRealTokenLifetimes() {
  const require = createRequire(import.meta.url);
  const { AccessToken2 } = require('agora-token/src/AccessToken2') as {
    AccessToken2: new () => {
      from_string(value: string): boolean;
      verifySignature(certificate: string): boolean;
      issueTs: number;
      expire: number;
      services: Array<{ __uid?: Buffer; __user_id?: Buffer }>;
    };
  };
  const lifetimes: Record<string, number> = {};
  const inspect = (label: string, value: unknown) => {
    assert(typeof value === 'string' && value.length > 0, label + ': missing token');
    const parsed = new AccessToken2();
    assert(parsed.from_string(value), label + ': invalid token encoding');
    assert(parsed.verifySignature(process.env.NEXT_AGORA_APP_CERTIFICATE!), label + ': invalid signature');
    assert(Math.abs(parsed.issueTs - Math.floor(Date.now() / 1000)) <= 5, label + ': stale issue time');
    lifetimes[label] = parsed.expire;
    return parsed;
  };
  const { GET } = await import('../app/api/generate-agora-token/route');
  const clientResponse = await GET(new NextRequest('http://localhost/api/generate-agora-token?uid=4321&channel=expiry-regression'));
  inspect('browser', (await getJson(clientResponse)).token);
  const agentUids = new Map<string, string>();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).pathname;
    const authorization = new Headers(init?.headers).get('Authorization');
    assert(typeof authorization === 'string' && authorization.startsWith('agora token='), 'SDK request must use server-only Agora token auth');
    inspect(path.endsWith('/sessions/ephemeral') ? 'start-rest' : 'stop-rest', authorization.slice('agora token='.length).replace(/^"|"$/g, ''));
    if (path.endsWith('/sessions/ephemeral')) {
      const body = JSON.parse(String(init?.body)) as { transport: { channel: string; uid: string; token: string }; agent: { pipeline: { llm: { max_history: number } } } };
      const { channel, uid, token } = body.transport;
      const parsed = inspect('agent-rtc-rtm', token);
      assertStrict.match(uid, /^[1-9][0-9]*$/);
      assert(Number(uid) >= 10_000_000 && Number(uid) < 2 ** 31, 'Agent UID must be outside the browser range');
      assertStrict.equal(parsed.services.find(s => s.__uid)?.__uid?.toString(), uid);
      assertStrict.equal(parsed.services.find(s => s.__user_id)?.__user_id?.toString(), uid);
      agentUids.set(channel, uid);
      assert(body.agent.pipeline.llm.max_history === 50, 'SDK session payload must keep a conversation history limit of 50');
      return Response.json({ agent_session_id: 'expiry-regression-agent', status: 'running', create_ts: 1 }, { status: 201 });
    }
    assert(path.endsWith(':stop'), 'Unexpected SDK network request in offline expiry regression: ' + path);
    return Response.json({ agent_session_id: path.split('/').pop()!.replace(/:stop$/, ''), status: 'stopping', create_ts: 1, stop_ts: null, failure: null });
  };
  try {
    const { POST: invite } = await import('../app/api/invite-agent/route');
    const start = async (channel: string) => {
      const response = await invite(new NextRequest('http://localhost/api/invite-agent', {
        method: 'POST',
        body: JSON.stringify({ clinicContact: { patientName: 'Sample Caller', email: 'caller@example.test' }, requester_id: '4321', channel_name: channel }),
      }));
      assertStrict.equal(response.status, 200);
      const { agent_uid } = await getJson(response);
      assertStrict.equal(agent_uid, agentUids.get(channel), 'The browser must receive the signed UID');
      return agent_uid;
    };
    const [first, second] = await Promise.all([start('expiry-regression'), start('other-channel')]);
    assertStrict.notEqual(first, second, 'Concurrent sessions under the same App ID need distinct RTM identities');
    const { POST: stop } = await import('../app/api/stop-conversation/route');
    const stopped = await stop(new Request('http://localhost/api/stop-conversation', {
      method: 'POST', body: JSON.stringify({ agent_id: 'expiry-regression-agent' }),
    }));
    assert(stopped.status === 200, 'Real SDK v3 stop serialization should succeed with an intercepted transport');
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log('Decoded real token lifetimes (seconds):', lifetimes);
  for (const label of ['browser', 'start-rest', 'agent-rtc-rtm', 'stop-rest']) {
    assert(lifetimes[label] === 600, label + ': token lifetime must be ten minutes, got ' + lifetimes[label]);
  }
}

async function main() {
  const id = '550e8400-e29b-41d4-a716-446655440000';
  assertStrict.equal(operationShortCode(id), 'o6nh7ZcyyrI');
  for (const invalid of [undefined, null, 42, '', id.toUpperCase(), id + '\n', id.replace('-4', '-3')]) {
    assertStrict.equal(operationShortCode(invalid), '');
  }
  await verifyRealTokenLifetimes();
  await verifyGenerateAgoraTokenRoute();
  await verifyGenerateAgoraTokenReplacesZeroUid();
  await verifyInviteAgentValidation();
  await verifyInviteAgentSuccess();
  await verifyStopConversationValidation();
  await verifyStopConversationSuccess();

  console.log('API contract checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
