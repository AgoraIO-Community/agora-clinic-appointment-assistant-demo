import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter, once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const [tarball, demo] = process.argv.slice(2);
const dir = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'demo-attribution-')));
const marker = '.agora-demo-operation-id';
const route = '/api/telemetry/v1/events';
const events = [];
const captured = new EventEmitter();
let responseMode = 'ok';
const heldResponses = [];
async function waitForCount(count) {
  while (events.length < count) await once(captured, 'event', { signal: AbortSignal.timeout(5000) });
  assert.equal(events.length, count);
}
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  assert.equal(req.method, 'POST');
  assert.equal(req.url, route);
  assert.equal(req.headers['content-type'], 'application/json');
  assert.equal(req.headers.authorization, undefined);
  const body = JSON.parse(Buffer.concat(chunks));
  assert.deepEqual(Object.keys(body), ['events']);
  assert.equal(body.events.length, 1);
  const [event] = body.events;
  assert.deepEqual(Object.keys(event).sort(), ['event', 'operation_id', 'properties', 'timestamp']);
  assert.equal(event.event, 'demo_integration_started');
  assert.match(event.operation_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(new Date(event.timestamp).toISOString(), event.timestamp);
  assert.deepEqual(Object.keys(event.properties).sort(), ['demo', 'source']);
  assert.equal(event.properties.demo, demo);
  events.push(event);
  captured.emit('event', event);
  if (responseMode === 'hang') heldResponses.push(res);
  else res.writeHead(responseMode === 'ok' ? 204 : 503).end();
});
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = { ...process.env, CI: '', VERCEL: '', NEXT_PUBLIC_DEMO_ANALYTICS_ORIGIN: '',
    AGORA_API_BASE_URL: '', AGORA_HOME: path.join(dir, 'prefs'), DO_NOT_TRACK: '', AGORA_TELEMETRY_ENABLED: '1',
    AGORA_SENTRY_ENABLED: '1', AGORA_TELEMETRY_URL: 'http://127.0.0.1:' + server.address().port + route };
  const node = (args, cwd = dir, overrides = {}) =>
    run(process.execPath, args, { cwd, env: { ...env, ...overrides }, timeout: 5000 });
  await run('tar', ['-xzf', tarball, '-C', dir]);
  const creator = path.join(dir, 'package/bin/create.mjs');
  const template = path.join(dir, 'package/template');
  const hook = path.join(template, 'scripts/record-install-time.mjs');
  const install = (cwd, overrides, early = false) =>
    node([hook, ...(early ? ['--before-dependencies'] : [])], cwd, overrides);
  const freshSource = async name => {
    const cwd = path.join(dir, name);
    await fs.mkdir(path.join(cwd, 'scripts/npm'), { recursive: true });
    await fs.writeFile(path.join(cwd, 'scripts/npm/create.mjs'), '');
    return cwd;
  };
  await node([creator, '--help']);
  await node([creator, '--version']);
  await assert.rejects(node([creator, '--invalid']));
  assert.equal(events.length, 0);
  const generated = path.join(dir, 'created');
  const { stderr } = await node([creator, generated]);
  assert.match(stderr, /DO_NOT_TRACK/);
  await waitForCount(1);
  assert.equal(events[0].properties.source, 'npx');
  assert.equal(await fs.readFile(path.join(generated, marker), 'utf8'), events[0].operation_id);
  await assert.rejects(fs.stat(path.join(generated, '.agora')), { code: 'ENOENT' });
  await node(['scripts/record-install-time.mjs'], generated);
  await fs.unlink(path.join(generated, marker));
  await fs.unlink(path.join(generated, '.agora-demo-install-time'));
  await install(generated);
  assert.equal(events.length, 1);
  await assert.rejects(node([creator, generated]), /new or empty/);
  await waitForCount(2); // An observed failed creation is a separate attempt.
  assert.notEqual(events[1].operation_id, events[0].operation_id);

  const restricted = path.join(dir, 'no-child-permission');
  await node(['--permission', '--allow-fs-read=*', '--allow-fs-write=*', creator, restricted]);
  assert.equal((await fs.stat(path.join(restricted, 'package.json'))).isFile(), true);
  assert.equal(events.length, 2);

  const source = await freshSource('source');
  const before = events.length;
  await Promise.all(Array.from({ length: 6 }, () => install(source, {}, true)));
  await waitForCount(before + 1);
  assert.equal(events.at(-1).properties.source, 'source_install');
  assert.equal(await fs.readFile(path.join(source, marker), 'utf8'), events.at(-1).operation_id);
  await assert.rejects(fs.stat(path.join(source, '.agora-demo-install-time')), { code: 'ENOENT' });
  await install(source);
  const installed = await fs.readFile(path.join(source, '.agora-demo-install-time'), 'utf8');
  assert.match(installed, /^\d{10}\n$/);
  await install(source);
  assert.equal(await fs.readFile(path.join(source, '.agora-demo-install-time'), 'utf8'), installed);
  assert.equal(events.length, before + 1);
  const after = events.length;

  for (const [key, value] of Object.entries({ DO_NOT_TRACK: '1', AGORA_TELEMETRY_ENABLED: '0', AGORA_SENTRY_ENABLED: '0' })) {
    const cwd = await freshSource(key);
    await install(cwd, { [key]: value }, true);
    await install(cwd);
    assert.equal(await fs.readFile(path.join(cwd, marker), 'utf8'), '');
    const generatedOff = path.join(dir, 'created-' + key);
    await node([creator, generatedOff], dir, { [key]: value });
    await install(generatedOff);
    await assert.rejects(fs.stat(path.join(generatedOff, marker)), { code: 'ENOENT' });
  }
  for (const [key, value] of Object.entries({ CI: 'true', VERCEL: '1', NEXT_PUBLIC_DEMO_ANALYTICS_ORIGIN: 'https://demo.test' })) {
    const cwd = await freshSource(key);
    await install(cwd, { [key]: value }, true);
    await install(cwd, { [key]: value });
    await assert.rejects(fs.stat(path.join(cwd, marker)), { code: 'ENOENT' });
  }
  await fs.mkdir(env.AGORA_HOME);
  await fs.writeFile(path.join(env.AGORA_HOME, 'config.json'), '{"telemetryEnabled":false}');
  const savedOff = await freshSource('saved-off');
  await install(savedOff, {}, true);
  await fs.unlink(path.join(env.AGORA_HOME, 'config.json'));
  await install(savedOff);
  assert.equal(await fs.readFile(path.join(savedOff, marker), 'utf8'), '');
  await fs.writeFile(path.join(env.AGORA_HOME, 'context.json'), '{"currentRegion":"cn"}');
  await install(await freshSource('cn-off'), { AGORA_TELEMETRY_CN_MODE: 'off' });
  await install(await freshSource('cn-aggregate'), { AGORA_TELEMETRY_CN_MODE: 'aggregate', AGORA_TELEMETRY_CN_URL: env.AGORA_TELEMETRY_URL });
  await fs.unlink(path.join(env.AGORA_HOME, 'context.json'));
  const legacy = await freshSource('legacy');
  await fs.writeFile(path.join(legacy, '.agora-demo-install-time'), '1700000000\n');
  await install(legacy, {}, true);
  await install(legacy);
  await assert.rejects(fs.stat(path.join(legacy, marker)), { code: 'ENOENT' });

  for (const [i, raw] of ['{}', '{', '{"operationId":"invalid"}', '{"operationId":"550e8400-e29b-41d4-a716-446655440000"}', 'x'.repeat(20000)].entries()) {
    const cwd = await freshSource('bound-' + i);
    await fs.mkdir(path.join(cwd, '.agora'));
    const file = path.join(cwd, '.agora/project.json');
    await fs.writeFile(file, raw);
    await install(cwd, {}, true);
    await install(cwd);
    assert.equal(await fs.readFile(file, 'utf8'), raw);
    await assert.rejects(fs.stat(path.join(cwd, marker)), { code: 'ENOENT' });
  }
  const unreadable = await freshSource('unreadable');
  await fs.mkdir(path.join(unreadable, '.agora'));
  const file = path.join(unreadable, '.agora/project.json');
  await fs.writeFile(file, '{}', { mode: 0 });
  await install(unreadable);
  assert.equal(events.length, after);
  const readOnly = await freshSource('readonly');
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    await fs.chmod(readOnly, 0o555);
    try {
      await install(readOnly, {}, true);
      await install(readOnly);
      await assert.rejects(fs.stat(path.join(readOnly, marker)), { code: 'ENOENT' });
    } finally { await fs.chmod(readOnly, 0o755); }
  }
  assert.equal(events.length, after);
  const inCN = await freshSource('cn-full');
  await install(inCN, { AGORA_API_BASE_URL: 'https://cli-cn.agora.io', AGORA_TELEMETRY_CN_MODE: 'full',
    AGORA_TELEMETRY_CN_URL: env.AGORA_TELEMETRY_URL, AGORA_TELEMETRY_URL: 'http://127.0.0.1:1' });
  await waitForCount(after + 1);
  assert.equal(await fs.readFile(path.join(inCN, marker), 'utf8'), events.at(-1).operation_id);
  for (const mode of ['503', 'hang']) {
    responseMode = mode;
    const cwd = await freshSource('transport-' + mode);
    const initialCount = events.length;
    const start = Date.now();
    await install(cwd);
    const elapsed = Date.now() - start;
    await waitForCount(initialCount + 1);
    assert.ok(elapsed < 3500, mode + ' took ' + elapsed + ' ms');
    assert.equal(await fs.readFile(path.join(cwd, marker), 'utf8'), events.at(-1).operation_id);
    const count = events.length;
    await install(cwd);
    assert.equal(events.length, count);
    const target = path.join(dir, 'scaffold-' + mode);
    const createStarted = Date.now();
    await node([creator, target]);
    const createElapsed = Date.now() - createStarted;
    await waitForCount(count + 1);
    if (mode === 'hang') {
      assert.equal(heldResponses.length, 2);
      for (const res of heldResponses) {
        assert.ok(!res.destroyed, 'setup exited while the sender still held an open request');
        res.writeHead(204).end();
      }
    }
    assert.ok(createElapsed < 3500, mode + ' scaffold took ' + createElapsed + ' ms');
    assert.equal(await fs.readFile(path.join(target, marker), 'utf8'), events.at(-1).operation_id);
    console.log(mode + ' returned normal results: install ' + elapsed + ' ms, scaffold ' + createElapsed + ' ms');
  }
  console.log('Loopback collector passed scaffold, observed failure, concurrent/repeat source installs, opt-outs, CI, hosted and invalid binding checks.');
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
}
