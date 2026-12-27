import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import { createApp } from '../server/app.ts';
import { SNAPSHOT } from './snapshot.ts';
import { totpAt } from '../server/crypto.ts';
import { openLocal, type Db } from '../server/db.ts';

export const PASSWORD = 'correct horse battery';

export async function start(db?: Db) {
  const own = db ?? (await openLocal(undefined, new Blob([readFileSync(SNAPSHOT)])));
  const { app, pipeline, vault } = await createApp(own);
  let cookie = '';
  const send = async (path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(`http://localhost${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { host: 'localhost', 'content-type': 'application/json', 'x-techfluencers': '1', ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };
  const act = async (name: string, input: unknown = {}) => {
    const r = await send(`/api/actions/${name}`, input);
    if (r.status !== 200) throw Object.assign(new Error(r.body?.error?.message ?? `HTTP ${r.status}`), r.body?.error);
    return r.body.data;
  };
  return { db: own, app, pipeline, vault, send, act, signOutCookie: () => { cookie = ''; } };
}

export async function ready() {
  const t = await start();
  const r = await t.send('/api/auth/setup', { email: 'dev@example.com', name: 'Dev', password: PASSWORD });
  return { ...t, recoveryKey: r.body.recoveryKey as string };
}

export function fromBase32(s: string) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = '';
  for (const c of s) bits += A.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
}
export const codeNow = (secret: string, offset = 0) => totpAt(fromBase32(secret), Math.floor(Date.now() / 30_000) + offset);

/** Replaces the network. Each handler gets the address and parsed body; anything unmatched fails the test. */
export function fakeNet(handlers: [RegExp, (url: URL, body: any, init: RequestInit) => unknown][]) {
  const calls: { url: string; body: any; headers: Record<string, string> }[] = [];
  vi.stubGlobal('fetch', async (input: any, init: RequestInit = {}) => {
    const url = String(input?.url ?? input);
    let body: any; try { body = JSON.parse(String(init.body)); } catch { body = init.body; }
    calls.push({ url, body, headers: Object.fromEntries(new Headers(init.headers as any)) });
    const h = handlers.find(([re]) => re.test(url));
    if (!h) throw new Error(`Unexpected request to ${url}`);
    const out = h[1](new URL(url), body, init);
    return out instanceof Response ? out : Response.json(out);
  });
  return calls;
}
export const until = async (fn: () => Promise<boolean>, ms = 8000) => { const end = Date.now() + ms; while (!(await fn())) { if (Date.now() > end) throw new Error('Timed out waiting'); await new Promise((r) => setTimeout(r, 50)); } };
