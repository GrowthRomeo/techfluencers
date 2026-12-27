// Runs the server and the interface together, both reloading on change.
import { spawn } from 'node:child_process';

const bin = (name) => `node_modules/${name}`;
// PORT often means the interface here, so the server has its own setting.
const env = { ...process.env, PORT: process.env.API_PORT ?? '4141' };
const run = (args) => spawn(process.execPath, args, { stdio: 'inherit', env });
const kids = [run([bin('tsx/dist/cli.mjs'), 'watch', '--clear-screen=false', 'server/index.ts']), run([bin('vite/bin/vite.js')])];
console.log('\nOpen http://localhost:5173 while developing.\n');
let stopping = false;
const stop = (code) => { if (stopping) return; stopping = true; kids.forEach((k) => k.kill()); process.exitCode = code; };
kids.forEach((k) => k.on('exit', (c) => stop(c ?? 0)));
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
