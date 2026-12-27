import { z } from 'zod';
import { STAGES } from '../../shared/catalog.ts';
import { randomToken } from '../crypto.ts';
import { AppError, notFound } from '../errors.ts';
import { challenge, OAUTH, sendMail, smtpTransport, type Account } from '../providers/email.ts';
import { requireSecrets } from '../providers/keys.ts';
import { action, log } from '../registry.ts';
import { getCampaign } from './campaigns.ts';
import { id } from './orgs.ts';

const VARS = ['name', 'first_name', 'campaign', 'organization', 'sender'] as const;
export function fill(text: string, vars: Partial<Record<(typeof VARS)[number], string>>): string {
  return text.replace(/\{\{\s*([\w ]+?)\s*\}\}/g, (_, k: string) => {
    if (!(VARS as readonly string[]).includes(k)) throw new AppError('bad_variable', `{{${k}}} is not a field. Use ${VARS.map((v) => `{{${v}}}`).join(', ')}.`);
    const v = vars[k as (typeof VARS)[number]];
    if (!v) throw new AppError('empty_variable', k === 'campaign' || k === 'organization' ? `{{${k}}} needs a campaign. Choose one, or remove the field.` : `{{${k}}} has no value for one of the creators.`);
    return v;
  });
}
const noBreaks = z.string().trim().min(1, 'Enter a subject.').max(300).refine((s) => !/[\r\n]/.test(s), 'Keep the subject on one line.');
const text = z.string().trim().min(1, 'Write a message.').max(20_000);

