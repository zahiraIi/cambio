/** Local playtest: the real-time server and the game page together, both on this machine only. */
import { type ChildProcess, spawn } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const REALTIME = path('../apps/realtime/');
const WEB = path('../apps/web/');
const VARS = `${REALTIME}.dev.vars`;

if (!existsSync(VARS)) copyFileSync(`${VARS}.example`, VARS);
const secret = /^GAME_TOKEN_SECRET=(.+)$/m.exec(readFileSync(VARS, 'utf8'))?.[1];
if (!secret) throw new Error('GAME_TOKEN_SECRET is missing from apps/realtime/.dev.vars');

const children: ChildProcess[] = [
  spawn(`${REALTIME}node_modules/.bin/wrangler`, [
    'dev', '--ip', '127.0.0.1', '--port', '8787', '--inspector-port', '0', '--show-interactive-dev-session=false',
  ], { cwd: REALTIME, stdio: ['ignore', 'inherit', 'inherit'] }),
  spawn(`${WEB}node_modules/.bin/next`, ['dev', '--hostname', 'localhost', '--port', '3000'], {
    cwd: WEB, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, GAME_TOKEN_SECRET: secret },
  }),
];
const stop = () => children.forEach((child) => child.kill('SIGTERM'));
// Neither is any use without the other.
for (const child of children) {
  child.on('exit', (code) => {
    process.exitCode ||= code ?? 0;
    stop();
  });
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
console.log('\nPlay at http://localhost:3000\n');
