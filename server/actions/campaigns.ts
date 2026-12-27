import { z } from 'zod';
import { CAMPAIGN_STATUSES, COMMITTED_STAGES, CONTRACT_STATUSES, DELIVERABLE_STATUSES, METRIC_IDS, PLATFORM_IDS, PLATFORMS, PRICING_MODELS, STAGES, type Criteria, type Platform } from '../../shared/catalog.ts';
import type { Db } from '../db.ts';
import { AppError, notFound } from '../errors.ts';
import { call, ProviderError } from '../providers/http.ts';
import { secretsFor } from '../providers/keys.ts';
import { platformOf, youtubeVideoId } from '../providers/profile-url.ts';
import { action, log, setClause, type Ctx } from '../registry.ts';
import { linkOrg } from '../store.ts';
import { date, id, optionalUrl } from './orgs.ts';

const platform = z.enum(PLATFORM_IDS), metric = z.enum(METRIC_IDS);
const cents = z.number().int().min(0).max(2_000_000_000).describe('Amount in cents');
const criteria = z.object({
  minFollowers: z.number().int().min(0), minEngagement: z.number().min(0), minLikes: z.number().min(0), minComments: z.number().min(0),
  minPostsPerMonth: z.number().min(0), activeWithinDays: z.number().int().min(1),
}).partial() satisfies z.ZodType<Criteria>;

const campaignFields = {
  name: z.string().trim().min(1, 'Enter a campaign name.').max(120), goal: z.string().max(2000), expectations: z.string().max(5000).describe('What creators are expected to deliver'),
  status: z.enum(CAMPAIGN_STATUSES), starred: z.boolean(), starts_on: date, ends_on: date, landing_url: optionalUrl,
  github_repo: z.union([z.string().trim().regex(/^[\w.-]+\/[\w.-]+$/, 'Use owner/name, such as acme/sdk.'), z.literal('').transform(() => null), z.null()]),
  budget_cents: cents, currency: z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code, such as USD.'),
  platforms: z.partialRecord(platform, z.array(metric)).describe('Platforms this campaign covers and the metrics tracked on each, such as {"youtube":["views","likes"]}. More can be added at any time.'),
  criteria: z.partialRecord(platform, criteria).describe('Minimums a creator must meet, per platform'),
  metric_values: z.partialRecord(metric, z.number().min(0)).describe('What one unit of a metric is worth, in the campaign currency. Used for ROI.'),
};
const CampaignEdit = z.object(campaignFields).partial();

const checkDates = (a?: string | null, b?: string | null) => { if (a && b && a > b) throw new AppError('bad_dates', 'The end date is before the start date.'); };
const checkPlatforms = (p?: Partial<Record<Platform, string[]>>) => {
  for (const [name, ms] of Object.entries(p ?? {})) for (const m of ms ?? [])
    if (!(PLATFORMS[name as Platform].metrics as readonly string[]).includes(m)) throw new AppError('bad_metric', `${PLATFORMS[name as Platform].label} does not have a metric called ${m}.`);
};

export interface Campaign {
  id: number; org_id: number; org_name: string; name: string; goal: string; expectations: string; status: string; starred: boolean; starts_on: string | null; ends_on: string | null;
  landing_url: string | null; github_repo: string | null; budget_cents: number; currency: string; platforms: Partial<Record<Platform, string[]>>; criteria: Partial<Record<Platform, Criteria>>; metric_values: Record<string, number>;
}
export async function getCampaign(db: Db, cid: number): Promise<Campaign> {
  const [c] = await db.query<Campaign>('select m.*, o.name org_name from campaigns m join organizations o on o.id = m.org_id where m.id = $1', [cid]);
  if (!c) throw notFound('That campaign');
  return c;
}

/** Entries are running totals, so the latest one for each post or creator counts, and those are added up. */
const LATEST = `select distinct on (campaign_id, coalesce(creator_id,0), coalesce(deliverable_id,0), platform, metric) campaign_id, creator_id, platform, metric, value
  from metric_entries where campaign_id = any($1::int[]) order by campaign_id, coalesce(creator_id,0), coalesce(deliverable_id,0), platform, metric, recorded_on desc`;

