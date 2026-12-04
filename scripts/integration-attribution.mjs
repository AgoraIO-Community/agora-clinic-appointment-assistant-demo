import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const demo = 'agora-clinic-appointment-assistant-demo';
const marker = '.agora-demo-operation-id';
const collector = 'https://agora-cli.agora.io/api/telemetry/v1/events';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Only ENOENT means absent. An unreadable or invalid binding still owns this project.
async function readSmall(file, limit) {
  let handle;
  try {
    if (!(await lstat(file)).isFile()) return null;
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) return null;
    const buffer = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await handle.read(buffer);
    return bytesRead === stat.size ? buffer.toString('utf8', 0, bytesRead) : null;
  } catch (error) {
    return error.code === 'ENOENT' ? undefined : null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function readObject(file) {
  const raw = await readSmall(file, 16384);
  if (raw === undefined) return undefined;
  try {
    const data = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

function cliDirectory() {
  const env = process.env;
  if (env.AGORA_HOME?.trim()) return env.AGORA_HOME;
  if (env.XDG_CONFIG_HOME?.trim()) return path.join(env.XDG_CONFIG_HOME, 'agora-cli');
  if (process.platform === 'darwin') return path.join(homedir(), '.agora-cli');
  return path.join(env.APPDATA || path.join(homedir(), '.config'), 'agora-cli');
}

function hostedOrCI() {
  return process.env.CI === 'true' || process.env.VERCEL === '1' ||
    Boolean(process.env.NEXT_PUBLIC_DEMO_ANALYTICS_ORIGIN);
}

async function captureUrl(bindingRegion) {
  const env = process.env;
  if (hostedOrCI() || env.DO_NOT_TRACK || env.AGORA_TELEMETRY_ENABLED === '0' || env.AGORA_SENTRY_ENABLED === '0') return false;
  const dir = cliDirectory();
  const config = await readObject(path.join(dir, 'config.json'));
  if (config === null || (config?.telemetryEnabled !== undefined && config.telemetryEnabled !== true)) return false;
  const context = await readObject(path.join(dir, 'context.json'));
  const region = context?.currentRegion ?? '';
  if (context === null || !['', 'global', 'cn'].includes(region)) return null;
  const cn = bindingRegion === 'cn' || region === 'cn' ||
    (env.AGORA_API_BASE_URL && new URL(env.AGORA_API_BASE_URL).hostname === 'cli-cn.agora.io');
  if (cn) {
    // Linking individual setups requires full capture in the selected region.
    return env.AGORA_TELEMETRY_CN_MODE === 'full' && env.AGORA_TELEMETRY_CN_URL ? endpoint(env.AGORA_TELEMETRY_CN_URL) : null;
  }
  return endpoint(env.AGORA_TELEMETRY_URL ?? collector);
}

async function projectBinding() {
  try {
    if (!(await lstat('.agora')).isDirectory()) return null;
  } catch (error) {
    return error.code === 'ENOENT' ? undefined : null;
  }
  return readObject('.agora/project.json');
}

function endpoint(value) {
  const url = new URL(value);
  const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash) return null;
  return url.protocol === 'https:' || (url.protocol === 'http:' && loopback) ? url : null;
}

function report(source, operationId, url) {
  console.error('Agora reports this demo setup attempt and links it to generated RTC channels. Opt out with DO_NOT_TRACK=1 or AGORA_TELEMETRY_ENABLED=0.');
  const event = {
    event: 'demo_integration_started', operation_id: operationId, timestamp: new Date().toISOString(),
    properties: { source, demo },
  };
  try {
    const sender = spawn(process.execPath, [
      path.join(import.meta.dirname, 'send-integration-event.mjs'), url.href, JSON.stringify({ events: [event] }),
    ], { detached: true, stdio: 'ignore', windowsHide: true });
    sender.once('error', () => {}); // A failed launch must not affect setup.
    sender.unref();
  } catch { /* The Node permission model can reject spawn synchronously. */ }
}

export async function saveOperation(target, operationId) {
  try {
    await writeFile(path.join(target, marker), operationId, { flag: 'wx', mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

export async function startScaffold() {
  try {
    const url = await captureUrl();
    if (!url) return;
    const id = randomUUID();
    report('npx', id, url);
    return id;
  } catch { /* Optional telemetry. */ }
}

export async function startSourceInstall() {
  try {
    if (hostedOrCI() || await projectBinding() !== undefined) return;
    // Generated projects omit the upstream npm creator, including when their
    // marker could not be written. An install there never starts a source attempt.
    if (!(await lstat('scripts/npm/create.mjs')).isFile()) return;
    if (await readSmall(marker, 36) !== undefined) return;
    const url = await captureUrl();
    // A zero-byte claim records an opted-out first install without generating an ID.
    const id = url ? randomUUID() : '';
    if (await saveOperation('.', id) && id) report('source_install', id, url);
  } catch { /* Installation must also work offline or in a read-only checkout. */ }
}

export async function channelCode() {
  try {
    if (hostedOrCI()) return '';
    const binding = await projectBinding();
    const id = binding === undefined ? await readSmall(marker, 36) : binding?.operationId;
    if (typeof id !== 'string' || id.length !== 36 || !uuid.test(id)) return '';
    if (binding?.region && !['global', 'cn'].includes(binding.region)) return '';
    if (!(await captureUrl(binding?.region))) return '';
    return createHash('sha256').update(id, 'ascii').digest().subarray(0, 8).toString('base64url');
  } catch {
    return '';
  }
}
