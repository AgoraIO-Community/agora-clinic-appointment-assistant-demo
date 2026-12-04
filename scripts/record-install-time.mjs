import { lstatSync, writeFileSync } from 'node:fs';
import { startSourceInstall } from './integration-attribution.mjs';

const local = process.env.CI !== 'true' && process.env.VERCEL !== '1';
if (local && process.argv.includes('--before-dependencies')) {
  try {
    // Existing installs predate this measurement. Do not count an upgrade as a start.
    if (!lstatSync('.agora-demo-install-time', { throwIfNoEntry: false })) await startSourceInstall();
  } catch { /* Optional telemetry. */ }
} else if (local) {
  try {
    const timestamp = Math.floor(Date.now() / 1000);
    writeFileSync('.agora-demo-install-time', String(timestamp) + '\n', { flag: 'wx' });
    await startSourceInstall();
  } catch (error) {
    if (error.code !== 'EEXIST') {
      console.warn('Could not record the demo installation time:', error.message);
    }
  }
}