export interface Totals { committed_cents: number; paid_cents: number; value_cents: number | null; roi: number | null; creators: number }

/** Money in, value out. ROI stays empty until there is both a spend and a value to compare. */
export async function campaignTotals(db: Db, list: { id: number; metric_values: Record<string, number> }[]) {
  const ids = list.map((c) => c.id);
  const [money, metrics] = await Promise.all([
    db.query<{ id: number; committed: number; paid: number; creators: number }>(`select m.id,
      (select count(*)::int from campaign_creators where campaign_id = m.id and stage <> 'declined') creators,
      coalesce((select sum(agreed_price_cents) from campaign_creators where campaign_id = m.id and stage = any($2::text[])), 0)::float8 committed,
      coalesce((select sum(amount_cents) from payments where campaign_id = m.id and status = 'paid'), 0)::float8 paid from campaigns m where m.id = any($1::int[])`, [ids, COMMITTED_STAGES]),
    db.query<{ campaign_id: number; creator_id: number | null; platform: Platform; metric: string; value: number }>(`select campaign_id, creator_id, platform, metric, sum(value) as value from (${LATEST}) l group by 1,2,3,4`, [ids]),
  ]);
  return new Map(list.map((c) => {
    const m = money.find((x) => x.id === c.id)!, mine = metrics.filter((x) => x.campaign_id === c.id);
    const worth = (rows: typeof mine) => {
      const counted = rows.filter((r) => r.metric === 'revenue' || c.metric_values[r.metric]);
      return counted.length ? Math.round(counted.reduce((s, r) => s + r.value * (r.metric === 'revenue' ? 1 : c.metric_values[r.metric]), 0) * 100) : null;
    };
    const roi = (value: number | null, spend: number) => (value !== null && spend > 0 ? (value - spend) / spend : null);
    // Whichever is larger: money promised, or money already paid outside an agreed price.
    const spend = Math.max(m.committed, m.paid), value = worth(mine);
    const totals: Totals = { committed_cents: m.committed, paid_cents: m.paid, value_cents: value, roi: roi(value, spend), creators: m.creators };
    return [c.id, { totals, metrics: mine, creatorValue: (creatorId: number) => worth(mine.filter((r) => r.creator_id === creatorId)), roi }];
  }));
}

const inCampaign = async (db: Db, campaignId: number, creatorId: number) => {
  if (!(await db.query('select 1 from campaign_creators where campaign_id = $1 and creator_id = $2', [campaignId, creatorId])).length) throw new AppError('not_in_campaign', 'Add this creator to the campaign first.');
};
const projectIn = async (db: Db, campaignId: number, projectId?: number | null) => {
  if (projectId && !(await db.query('select 1 from projects where id = $1 and campaign_id = $2', [projectId, campaignId])).length) throw new AppError('bad_project', 'That project belongs to another campaign.');
};

