import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import { actions } from './actions/index.ts';
import { usePipeline } from './actions/searches.ts';
import { Auth, type User } from './auth.ts';
import type { Db } from './db.ts';
import { env } from './env.ts';
import { AppError } from './errors.ts';
import { handleMcp } from './mcp.ts';
import { Pipeline } from './pipeline.ts';
import { finishOauth, type OauthKind } from './providers/email.ts';
import { allows, type Action, type Ctx, type Scope } from './registry.ts';
import { Vault } from './vault.ts';

export async function createApp(db: Db, quit?: () => void) {
  const vault = new Vault(db);
  await vault.unlockWithMaster();
  const auth = new Auth(db, vault);
  const pipeline = new Pipeline(db, vault, !env.serverless);
  usePipeline(pipeline);
  // The app stopped while these were going out, so nobody knows whether they arrived.
  if (!env.serverless) await db.query(`update messages set status = 'failed', error = 'The app closed while this was being sent. Check your sent mail before trying again.' where status = 'sending'`);
  pipeline.wake();

  const origin = (c: Context) => env.publicUrl ?? new URL(c.req.url).origin;
  const ctxFor = (c: Context, u: User): Ctx => ({ db, vault, origin: origin(c), user: { id: u.id, name: u.name, email: u.email, role: u.role } });

  const app = new Hono();
  app.use(secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'https:'], styleSrc: ["'self'", "'unsafe-inline'"], scriptSrc: ["'self'"], connectSrc: ["'self'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], objectSrc: ["'none'"] },
    referrerPolicy: 'no-referrer', strictTransportSecurity: env.secureCookies ? 'max-age=31536000' : false, crossOriginEmbedderPolicy: false,
  }));

  app.use(async (c, next) => {
    // On a personal computer, only answer to local names. This stops a website from reaching the app through DNS tricks.
    if (env.mode === 'local') {
      const host = new URL(`http://${c.req.header('host') ?? 'x'}`).hostname;
      if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return c.text('This install only answers on localhost.', 403);
    }
    await next();
  });

  const guard = async (c: Context, next: () => Promise<void>) => {
    c.header('Cache-Control', 'no-store');
    // Browsers cannot send this header from another site without permission, which blocks forged requests.
    if (c.req.method !== 'GET' && !c.req.header('authorization') && c.req.header('x-techfluencers') !== '1') throw new AppError('forged', 'This request did not come from the app.', 403);
    await next();
  };
  app.use('/api/*', guard);
  app.use('/api/*', bodyLimit({ maxSize: 5 * 1024 * 1024 }));
  app.use('/mcp', bodyLimit({ maxSize: 1024 * 1024 }));

  app.onError((err, c) => {
    if (err instanceof AppError) return c.json({ error: { code: err.code, message: err.message, action: err.action } }, err.status);
    if (err instanceof z.ZodError) {
      const i = err.issues[0];
      return c.json({ error: { code: 'invalid', message: i?.message && !/^Invalid|expected/.test(i.message) ? i.message : `Check this field: ${i?.path.join(' ') || 'input'}. ${i?.message ?? ''}`, field: i?.path[0] } }, 400);
    }
    if ('getResponse' in err) return (err as any).getResponse();
    console.error(err);
    return c.json({ error: { code: 'server', message: 'Something went wrong on the server. Try again. If it keeps happening, check the app’s log.' } }, 500);
  });

  app.get('/api/health', async (c) => { await db.query('select 1'); return c.json({ ok: true, app: 'techfluencers' }); });
  app.route('/api/auth', auth.routes());
  // Only for the desktop app, and allowed before signing in so it can always be closed.
  app.post('/api/quit', (c) => {
    if (!env.desktop || env.mode !== 'local' || !quit) throw new AppError('not_desktop', 'Stop this install from where you started it.', 409);
    setTimeout(quit, 200);
    return c.json({ ok: true });
  });

  const who = async (c: Context): Promise<{ user: User; scope: Scope }> => {
    const header = c.req.header('authorization');
    if (header) {
      const t = await auth.apiToken(header);
      if (!t) throw new AppError('bad_token', 'That access token is not valid. Create one in Settings, under Claude and API.', 401);
      return t;
    }
    const s = await auth.session(c);
    if (!s) throw new AppError('signed_out', 'Sign in to continue.', 401);
    const p = auth.pending(s);
    if (p) throw new AppError(`pending_${p}`, 'Finish signing in to continue.', 401);
    return { user: s.user, scope: s.user.role === 'admin' ? 'admin' : 'send' };
  };

  app.post('/api/actions/:name', async (c) => {
    const name = c.req.param('name');
    if (!Object.hasOwn(actions, name)) throw new AppError('unknown_action', `There is no action called ${name}.`, 404);
    const a = actions[name as keyof typeof actions] as unknown as Action;
    const { user, scope } = await who(c);
    if (!allows(scope, a.scope)) throw new AppError('forbidden', a.scope === 'admin' ? 'Only an admin can do that.' : `This access token cannot do that. It needs “${a.scope}” access.`, 403);
    const input = a.input.parse(await c.req.json().catch(() => ({})));
    return c.json({ data: (await a.run(ctxFor(c, user), input)) ?? null });
  });

  app.get('/api/actions', (c) => c.json({ data: Object.entries(actions).filter(([, a]) => a.scope !== 'admin').map(([name, a]) => ({ name, scope: a.scope, description: a.description, input: z.toJSONSchema(a.input, { io: 'input', unrepresentable: 'any' }) })) }));

  app.all('/mcp', async (c) => {
    const t = await auth.apiToken(c.req.header('authorization'));
    if (!t) return c.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Send an access token from Settings as a Bearer token.' } }, 401);
    return handleMcp(c.req.raw, ctxFor(c, t.user), t.scope);
  });

  app.get('/api/oauth/callback', async (c) => {
    const back = (q: Record<string, string>) => c.redirect(`/settings/email?${new URLSearchParams(q)}`);
    const { user, scope } = await who(c);
    const { state = '', code, error } = c.req.query();
    const [row] = await db.query<{ value: { kind: OauthKind; verifier: string; user_id: number } }>('delete from provider_cache where key = $1 and expires_at > now() returning value', [`oauth:${state}`]);
    if (!row || row.value.user_id !== user.id || scope !== 'admin') return back({ problem: 'That sign-in link expired. Try connecting again.' });
    if (error || !code) return back({ problem: 'The mailbox was not connected because access was not granted.' });
    try {
      const r = await finishOauth({ db, vault }, row.value.kind, code, row.value.verifier, `${origin(c)}/api/oauth/callback`);
      await db.query(`insert into email_accounts (kind, address, from_name, secret_enc) values ($1,$2,$3,$4) on conflict (kind, lower(address)) do update set secret_enc = excluded.secret_enc`, [row.value.kind, r.address, user.name, vault.seal(JSON.stringify({ refresh: r.refresh }), 'email-account')]);
      return back({ connected: r.address });
    } catch (err) { return back({ problem: err instanceof AppError ? err.message : 'The mailbox could not be connected.' }); }
  });

  app.all('/api/*', () => { throw new AppError('not_found', 'There is nothing at this address.', 404); });
  return { app, pipeline, vault };
}
