import { writeFileSync } from 'node:fs';

if (process.env.CI !== 'true' && process.env.VERCEL !== '1') {
  try {
    const timestamp = Math.floor(Date.now() / 1000);
    writeFileSync('.agora-demo-install-time', String(timestamp) + '\n', { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') {
      console.warn('Could not record the demo installation time:', error.message);
    }
  }
}