export const campaigns = {
  'campaigns.list': action({
    description: 'List campaigns with spend and ROI. Leave out org_id to see every organization, each with its name.', scope: 'read', input: z.object({ org_id: id.optional(), status: z.enum(CAMPAIGN_STATUSES).optional() }),
    async run({ db }, i) {
      const rows = await db.query<Campaign>(`select m.*, o.name org_name from campaigns m join organizations o on o.id = m.org_id
        where ($1::int is null or m.org_id = $1) and ($2::text is null or m.status = $2) order by m.starred desc, m.id desc limit 500`, [i.org_id ?? null, i.status ?? null]);
      const t = await campaignTotals(db, rows);
      return rows.map((c) => ({ ...c, ...t.get(c.id)!.totals }));
    },
  }),
  'campaigns.get': action({
    description: 'One campaign with its creators, prices, projects, deliverables, contracts, payments, results and ROI.', scope: 'read', input: z.object({ id }),
    async run({ db, vault }, { id }) {
      const c = await getCampaign(db, id);
      const [creators, projects, deliverables, contracts, payments, activity, t] = await Promise.all([
        db.query<{ creator_id: number; name: string; avatar_url: string | null; platforms: Platform[]; max_followers: number | null; do_not_contact: boolean; has_email: boolean; project_id: number | null; stage: string; pricing_model: string; agreed_price_cents: number | null; notes: string; paid_cents: number }>(`
          select cc.creator_id, c.name, c.avatar_url, c.platforms, c.max_followers, c.do_not_contact, cc.project_id, cc.stage, cc.pricing_model, cc.agreed_price_cents, cc.notes,
            exists (select 1 from contacts where creator_id = c.id and kind = 'email') has_email,
            coalesce((select sum(amount_cents) from payments y where y.campaign_id = cc.campaign_id and y.creator_id = c.id and y.status = 'paid'), 0)::float8 paid_cents
          from campaign_creators cc join creators c on c.id = cc.creator_id where cc.campaign_id = $1 order by lower(c.name)`, [id]),
        db.query<{ id: number; name: string; status: string; starts_on: string | null; ends_on: string | null; notes: string }>('select id, name, status, starts_on, ends_on, notes from projects where campaign_id = $1 order by starts_on nulls last, id', [id]),
        db.query<{ id: number; creator_id: number | null; creator_name: string | null; project_id: number | null; platform: Platform; title: string; status: string; due_on: string | null; published_on: string | null; url: string | null; disclosure_ok: boolean }>('select d.id, d.creator_id, c.name creator_name, d.project_id, d.platform, d.title, d.status, d.due_on, d.published_on, d.url, d.disclosure_ok from deliverables d left join creators c on c.id = d.creator_id where d.campaign_id = $1 order by d.due_on nulls last, d.id', [id]),
        db.query<{ id: number; creator_id: number; creator_name: string; title: string; status: string; amount_cents: number; starts_on: string | null; ends_on: string | null; document_url: string | null; terms_enc: string | null }>('select k.id, k.creator_id, c.name creator_name, k.title, k.status, k.amount_cents, k.starts_on, k.ends_on, k.document_url, k.terms_enc from contracts k join creators c on c.id = k.creator_id where k.campaign_id = $1 order by k.id desc', [id]),
        db.query<{ id: number; creator_id: number | null; creator_name: string | null; amount_cents: number; status: 'due' | 'paid'; due_on: string | null; paid_on: string | null; note: string }>('select y.id, y.creator_id, c.name creator_name, y.amount_cents, y.status, y.due_on, y.paid_on, y.note from payments y left join creators c on c.id = y.creator_id where y.campaign_id = $1 order by y.status, y.due_on nulls last, y.id desc', [id]),
        db.query<{ id: number; text: string; created_at: string; by: string | null }>('select a.id, a.text, a.created_at, u.name "by" from activity a left join users u on u.id = a.user_id where a.campaign_id = $1 order by a.id desc limit 40', [id]),
        campaignTotals(db, [c]),
      ]);
      const x = t.get(id)!;
      const byMetric = new Map<string, { platform: Platform; metric: string; value: number }>();
      for (const m of x.metrics) { const k = `${m.platform}|${m.metric}`; const e = byMetric.get(k); if (e) e.value += m.value; else byMetric.set(k, { platform: m.platform, metric: m.metric, value: m.value }); }
      return {
        ...c, totals: x.totals, results: [...byMetric.values()], projects, deliverables, payments, activity,
        contracts: contracts.map(({ terms_enc, ...k }) => ({ ...k, terms: terms_enc ? vault.open(terms_enc, 'contract') : '' })),
        creators: creators.map((r) => { const value = x.creatorValue(r.creator_id); return { ...r, value_cents: value, roi: x.roi(value, Math.max(r.agreed_price_cents ?? 0, r.paid_cents)) }; }),
      };
    },
  }),
  'campaigns.create': action({
    description: 'Create a campaign in an organization, with the platforms and metrics it covers and the minimums creators must meet.', scope: 'write', input: CampaignEdit.extend({ org_id: id, name: campaignFields.name }),
    async run(ctx, i) {
      checkDates(i.starts_on, i.ends_on); checkPlatforms(i.platforms);
      if (!(await ctx.db.query('select 1 from organizations where id = $1', [i.org_id])).length) throw notFound('That organization');
      const f = Object.entries({ ...i, platforms: JSON.stringify(i.platforms ?? {}), criteria: JSON.stringify(i.criteria ?? {}), metric_values: JSON.stringify(i.metric_values ?? {}) }).filter(([, v]) => v !== undefined);
      const [c] = await ctx.db.query<{ id: number }>(`insert into campaigns (${f.map(([k]) => k).join(', ')}) values (${f.map((_, n) => `$${n + 1}`).join(', ')}) returning id`, f.map(([, v]) => v));
      await log(ctx, `Created campaign ${i.name}`, { org_id: i.org_id, campaign_id: c.id });
      return c;
    },
  }),
  'campaigns.update': action({
    description: 'Edit a campaign. Only the fields given change. platforms, criteria and metric_values are replaced as a whole.', scope: 'write', input: CampaignEdit.extend({ id }),
    async run(ctx, { id, ...f }) {
      const now = await getCampaign(ctx.db, id);
      checkDates(f.starts_on === undefined ? now.starts_on : f.starts_on, f.ends_on === undefined ? now.ends_on : f.ends_on); checkPlatforms(f.platforms);
      const str = (v?: object) => (v ? JSON.stringify(v) : undefined);
      const s = setClause({ ...f, platforms: str(f.platforms), criteria: str(f.criteria), metric_values: str(f.metric_values) });
      if (s.sql) await ctx.db.query(`update campaigns set ${s.sql}, updated_at = now() where id = $1`, [id, ...s.params]);
      if (f.status && f.status !== now.status) await log(ctx, `Changed ${now.name} to ${f.status}`, { org_id: now.org_id, campaign_id: id });
      return { id };
    },
  }),
  'campaigns.delete': action({
    description: 'Delete a campaign and everything in it. Creators are kept.', scope: 'write', mcp: false, input: z.object({ id }),
    async run({ db }, { id }) { await db.query('delete from campaigns where id = $1', [id]); return { ok: true }; },
  }),
  'campaigns.add_creators': action({
    description: 'Add creators to a campaign as shortlisted. They also join the campaign’s organization, with their keywords.', scope: 'write', input: z.object({ campaign_id: id, creator_ids: z.array(id).min(1).max(1000), project_id: id.nullish() }),
    async run(ctx, i) {
      const c = await getCampaign(ctx.db, i.campaign_id); await projectIn(ctx.db, c.id, i.project_id);
      const rows = await ctx.db.tx(async (t) => {
        const kws = await t.query<{ keyword_id: number }>('select distinct keyword_id from creator_keywords where creator_id = any($1::int[])', [i.creator_ids]);
        await linkOrg(t, c.org_id, { creators: i.creator_ids, keywords: kws.map((k) => k.keyword_id) });
        return t.query<{ creator_id: number }>('insert into campaign_creators (campaign_id, creator_id, project_id) select $1, unnest($2::int[]), $3 on conflict do nothing returning creator_id', [c.id, i.creator_ids, i.project_id ?? null]);
      });
      for (const r of rows.slice(0, 50)) await log(ctx, `Shortlisted for ${c.name}`, { org_id: c.org_id, campaign_id: c.id, creator_id: r.creator_id });
      return { added: rows.length, already_there: i.creator_ids.length - rows.length };
    },
  }),
  'campaigns.update_creator': action({
    description: 'Change a creator’s stage, project, agreed price or notes in a campaign.', scope: 'write',
    input: z.object({ campaign_id: id, creator_id: id, stage: z.enum(STAGES).optional(), project_id: id.nullish(), pricing_model: z.enum(PRICING_MODELS).optional(), agreed_price_cents: cents.nullish(), notes: z.string().max(5000).optional() }),
    async run(ctx, { campaign_id, creator_id, ...f }) {
      const c = await getCampaign(ctx.db, campaign_id); await inCampaign(ctx.db, campaign_id, creator_id); await projectIn(ctx.db, campaign_id, f.project_id);
      const s = setClause(f, 3);
      if (s.sql) await ctx.db.query(`update campaign_creators set ${s.sql}, updated_at = now() where campaign_id = $1 and creator_id = $2`, [campaign_id, creator_id, ...s.params]);
      const at = { org_id: c.org_id, campaign_id, creator_id };
      if (f.stage) await log(ctx, `Moved to ${f.stage} in ${c.name}`, at);
      if (f.agreed_price_cents !== undefined) await log(ctx, f.agreed_price_cents === null ? `Cleared the price in ${c.name}` : `Agreed ${money(f.agreed_price_cents, c.currency)} in ${c.name}`, at);
      return { ok: true };
    },
  }),
  'campaigns.remove_creator': action({
    description: 'Take a creator out of a campaign. Their results and payments stay on the campaign.', scope: 'write', input: z.object({ campaign_id: id, creator_id: id }),
    async run(ctx, i) {
      const c = await getCampaign(ctx.db, i.campaign_id);
      await ctx.db.query('delete from campaign_creators where campaign_id = $1 and creator_id = $2', [i.campaign_id, i.creator_id]);
      await log(ctx, `Removed from ${c.name}`, { org_id: c.org_id, campaign_id: c.id, creator_id: i.creator_id });
      return { ok: true };
    },
  }),
};
const money = (c: number, cur: string) => new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, maximumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100);

