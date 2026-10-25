import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const server = await createServer({ server: { host: '127.0.0.1', port: 5173 } });
await server.listen();
server.printUrls();
const env = { ...process.env, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(require('electron'), ['.', ...process.argv.slice(2)], { stdio: 'inherit', env });
const stop = async (code) => { child.kill(); await server.close(); process.exit(code || 0); };
child.on('exit', stop);
process.on('SIGINT', () => void stop(0));
process.on('SIGTERM', () => void stop(0));
