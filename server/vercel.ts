import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { env } from './env.ts';

let ready: Promise<ReturnType<typeof getRequestListener>> | undefined;
async function start() {
  if (!env.databaseUrl) throw new Error('Set DATABASE_URL.');
  if (!env.masterKey || env.masterKey.length < 32) throw new Error('Set MASTER_KEY to a random value of at least 32 characters.');
  if (!env.setupToken) throw new Error('Set SETUP_TOKEN. You type it once to create the first account.');
  return getRequestListener((await createApp(await openDb())).app.fetch);
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    ready ??= start();
    await (await ready)(req, res);
  } catch (e) {
    ready = undefined;
    console.error(e);
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'config', message: 'This install is not set up yet. Check its log and environment variables.' } }));
  }
}
