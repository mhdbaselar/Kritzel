import { writeFile } from 'node:fs/promises';
import { build } from 'vite';

await build();
const wsUrl = process.env.KRITZEL_WS_URL?.trim();
if (wsUrl) {
  const url = new URL(wsUrl);
  if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error('KRITZEL_WS_URL must be a public ws:// or wss:// endpoint');
  }
  await writeFile('dist/runtime-config.js', `window.KRITZEL_CONFIG = ${JSON.stringify({ wsUrl })};\n`);
}