const projectFields = { name: z.string().trim().min(1, 'Enter a project name.').max(120), status: z.enum(CAMPAIGN_STATUSES).optional(), starts_on: date.optional(), ends_on: date.optional(), notes: z.string().max(5000).optional() };
const deliverableFields = { creator_id: id.nullish(), project_id: id.nullish(), platform, title: z.string().trim().min(1, 'Enter a title.').max(200), status: z.enum(DELIVERABLE_STATUSES).optional(), due_on: date.optional(), published_on: date.optional(), url: optionalUrl.optional(), disclosure_ok: z.boolean().optional().describe('The post clearly says it is sponsored') };
const contractFields = { title: z.string().trim().min(1, 'Enter a title.').max(200), status: z.enum(CONTRACT_STATUSES).optional(), amount_cents: cents.optional(), starts_on: date.optional(), ends_on: date.optional(), document_url: optionalUrl.optional(), terms: z.string().max(20_000).optional() };
const paymentFields = { creator_id: id.nullish(), amount_cents: cents.min(1, 'Enter an amount.'), status: z.enum(['due', 'paid']).optional(), due_on: date.optional(), paid_on: date.optional(), note: z.string().max(500).optional() };

/** Create, update and delete for the simple tables that hang off a campaign. */
async function insert(db: Db, table: string, fields: Record<string, unknown>) {
  const f = Object.entries(fields).filter(([, v]) => v !== undefined);
  return (await db.query<{ id: number }>(`insert into ${table} (${f.map(([k]) => k).join(', ')}) values (${f.map((_, n) => `$${n + 1}`).join(', ')}) returning id`, f.map(([, v]) => v)))[0];
}
async function update(db: Db, table: string, what: string, rid: number, fields: Record<string, unknown>) {
  const s = setClause(fields);
  const [row] = await db.query<{ campaign_id: number }>(s.sql ? `update ${table} set ${s.sql} where id = $1 returning campaign_id` : `select campaign_id from ${table} where id = $1`, [rid, ...s.params]);
  if (!row) throw notFound(what);
  return { id: rid };
}
const owner = async (db: Db, table: string, what: string, rid: number) => {
  const [r] = await db.query<{ campaign_id: number }>(`select campaign_id from ${table} where id = $1`, [rid]);
  if (!r) throw notFound(what);
  return r.campaign_id;
};
const remover = (table: string, description: string) => action({ description, scope: 'write', input: z.object({ id }), async run({ db }, { id }) { await db.query(`delete from ${table} where id = $1`, [id]); return { ok: true }; } });

