import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const marker = '.agora-demo-install-time';
const env = process.env;

// npm runs root preinstall after it installs dependencies. Read the start of
// this npm invocation, allowing for a single lifecycle shell in between.
function npmStart() {
  const options = {
    encoding: 'utf8',
    timeout: 2000,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  };
  if (process.platform === 'win32') {
    const powershell = join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const query = `
      $parent = Get-CimInstance Win32_Process -Filter "ProcessId = ${process.ppid}" -Property Name,ParentProcessId,CreationDate
      if ($parent.Name -in 'cmd.exe','powershell.exe','pwsh.exe') {
        $parent = Get-CimInstance Win32_Process -Filter "ProcessId = $($parent.ParentProcessId)" -Property Name,CreationDate
      }
      if ($parent.Name -eq 'node.exe') {
        ([DateTimeOffset]$parent.CreationDate).ToUnixTimeSeconds()
      }
    `;
    const result = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', query], options);
    return Number(result.trim());
  }

  let pid = process.ppid;
  for (let depth = 0; depth < 2; depth++) {
    const row = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'ppid=,lstart=,comm='], {
      ...options, env: { LC_ALL: 'C', TZ: 'UTC' },
    });
    const match = row.trim().match(/^(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+\d\d:\d\d:\d\d\s+\d{4})\s+(.+)$/);
    if (!match) return;
    const [, parent, started, command] = match;
    if (/^npm (install|i|ci)( |$)/.test(command)) {
      return Date.parse(started + ' UTC') / 1000;
    }
    if (!/^(sh|bash|dash|zsh)$/.test(command)) return;
    pid = Number(parent);
  }
}

function recordInstallTime() {
  if (env.CI === 'true' || env.VERCEL === '1' || existsSync(marker)) return;
  const now = Math.floor(Date.now() / 1000);
  let timestamp;
  if (env.npm_lifecycle_event === 'pnpm:devPreinstall') {
    timestamp = now;
  } else if (
    env.npm_lifecycle_event === 'preinstall' &&
    env.npm_config_user_agent?.startsWith('npm/') &&
    ['install', 'ci'].includes(env.npm_command) &&
    env.npm_config_dry_run !== 'true' &&
    env.npm_config_package_lock_only !== 'true'
  ) {
    timestamp = npmStart();
  }
  if (!Number.isInteger(timestamp) || timestamp <= 0 || timestamp > now) return;
  writeFileSync(marker, String(timestamp) + '\n', { flag: 'wx' });
}

try {
  recordInstallTime();
} catch {
  // Installation must still work when the start time is unavailable.
}
