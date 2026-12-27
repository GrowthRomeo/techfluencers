// Starts the built app from a copy with no source or packages around it, to prove dist/ is complete.
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'techfluencers-')), port = 4100 + Math.floor(Math.random() * 800), base = `http://localhost:${port}`;
cpSync('dist', path.join(dir, 'app'), { recursive: true });
const app = spawn(process.execPath, ['server.mjs'], { cwd: path.join(dir, 'app'), env: { ...process.env, PORT: port, DATA_DIR: path.join(dir, 'db'), APP_MODE: 'local', DATABASE_URL: '' }, stdio: 'inherit' });
let gone = false;
const exited = new Promise((r) => app.on('exit', () => { gone = true; r(); }));
const expect = (ok, what) => { if (!ok) throw new Error(`Failed: ${what}`); console.log(`ok  ${what}`); };
try {
  let up = false;
  for (const end = Date.now() + 30_000; !up && !gone && Date.now() < end; ) { up = await fetch(`${base}/api/health`).then((r) => r.ok, () => false); if (!up) await new Promise((r) => setTimeout(r, 200)); }
  expect(up, 'server starts');
  const html = await (await fetch(base)).text(), script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  expect(script && (await fetch(base + script)).headers.get('content-type')?.includes('javascript'), 'interface is served');
  const post = (p, body, headers) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-techfluencers': '1', ...headers }, body: JSON.stringify(body) });
  const setup = await post('/api/auth/setup', { name: 'Smoke', email: 'smoke@example.com', password: 'smoke test only 1' });
  expect(setup.ok, 'account can be created');
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  expect((await post('/api/actions/sample.load', {}, { cookie })).ok, 'sample data loads');
  expect((await (await post('/api/actions/creators.list', { q: 'agents' }, { cookie })).json()).data.items.length > 0, 'creators can be searched');
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { app.kill(); await exited; rmSync(dir, { recursive: true, force: true }); }
