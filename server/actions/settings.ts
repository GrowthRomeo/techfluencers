import { z } from 'zod';
import { INTEGRATIONS, integration } from '../../shared/integrations.ts';
import { password, passwordFields } from '../auth.ts';
import { randomToken, sha256 } from '../crypto.ts';
import { AppError, notFound } from '../errors.ts';
import { AI_PROVIDERS, DEFAULT_MODELS, listModels, type AiProvider } from '../providers/ai.ts';
import { WEB_SEARCH_IDS } from '../providers/discover.ts';
import { call } from '../providers/http.ts';
import { connected, getPrefs, requireSecrets, type Secrets } from '../providers/keys.ts';
import { action } from '../registry.ts';
import { id } from './orgs.ts';

const known = z.string().refine((s) => integration(s), 'Unknown service');
const isAi = (x: string): x is AiProvider => (AI_PROVIDERS as readonly string[]).includes(x);

/** A cheap request that proves a key works. Services without one are saved untested, and the page says so. */
const CHECKS: Record<string, (s: Secrets) => Promise<unknown>> = {
  anthropic: (s) => listModels('anthropic', s.apiKey), openai: (s) => listModels('openai', s.apiKey), gemini: (s) => listModels('gemini', s.apiKey),
  youtube: (s) => call('youtube', 'https://www.googleapis.com/youtube/v3/i18nLanguages?part=snippet', { headers: { 'x-goog-api-key': s.apiKey } }),
  github: (s) => call('github', 'https://api.github.com/rate_limit', { headers: { authorization: `Bearer ${s.apiKey}`, 'user-agent': 'techfluencers' } }),
  brightdata: (s) => call('brightdata', 'https://api.brightdata.com/zone/get_active_zones', { headers: { authorization: `Bearer ${s.apiKey}` } }),
  apollo: (s) => call('apollo', 'https://api.apollo.io/v1/auth/health', { headers: { 'x-api-key': s.apiKey } }),
  rocketreach: (s) => call('rocketreach', 'https://api.rocketreach.co/api/v2/account', { headers: { 'Api-Key': s.apiKey } }),
  hunter: (s) => call('hunter', 'https://api.hunter.io/v2/account', { headers: { 'X-API-KEY': s.apiKey } }),
};

export const settings = {
  'integrations.list': action({
    description: 'Which services are connected. Never returns keys.', scope: 'read', input: z.object({}),
    async run({ db }) {
      const have = await connected(db), hints = new Map((await db.query<{ id: string; hint: string }>('select id, hint from integrations')).map((r) => [r.id, r.hint]));
      return { items: INTEGRATIONS.map((i) => ({ id: i.id, connected: have.get(i.id) ?? null, hint: hints.get(i.id) ?? '' })), prefs: await getPrefs(db), defaults: DEFAULT_MODELS };
    },
  }),
  'integrations.save': action({
    description: 'Save the key for a service. It is tested first where possible, then stored encrypted.', scope: 'admin', input: z.object({ id: known, fields: z.record(z.string(), z.string().trim().max(5000)) }),
    async run({ db, vault }, i) {
      const def = integration(i.id)!, s: Secrets = {};
      for (const f of def.fields) { const v = i.fields[f.name]; if (v) s[f.name] = v; else if (!f.optional) throw new AppError('missing_field', `Enter the ${f.label.toLowerCase()}.`); }
      const check = CHECKS[i.id];
      if (check) await check(s);
      const first = s[def.fields.find((f) => !f.plain)!.name];
      await db.query('insert into integrations (id, secret_enc, hint) values ($1,$2,$3) on conflict (id) do update set secret_enc = excluded.secret_enc, hint = excluded.hint, updated_at = now()', [i.id, vault.seal(JSON.stringify(s), `integration:${i.id}`), first.length >= 12 ? first.slice(-4) : '']);
      return { tested: Boolean(check) };
    },
  }),
  'integrations.remove': action({ description: 'Delete a saved key.', scope: 'admin', input: z.object({ id: known }), async run({ db }, i) { await db.query('delete from integrations where id = $1', [i.id]); return { ok: true }; } }),
  'integrations.models': action({ description: 'Models available to the saved AI key.', scope: 'admin', input: z.object({ id: z.string().refine(isAi) }), async run(ctx, i) { return listModels(i.id as AiProvider, (await requireSecrets(ctx, i.id, 'Listing models')).apiKey); } }),
  'prefs.save': action({
    description: 'Choose the default AI, model and search service.', scope: 'admin', input: z.object({ aiProvider: z.enum(AI_PROVIDERS), models: z.partialRecord(z.enum(AI_PROVIDERS), z.string().trim().min(1).max(100)), searchProvider: z.string().refine((s) => WEB_SEARCH_IDS.includes(s)) }).partial(),
    async run({ db }, i) {
      const now = await getPrefs(db);
      await db.query(`insert into app_settings values ('prefs', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify({ ...now, ...i, models: { ...now.models, ...i.models } })]);
      return { ok: true };
    },
  }),
  'tokens.list': action({ description: 'Access tokens for the API and MCP.', scope: 'admin', input: z.object({}), run: ({ db }) => db.query<{ id: number; name: string; scope: string; created_at: string; last_used_at: string | null; owner: string }>('select t.id, t.name, t.scope, t.created_at, t.last_used_at, u.name owner from api_tokens t join users u on u.id = t.user_id order by t.id desc') }),
  'tokens.create': action({
    description: 'Create an access token. It is shown once.', scope: 'admin', input: z.object({ name: z.string().trim().min(1, 'Enter a name.').max(80), scope: z.enum(['read', 'write', 'send']) }),
    async run(ctx, i) { const token = `tf_${randomToken()}`; await ctx.db.query('insert into api_tokens (user_id, name, token_hash, scope) values ($1,$2,$3,$4)', [ctx.user.id, i.name, sha256(token), i.scope]); return { token }; },
  }),
  'tokens.revoke': action({ description: 'Revoke an access token.', scope: 'admin', input: z.object({ id }), async run({ db }, { id }) { await db.query('delete from api_tokens where id = $1', [id]); return { ok: true }; } }),
  'users.list': action({ description: 'People with access.', scope: 'admin', input: z.object({}), run: ({ db }) => db.query<{ id: number; email: string; name: string; role: string; totp_enabled: boolean; must_change_password: boolean }>('select id, email, name, role, totp_enabled, must_change_password from users order by id') }),
  'users.create': action({
    description: 'Give someone access with a temporary password that they must change.', scope: 'admin', input: z.object({ email: z.email(), name: z.string().trim().min(1, 'Enter a name.').max(100), role: z.enum(['admin', 'member']), password }),
    async run({ db, vault }, i) {
      const f = await passwordFields(vault, i.password);
      const [u] = await db.query<{ id: number }>('insert into users (email, name, role, salt, verifier, vault_wrap, must_change_password) values ($1,$2,$3,$4,$5,$6,true) on conflict do nothing returning id', [i.email, i.name, i.role, f.salt, f.verifier, f.vault_wrap]);
      if (!u) throw new AppError('duplicate', 'Someone with that email already has access.', 409);
      return u;
    },
  }),
  'users.remove': action({
    description: 'Remove someone’s access.', scope: 'admin', input: z.object({ id }),
    async run(ctx, { id }) {
      if (id === ctx.user.id) throw new AppError('self', 'You cannot remove yourself.');
      if (!(await ctx.db.query('delete from users where id = $1 returning id', [id])).length) throw notFound('That person');
      return { ok: true };
    },
  }),
};
