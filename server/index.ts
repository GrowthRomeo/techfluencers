import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { env } from './env.ts';

async function main() {
  if (env.mode === 'cloud') {
    if (!env.databaseUrl) throw new Error('Set DATABASE_URL to a Postgres database before running in cloud mode.');
    if (!env.masterKey || env.masterKey.length < 32) throw new Error(`Set MASTER_KEY to a long random value before running in cloud mode, and keep a copy. Here is one you can use:\n\n  ${randomBytes(32).toString('base64url')}\n`);
  }
  const db = await openDb();
  if (env.mode === 'cloud' && !env.setupToken && !(await db.query('select 1 from users limit 1')).length) {
    env.setupToken = randomBytes(12).toString('base64url');
    console.log(`\nSetup code for creating the first account: ${env.setupToken}\n`);
  }
  let stop: () => void = () => process.exit(0);
  const { app, pipeline } = await createApp(db, () => stop());

  const web = [path.join(path.dirname(fileURLToPath(import.meta.url)), 'web'), path.resolve('dist/web')].find((d) => existsSync(path.join(d, 'index.html')));
  const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
  if (web) app.get('*', async (c) => {
    const file = path.join(web, path.normalize(decodeURIComponent(new URL(c.req.url).pathname)));
    const asset = file.startsWith(web + path.sep) && path.extname(file) && existsSync(file) ? file : path.join(web, 'index.html');
    return c.body(new Uint8Array(await readFile(asset)), 200, { 'Content-Type': TYPES[path.extname(asset)] ?? 'application/octet-stream', 'Cache-Control': asset.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache' });
  });

  const hostname = process.env.HOST ?? (env.mode === 'local' ? '127.0.0.1' : '0.0.0.0');
  const server = serve({ fetch: app.fetch, port: env.port, hostname }, () => console.log(`Techfluencers is running at http://localhost:${env.port}`));
  server.on('error', (e: NodeJS.ErrnoException) => { console.error(e.code === 'EADDRINUSE' ? `Port ${env.port} is in use. Close the other program or set PORT to another number.` : e.message); process.exit(1); });
  stop = () => { pipeline.stop(); server.close(); db.close().catch(() => {}).finally(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
  process.on('SIGINT', () => stop()); process.on('SIGTERM', () => stop());
}
main().catch((e) => { console.error(e.message); process.exit(1); });
