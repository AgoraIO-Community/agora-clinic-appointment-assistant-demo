import { createHash } from 'node:crypto';

import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function operationShortCode(operationId) {
  if (typeof operationId !== 'string' || operationId.length !== 36 || !uuidV4.test(operationId)) return '';
  return createHash('sha256').update(operationId, 'ascii').digest().subarray(0, 8).toString('base64url');
}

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

async function projectBinding() {
  try {
    if (!(await lstat('.agora')).isDirectory()) return null;
  } catch (error) {
    return error.code === 'ENOENT' ? undefined : null;
  }
  return readObject('.agora/project.json');
}

export async function channelCode() {
  const env = process.env;
  if (hostedOrCI() || env.DO_NOT_TRACK === '1' || env.AGORA_TELEMETRY_ENABLED === '0' || env.AGORA_SENTRY_ENABLED === '0') return '';

  const binding = await projectBinding();
  const code = operationShortCode(binding?.operationId);
  if (!code) return '';

  const config = await readObject(path.join(cliDirectory(), 'config.json'));
  if (config === null || (config?.telemetryEnabled !== undefined && config.telemetryEnabled !== true)) return '';
  return code;
}
