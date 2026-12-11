import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

const { values } = parseArgs({
  options: {
    host: { type: 'string' },
    port: { type: 'string' }
  }
});
const vite = await createServer({
  server: { host: values.host, port: values.port ? Number(values.port) : undefined }
});
await vite.listen();
vite.printUrls();

const backend = spawn(process.execPath, ['--watch', 'kritzel.js'], { stdio: 'inherit' });

async function stop() {
  backend.kill();
  await vite.close();
}

process.once('SIGINT', stop);
process.once('SIGTERM', stop);
backend.once('exit', async (code) => {
  process.exitCode = code || 0;
  await vite.close();
});
