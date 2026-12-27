// Opens the desktop app: starts the server if it is not running, then opens the browser.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), home = path.join(homedir(), '.techfluencers');
const port = process.env.PORT ?? '4141', url = `http://localhost:${port}`;
const running = () => fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json()).then((r) => r.app === 'techfluencers', () => false);
const open = () => {
  if (process.env.TECHFLUENCERS_NO_BROWSER) return;
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => console.log(`Open ${url} in your browser.`)).unref();
};

if (!(await running())) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const log = openSync(path.join(home, 'app.log'), 'a', 0o600);
  const server = spawn(process.execPath, [path.join(here, 'server.mjs')], { cwd: home, detached: true, windowsHide: true, stdio: ['ignore', log, log], env: { ...process.env, PORT: port, APP_MODE: 'local', TECHFLUENCERS_DESKTOP: '1' } });
  closeSync(log);
  let stopped = false;
  server.on('exit', () => { stopped = true; });
  for (const end = Date.now() + 45_000; !(await running()); await new Promise((r) => setTimeout(r, 250)))
    if (stopped || Date.now() > end) { console.error(`Techfluencers could not start. See ${path.join(home, 'app.log')}`); process.exit(1); }
  server.unref();
}
open();