export const outreach = {
  'email.accounts': action({
    description: 'List connected sending addresses.', scope: 'read', input: z.object({}),
    run: ({ db }) => db.query<{ id: number; kind: Account['kind']; address: string; from_name: string }>('select id, kind, address, from_name from email_accounts order by id'),
  }),
  'email.connect_smtp': action({
    description: 'Connect any mailbox with SMTP.', scope: 'admin', input: z.object({ address: z.email(), from_name: z.string().max(100).refine((s) => !/[\r\n]/.test(s)).default(''), host: z.string().trim().min(1).max(255), port: z.number().int().min(1).max(65535), user: z.string().max(320), pass: z.string().max(500) }),
    async run({ db, vault }, i) {
      const s = { host: i.host, port: i.port, user: i.user, pass: i.pass };
      try { await smtpTransport(s).verify(); }
      catch (err: any) { throw new AppError('smtp', err.code === 'EAUTH' ? 'The mail server did not accept that username and password. Gmail and Yahoo need an app password, not your normal one.' : `Could not connect to ${i.host} on port ${i.port}. Check both, then try again.`, 400); }
      return (await db.query<{ id: number }>(`insert into email_accounts (kind, address, from_name, secret_enc) values ('smtp',$1,$2,$3) on conflict (kind, lower(address)) do update set from_name = excluded.from_name, secret_enc = excluded.secret_enc returning id`, [i.address, i.from_name, vault.seal(JSON.stringify(s), 'email-account')]))[0];
    },
  }),
  'email.connect_oauth': action({
    description: 'Start connecting a Google or Microsoft mailbox. Returns the sign-in address.', scope: 'admin', input: z.object({ kind: z.enum(['google', 'microsoft']) }),
    async run(ctx, { kind }) {
      const o = OAUTH[kind], app = await requireSecrets(ctx, o.integration, `Connecting ${o.label} email`);
      const state = randomToken(), verifier = randomToken(48);
      await ctx.db.query(`insert into provider_cache values ($1, $2, now() + interval '10 minutes')`, [`oauth:${state}`, JSON.stringify({ kind, verifier, user_id: ctx.user.id })]);
      return { url: `${o.authorize}?${new URLSearchParams({ client_id: app.clientId, redirect_uri: `${ctx.origin}/api/oauth/callback`, response_type: 'code', scope: o.scope, state, code_challenge: challenge(verifier), code_challenge_method: 'S256', ...o.extra })}` };
    },
  }),
  'email.disconnect': action({
    description: 'Remove a sending address.', scope: 'admin', input: z.object({ id }),
    async run({ db }, { id }) { await db.query('delete from email_accounts where id = $1', [id]); return { ok: true }; },
  }),

  'templates.list': action({ description: 'List email templates.', scope: 'read', input: z.object({}), run: ({ db }) => db.query<{ id: number; name: string; subject: string; body: string }>('select id, name, subject, body from email_templates order by lower(name)') }),
  'templates.save': action({
    description: `Create or edit an email template. Fields: ${VARS.map((v) => `{{${v}}}`).join(', ')}.`, scope: 'write', input: z.object({ id: id.optional(), name: z.string().trim().min(1, 'Enter a name.').max(100), subject: noBreaks, body: text }),
    async run({ db }, i) {
      const sample = Object.fromEntries(VARS.map((v) => [v, 'x'])); fill(i.subject + i.body, sample);
      if (i.id) { if (!(await db.query('update email_templates set name=$2, subject=$3, body=$4 where id=$1 returning id', [i.id, i.name, i.subject, i.body])).length) throw notFound('That template'); return { id: i.id }; }
      return (await db.query<{ id: number }>('insert into email_templates (name, subject, body) values ($1,$2,$3) returning id', [i.name, i.subject, i.body]))[0];
    },
  }),
  'templates.delete': action({ description: 'Delete an email template.', scope: 'write', input: z.object({ id }), async run({ db }, { id }) { await db.query('delete from email_templates where id = $1', [id]); return { ok: true }; } }),

  'messages.draft': action({
    description: 'Write one personal draft per creator, for chosen creators, a group, or a campaign stage. Nothing is sent. Creators marked do not contact, or with no email, are skipped and listed.', scope: 'write',
    input: z.object({ creator_ids: z.array(id).max(500).optional(), group_id: id.optional(), campaign_id: id.optional(), stages: z.array(z.enum(STAGES)).optional().describe('With campaign_id and no creator_ids: which stages to write to'), account_id: id, subject: noBreaks, body: text }),
    async run(ctx, i) {
      const { db, vault } = ctx;
      const campaign = i.campaign_id ? await getCampaign(db, i.campaign_id) : null;
      if (!i.creator_ids?.length && !i.group_id && !campaign) throw new AppError('no_audience', 'Choose who to write to.');
      const [account] = await db.query<Account>('select * from email_accounts where id = $1', [i.account_id]);
      if (!account) throw new AppError('no_account', 'Connect a sending address first.', 400, { label: 'Connect email', to: '/settings/email' });
      const people = await db.query<{ id: number; name: string; do_not_contact: boolean; mail: string | null }>(`
        select c.id, c.name, c.do_not_contact, (select value_enc from contacts where creator_id = c.id and kind = 'email' order by (source = 'manual') desc, id limit 1) mail from creators c where ${
        i.creator_ids?.length ? 'c.id = any($1::int[])' : i.group_id ? 'c.id in (select creator_id from group_members where group_id = $1)' : 'c.id in (select creator_id from campaign_creators where campaign_id = $1 and stage = any($2::text[]))'} order by lower(c.name) limit 500`,
        i.creator_ids?.length ? [i.creator_ids] : i.group_id ? [i.group_id] : [campaign!.id, i.stages?.length ? i.stages : STAGES.filter((s) => s !== 'declined')]);
      const drafts: number[] = [], skipped: { name: string; reason: string }[] = [], rows: unknown[][] = [];
      for (const p of people) {
        if (p.do_not_contact) { skipped.push({ name: p.name, reason: 'marked do not contact' }); continue; }
        if (!p.mail) { skipped.push({ name: p.name, reason: 'no email address' }); continue; }
        const vars = { name: p.name, first_name: p.name.split(/\s+/)[0], campaign: campaign?.name, organization: campaign?.org_name, sender: account.from_name || ctx.user.name };
        rows.push([campaign?.id ?? null, p.id, account.id, vault.seal(vault.open(p.mail, 'contact'), 'message'), fill(i.subject, vars), vault.seal(fill(i.body, vars), 'message')]);
      }
      for (const r of rows) drafts.push((await db.query<{ id: number }>('insert into messages (campaign_id, creator_id, account_id, to_enc, subject, body_enc) values ($1,$2,$3,$4,$5,$6) returning id', r))[0].id);
      return { drafts, skipped };
    },
  }),
  'messages.list': action({
    description: 'List drafts and sent emails.', scope: 'read', input: z.object({ campaign_id: id.optional(), creator_id: id.optional(), status: z.enum(['draft', 'sending', 'sent', 'failed']).optional() }),
    async run({ db, vault }, i) {
      const rows = await db.query<{ id: number; creator_id: number; creator: string; campaign: string | null; from_address: string | null; to_enc: string; subject: string; body_enc: string; status: string; error: string | null; created_at: string; sent_at: string | null }>(`
        select m.id, m.creator_id, c.name creator, k.name campaign, a.address from_address, m.to_enc, m.subject, m.body_enc, m.status, m.error, m.created_at, m.sent_at from messages m
        join creators c on c.id = m.creator_id left join campaigns k on k.id = m.campaign_id left join email_accounts a on a.id = m.account_id
        where ($1::int is null or m.campaign_id = $1) and ($2::int is null or m.creator_id = $2) and ($3::text is null or m.status = $3) order by m.id desc limit 300`, [i.campaign_id ?? null, i.creator_id ?? null, i.status ?? null]);
      return rows.map(({ to_enc, body_enc, ...m }) => ({ ...m, to: vault.open(to_enc, 'message'), body: vault.open(body_enc, 'message') }));
    },
  }),
  'messages.edit': action({
    description: 'Change a draft before it is sent.', scope: 'write', input: z.object({ id, subject: noBreaks, body: text }),
    async run({ db, vault }, i) { if (!(await db.query(`update messages set subject = $2, body_enc = $3 where id = $1 and status in ('draft','failed') returning id`, [i.id, i.subject, vault.seal(i.body, 'message')])).length) throw new AppError('sent', 'That email was already sent.', 409); return { id: i.id }; },
  }),
  'messages.send': action({
    description: 'Send drafts by email to real people. This cannot be undone, so confirm the recipients and text with the user first.', scope: 'send', input: z.object({ ids: z.array(id).min(1).max(50) }),
    async run(ctx, { ids }) {
      const { db, vault } = ctx; let sent = 0; const failed: { name: string; reason: string }[] = [];
      for (const mid of ids) {
        // Claiming the row first means a double click cannot send the same email twice.
        const [m] = await db.query<{ id: number; creator_id: number; campaign_id: number | null; account_id: number | null; to_enc: string; subject: string; body_enc: string }>(`update messages set status = 'sending', error = null where id = $1 and status in ('draft','failed') returning *`, [mid]);
        if (!m) continue;
        const [c] = await db.query<{ name: string; do_not_contact: boolean }>('select name, do_not_contact from creators where id = $1', [m.creator_id]);
        const [a] = await db.query<Account>('select * from email_accounts where id = $1', [m.account_id]);
        try {
          if (c.do_not_contact) throw new AppError('dnc', 'Marked do not contact.');
          if (!a) throw new AppError('no_account', 'The sending address was disconnected.');
          await sendMail(db, vault, a, { to: vault.open(m.to_enc, 'message'), subject: m.subject, text: vault.open(m.body_enc, 'message') });
          await db.query(`update messages set status = 'sent', sent_at = now() where id = $1`, [mid]); sent++;
          if (m.campaign_id) await db.query(`update campaign_creators set stage = 'contacted', updated_at = now() where campaign_id = $1 and creator_id = $2 and stage = 'shortlisted'`, [m.campaign_id, m.creator_id]);
          await log(ctx, `Emailed “${m.subject}”`, { creator_id: m.creator_id, campaign_id: m.campaign_id, org_id: m.campaign_id ? (await getCampaign(db, m.campaign_id)).org_id : null });
        } catch (err) {
          const reason = err instanceof AppError ? err.message : 'Something went wrong while sending.';
          await db.query(`update messages set status = 'failed', error = $2 where id = $1`, [mid, reason]); failed.push({ name: c.name, reason });
          if (err instanceof AppError && err.code === 'reconnect') throw err;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      return { sent, failed };
    },
  }),
  'messages.delete': action({ description: 'Delete drafts or old emails from the list.', scope: 'write', input: z.object({ ids: z.array(id).min(1) }), async run({ db }, i) { await db.query(`delete from messages where id = any($1::int[]) and status <> 'sending'`, [i.ids]); return { ok: true }; } }),
};