export const campaignParts = {
  'projects.create': action({ description: 'Add a project inside a campaign.', scope: 'write', input: z.object({ campaign_id: id, ...projectFields }), async run({ db }, i) { await getCampaign(db, i.campaign_id); checkDates(i.starts_on, i.ends_on); return insert(db, 'projects', i); } }),
  'projects.update': action({ description: 'Edit a project.', scope: 'write', input: z.object(projectFields).partial().extend({ id }), async run({ db }, { id, ...f }) { checkDates(f.starts_on, f.ends_on); return update(db, 'projects', 'That project', id, f); } }),
  'projects.delete': remover('projects', 'Delete a project. Its creators and deliverables stay in the campaign.'),

  'deliverables.create': action({
    description: 'Add something a creator will publish, with a due date.', scope: 'write', input: z.object({ campaign_id: id, ...deliverableFields }),
    async run({ db }, i) { await getCampaign(db, i.campaign_id); if (i.creator_id) await inCampaign(db, i.campaign_id, i.creator_id); await projectIn(db, i.campaign_id, i.project_id); return insert(db, 'deliverables', i); },
  }),
  'deliverables.update': action({
    description: 'Edit a deliverable, such as marking it published with its link.', scope: 'write', input: z.object(deliverableFields).partial().extend({ id }),
    async run(ctx, { id, ...f }) {
      const cid = await owner(ctx.db, 'deliverables', 'That deliverable', id);
      if (f.creator_id) await inCampaign(ctx.db, cid, f.creator_id); await projectIn(ctx.db, cid, f.project_id);
      const [was] = await ctx.db.query<{ status: string; title: string; creator_id: number | null; published_on: string | null }>('select status, title, creator_id, published_on from deliverables where id = $1', [id]);
      const publishing = f.status === 'published' && was.status !== 'published';
      if (publishing && !f.published_on && !was.published_on) f.published_on = new Date().toISOString().slice(0, 10);
      const r = await update(ctx.db, 'deliverables', 'That deliverable', id, f);
      if (publishing) await log(ctx, `Published “${was.title}”`, { campaign_id: cid, creator_id: was.creator_id, org_id: (await getCampaign(ctx.db, cid)).org_id });
      return r;
    },
  }),
  'deliverables.delete': remover('deliverables', 'Delete a deliverable and its results.'),

  'contracts.create': action({
    description: 'Add a contract with a creator. Terms are stored encrypted.', scope: 'write', input: z.object({ campaign_id: id, creator_id: id, ...contractFields }),
    async run(ctx, { terms, ...i }) {
      const c = await getCampaign(ctx.db, i.campaign_id); await inCampaign(ctx.db, i.campaign_id, i.creator_id); checkDates(i.starts_on, i.ends_on);
      const r = await insert(ctx.db, 'contracts', { ...i, terms_enc: terms ? ctx.vault.seal(terms, 'contract') : undefined });
      await log(ctx, `Added contract “${i.title}”`, { org_id: c.org_id, campaign_id: c.id, creator_id: i.creator_id });
      return r;
    },
  }),
  'contracts.update': action({ description: 'Edit a contract.', scope: 'write', input: z.object(contractFields).partial().extend({ id }), async run({ db, vault }, { id, terms, ...f }) { checkDates(f.starts_on, f.ends_on); return update(db, 'contracts', 'That contract', id, { ...f, terms_enc: terms === undefined ? undefined : terms ? vault.seal(terms, 'contract') : null }); } }),
  'contracts.delete': remover('contracts', 'Delete a contract.'),

  'payments.create': action({
    description: 'Record a payment that is due or already paid. This only keeps a record; it does not move money.', scope: 'write', input: z.object({ campaign_id: id, ...paymentFields }),
    async run({ db }, i) { await getCampaign(db, i.campaign_id); return insert(db, 'payments', { ...i, paid_on: i.status === 'paid' ? (i.paid_on ?? new Date().toISOString().slice(0, 10)) : i.paid_on }); },
  }),
  'payments.update': action({ description: 'Edit a payment record, such as marking it paid. This does not move money.', scope: 'write', input: z.object(paymentFields).partial().extend({ id }), async run({ db }, { id, ...f }) { return update(db, 'payments', 'That payment', id, { ...f, paid_on: f.status === 'paid' ? (f.paid_on ?? new Date().toISOString().slice(0, 10)) : f.status === 'due' ? null : f.paid_on }); } }),
  'payments.delete': remover('payments', 'Delete a payment record.'),

  'metrics.record': action({
    description: 'Record results as running totals, such as views so far. Recording again on the same day replaces that day’s number.', scope: 'write',
    input: z.object({ campaign_id: id, creator_id: id.nullish(), deliverable_id: id.nullish(), recorded_on: z.iso.date().optional(), entries: z.array(z.object({ platform, metric, value: z.number().min(0).max(1e12) })).min(1).max(60) }),
    async run({ db }, i) {
      await getCampaign(db, i.campaign_id); checkPlatforms(Object.fromEntries(i.entries.map((e) => [e.platform, i.entries.filter((x) => x.platform === e.platform).map((x) => x.metric)])));
      let creatorId = i.creator_id ?? null;
      if (i.deliverable_id) {
        const [d] = await db.query<{ campaign_id: number; creator_id: number | null }>('select campaign_id, creator_id from deliverables where id = $1', [i.deliverable_id]);
        if (d?.campaign_id !== i.campaign_id) throw notFound('That deliverable');
        creatorId = d.creator_id;
      } else if (creatorId) await inCampaign(db, i.campaign_id, creatorId);
      for (const e of i.entries) await record(db, i.campaign_id, creatorId, i.deliverable_id ?? null, e.platform, e.metric, e.value, 'manual', i.recorded_on);
      return { recorded: i.entries.length };
    },
  }),
  'metrics.history': action({
    description: 'Results recorded over time for a campaign.', scope: 'read', input: z.object({ campaign_id: id }),
    run: ({ db }, i) => db.query<{ id: number; recorded_on: string; platform: Platform; metric: string; value: number; source: string; creator_name: string | null; title: string | null }>(`select e.id, e.recorded_on, e.platform, e.metric, e.value, e.source, c.name creator_name, d.title from metric_entries e
      left join creators c on c.id = e.creator_id left join deliverables d on d.id = e.deliverable_id where e.campaign_id = $1 order by e.recorded_on desc, e.id desc limit 500`, [i.campaign_id]),
  }),
  'metrics.delete': remover('metric_entries', 'Delete one recorded result.'),
  'metrics.sync': action({
    description: 'Fetch current numbers for published YouTube, DEV and GitHub links in a campaign. Other platforms are entered by hand.', scope: 'write', input: z.object({ campaign_id: id }),
    async run(ctx, i) {
      const c = await getCampaign(ctx.db, i.campaign_id);
      const rows = await ctx.db.query<{ id: number; creator_id: number | null; url: string; title: string }>(`select id, creator_id, url, title from deliverables where campaign_id = $1 and url is not null and status = 'published'`, [c.id]);
      let updated = 0; const skipped: string[] = [];
      const save = async (d: { id: number | null; creator_id: number | null }, p: Platform, vals: Record<string, unknown>) => { for (const [m, v] of Object.entries(vals)) if (v !== undefined && v !== null) await record(ctx.db, c.id, d.creator_id, d.id, p, m, Number(v), 'sync'); updated++; };

      const videos = rows.flatMap((d) => { const v = platformOf(d.url) === 'youtube' ? youtubeVideoId(d.url) : null; return v ? [{ d, v }] : []; });
      if (videos.length) {
        const yt = await secretsFor(ctx, 'youtube');
        if (!yt) skipped.push(`${videos.length} YouTube link${videos.length > 1 ? 's' : ''}: add a YouTube API key in Settings`);
        else for (let n = 0; n < videos.length; n += 50) {
          const r = await call('youtube', `https://www.googleapis.com/youtube/v3/videos?${new URLSearchParams({ part: 'statistics', id: videos.slice(n, n + 50).map((x) => x.v).join(',') })}`, { headers: { 'x-goog-api-key': yt.apiKey } });
          for (const x of videos.slice(n, n + 50)) { const s = r.items?.find((y: any) => y.id === x.v)?.statistics; if (s) await save(x.d, 'youtube', { views: s.viewCount, likes: s.likeCount, comments: s.commentCount }); else skipped.push(`${x.d.title}: the video is private or was removed`); }
        }
      }
      for (const d of rows.filter((r) => platformOf(r.url) === 'dev')) {
        const a = await call('dev', `https://dev.to/api/articles${new URL(d.url).pathname.replace(/\/$/, '')}`, { headers: { accept: 'application/vnd.forem.api-v1+json' } }).catch(gone);
        if (a) await save(d, 'dev', { likes: a.public_reactions_count, comments: a.comments_count }); else skipped.push(`${d.title}: the post was not found`);
      }
      if (c.github_repo) {
        const token = (await secretsFor(ctx, 'github'))?.apiKey;
        const r = await call('github', `https://api.github.com/repos/${c.github_repo}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'techfluencers', ...(token ? { authorization: `Bearer ${token}` } : {}) } }).catch(gone);
        if (!r) skipped.push(`${c.github_repo}: the repository was not found`);
        else {
          // Count only what was gained since tracking began, so earlier stars are not credited to the campaign.
          const key = `github_base:${c.id}:${c.github_repo}`;
          await ctx.db.query('insert into app_settings values ($1, $2) on conflict do nothing', [key, JSON.stringify({ stars: r.stargazers_count, forks: r.forks_count })]);
          const [{ value: base }] = await ctx.db.query<{ value: { stars: number; forks: number } }>('select value from app_settings where key = $1', [key]);
          await save({ id: null, creator_id: null }, 'github', { stars: Math.max(0, r.stargazers_count - base.stars), forks: Math.max(0, r.forks_count - base.forks) });
        }
      }
      const other = rows.filter((r) => !['youtube', 'dev'].includes(platformOf(r.url) ?? '')).length;
      if (other) skipped.push(`${other} link${other > 1 ? 's' : ''} on platforms without automatic results: enter those by hand`);
      return { updated, skipped };
    },
  }),
};
const gone = (e: unknown) => { if (e instanceof ProviderError && e.httpStatus === 404) return null; throw e; };

async function record(db: Db, campaignId: number, creatorId: number | null, deliverableId: number | null, p: Platform, m: string, value: number, source: string, on?: string) {
  await db.query(`insert into metric_entries (campaign_id, creator_id, deliverable_id, platform, metric, value, source, recorded_on) values ($1,$2,$3,$4,$5,$6,$7,coalesce($8::date, current_date))
    on conflict (campaign_id, coalesce(creator_id,0), coalesce(deliverable_id,0), platform, metric, recorded_on) do update set value = excluded.value, source = excluded.source`,
    [campaignId, creatorId, deliverableId, p, m, value, source, on ?? null]);
}

export const dashboard = {
  'dashboard.summary': action({
    description: 'Overview for one organization, or for all of them when org_id is left out.', scope: 'read', input: z.object({ org_id: id.optional() }),
    async run({ db }, { org_id }) {
      const o = org_id ?? null;
      const [[counts], live, due, activity] = await Promise.all([
        db.query<{ creators: number; keywords: number; campaigns: number; organizations: number }>(`select
          (select count(*)::int from ${o ? 'org_creators where org_id = $1' : 'creators where $1::int is null'}) creators, (select count(*)::int from ${o ? 'org_keywords where org_id = $1' : 'keywords where $1::int is null'}) keywords,
          (select count(*)::int from campaigns where $1::int is null or org_id = $1) campaigns, (select count(*)::int from organizations) organizations`, [o]),
        db.query<Campaign>(`select m.*, o.name org_name from campaigns m join organizations o on o.id = m.org_id where ($1::int is null or m.org_id = $1) and m.status in ('active','planning') order by (m.status = 'active') desc, m.starred desc, m.id desc limit 12`, [o]),
        db.query<{ id: number; title: string; due_on: string; platform: Platform; campaign_id: number; campaign: string; org_name: string; creator: string | null }>(`select d.id, d.title, d.due_on, d.platform, m.id campaign_id, m.name campaign, o.name org_name, c.name creator
          from deliverables d join campaigns m on m.id = d.campaign_id join organizations o on o.id = m.org_id left join creators c on c.id = d.creator_id
          where d.status <> 'published' and d.due_on is not null and m.status in ('active','planning') and ($1::int is null or m.org_id = $1) order by d.due_on limit 10`, [o]),
        db.query<{ id: number; text: string; created_at: string; creator: string | null; creator_id: number | null; org_name: string | null }>(`select a.id, a.text, a.created_at, a.creator_id, c.name creator, o.name org_name from activity a left join creators c on c.id = a.creator_id left join organizations o on o.id = a.org_id where $1::int is null or a.org_id = $1 order by a.id desc limit 12`, [o]),
      ]);
      const t = await campaignTotals(db, live);
      return { counts, campaigns: live.map((c) => ({ ...c, ...t.get(c.id)!.totals })), due, activity };
    },
  }),
};
