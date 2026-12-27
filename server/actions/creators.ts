import { z } from 'zod';
import { PLATFORM_IDS, type Platform } from '../../shared/catalog.ts';
import type { Db } from '../db.ts';
import { AppError, notFound } from '../errors.ts';
import { CONTACT_PROVIDERS, domainOf, findContacts } from '../providers/contacts.ts';
import { enrich, enricherFor, type Stats, type Target } from '../providers/enrich.ts';
import { missingKey } from '../errors.ts';
import { integration } from '../../shared/integrations.ts';
import { parseProfile } from '../providers/profile-url.ts';
import { action, log, setClause, type Ctx } from '../registry.ts';
import { creatorForProfile, emailsIn, keywordId, linkOrg, refreshCreators, saveContacts } from '../store.ts';
import { id, optionalUrl, webUrl } from './orgs.ts';

const platform = z.enum(PLATFORM_IDS);
const cents = z.number().int().min(0).max(2_000_000_000);
const currency = z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code, such as USD.');
const ids = z.array(id).min(1).max(5000);

const filters = {
  org_id: id.optional().describe('Only creators in this organization. Leave out for the master list.'),
  q: z.string().trim().max(200).optional().describe('Matches name, handle, headline, company and keywords'),
  platform: platform.optional(), keyword_id: id.optional().describe('A category also matches its niche keywords'), group_id: id.optional(),
  min_followers: z.number().int().min(0).optional(), max_followers: z.number().int().min(0).optional(),
  min_engagement: z.number().min(0).optional(), active_within_days: z.number().int().min(1).optional(), starred: z.boolean().optional(),
};
const Filters = z.object(filters);

function where(f: z.output<typeof Filters>) {
  const sql: string[] = [], params: unknown[] = [];
  const add = (s: string, v: unknown) => { params.push(v); sql.push(s.replaceAll('?', `$${params.length}`)); };
  if (f.org_id) add('exists (select 1 from org_creators x where x.org_id = ? and x.creator_id = c.id)', f.org_id);
  for (const word of (f.q ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)) add('c.search_text like ?', `%${word.replace(/[\\%_]/g, '\\$&')}%`);
  if (f.platform) add('c.platforms @> array[?]::text[]', f.platform);
  if (f.keyword_id) add('c.id in (select ck.creator_id from creator_keywords ck join keywords k on k.id = ck.keyword_id where k.id = ? or k.parent_id = ?)', f.keyword_id);
  if (f.group_id) add('exists (select 1 from group_members x where x.group_id = ? and x.creator_id = c.id)', f.group_id);
  // With a platform chosen, limits apply to that platform's profile. Otherwise to the creator's best one.
  const on = (col: string, best: string, op: string, v: unknown) => {
    if (!f.platform) return add(`c.${best} ${op} ?`, v);
    params.push(f.platform, v);
    sql.push(`exists (select 1 from creator_profiles x where x.creator_id = c.id and x.platform = $${params.length - 1} and x.${col} ${op} $${params.length})`);
  };
  if (f.min_followers !== undefined) on('followers', 'max_followers', '>=', f.min_followers);
  if (f.max_followers !== undefined) on('followers', 'max_followers', '<=', f.max_followers);
  if (f.min_engagement !== undefined) on('avg_engagement', 'best_engagement', '>=', f.min_engagement);
  if (f.active_within_days) on('last_post_at', 'last_post_at', '>=', new Date(Date.now() - f.active_within_days * 86_400_000).toISOString());
  if (f.starred) sql.push('c.starred');
  return { sql: sql.length ? `where ${sql.join(' and ')}` : '', params };
}

const SORTS = {
  followers: { expr: 'coalesce(c.max_followers, -1)', dir: 'desc', cast: 'int' }, engagement: { expr: 'coalesce(c.best_engagement, -1)', dir: 'desc', cast: 'float8' },
  newest: { expr: 'c.id', dir: 'desc', cast: 'int' }, name: { expr: 'lower(c.name)', dir: 'asc', cast: 'text' },
} as const;

export interface CreatorRow {
  id: number; name: string; headline: string; avatar_url: string | null; platforms: Platform[]; max_followers: number | null; best_engagement: number | null;
  last_post_at: string | null; starred: boolean; do_not_contact: boolean; keywords: { id: number; term: string }[]; orgs: { id: number; name: string }[];
}

export async function saveStats(ctx: Pick<Ctx, 'db' | 'vault'>, profileId: number, s: Stats, source: string) {
  const [p] = await ctx.db.query<{ creator_id: number; handle: string; platform: string }>(`
    update creator_profiles set followers = $2, avg_engagement = $3, avg_likes = $4, avg_comments = $5, avg_views = $6, posts_per_month = $7,
      last_post_at = coalesce($8, last_post_at), external_id = coalesce($9, external_id), enriched_at = now(), enrich_source = $10, enrich_error = null
    where id = $1 returning creator_id, handle, platform`,
    [profileId, s.followers ?? null, s.avgEngagement ?? null, s.avgLikes ?? null, s.avgComments ?? null, s.avgViews ?? null, s.postsPerMonth ?? null, s.lastPostAt ?? null, s.externalId ?? null, source]);
  if (!p) return;
  // Fill gaps only, so nothing a person typed is overwritten.
  const site = s.website && /^https?:\/\//.test(s.website) ? s.website : s.website ? `https://${s.website}` : null;
  await ctx.db.query(`update creators set bio = case when bio = '' then $2 else bio end, avatar_url = coalesce(avatar_url, $3), location = case when location = '' then $4 else location end,
      website = coalesce(website, $5), company = case when company = '' then $6 else company end, name = case when source = 'search' and lower(name) = lower($7) and $8 <> '' then $8 else name end where id = $1`,
    [p.creator_id, (s.bio ?? '').slice(0, 2000), s.avatarUrl && /^https:/.test(s.avatarUrl) ? s.avatarUrl : null, s.location ?? '', site && z.url().safeParse(site).success ? site : null, s.company ?? '', p.handle, s.name ?? '']);
  // An address someone puts in their public bio is there to be used.
  const mails = emailsIn(s.bio);
  if (mails.length && !ctx.vault.locked) await saveContacts(ctx.db, ctx.vault, p.creator_id, mails.map((value) => ({ kind: 'email', value, confidence: 'in public bio' })), p.platform);
  await refreshCreators(ctx.db, [p.creator_id]);
}

async function addProfiles(db: Db, creatorId: number, urls: string[]) {
  for (const u of urls) {
    const ref = parseProfile(u);
    if (!ref) throw new AppError('bad_profile', `${u} is not a profile link we recognize. Paste the address of the creator’s profile page.`);
    const [taken] = await db.query<{ creator_id: number; name: string }>('select p.creator_id, c.name from creator_profiles p join creators c on c.id = p.creator_id where platform = $1 and lower(handle) = lower($2)', [ref.platform, ref.handle]);
    if (taken && taken.creator_id !== creatorId) throw new AppError('profile_taken', `That profile already belongs to ${taken.name}.`, 409, { label: `Open ${taken.name}`, to: `/creators/${taken.creator_id}` });
    if (!taken) await db.query('insert into creator_profiles (creator_id, platform, handle, url, external_id) values ($1,$2,$3,$4,$5)', [creatorId, ref.platform, ref.handle, ref.url, ref.externalId ?? null]);
  }
}

const nameOf = async (db: Db, cid: number) => {
  const [c] = await db.query<{ name: string }>('select name from creators where id = $1', [cid]);
  if (!c) throw notFound('That creator');
  return c.name;
};

const editable = {
  name: z.string().trim().min(1, 'Enter a name.').max(120), headline: z.string().max(200).optional(), bio: z.string().max(3000).optional(), location: z.string().max(120).optional(),
  website: optionalUrl.optional(), company: z.string().max(120).optional(), notes: z.string().max(10_000).optional(),
};

/** Stops spreadsheets from running a cell that starts like a formula. */
const csvCell = (v: unknown) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s) && isNaN(Number(s))) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };

export const creators = {
  'creators.list': action({
    description: 'Search saved creators in the master list or one organization. This does not search the web; use searches.plan for that.', scope: 'read',
    input: Filters.extend({ sort: z.enum(['followers', 'engagement', 'newest', 'name']).default('followers'), cursor: z.string().max(500).optional(), limit: z.number().int().min(1).max(200).default(50) }),
    async run({ db }, { sort, cursor, limit, ...f }) {
      const w = where(f), s = SORTS[sort];
      const [{ total }] = await db.query<{ total: number }>(`select count(*)::int total from creators c ${w.sql}`, w.params);
      let page = w.sql; const params = [...w.params];
      if (cursor) {
        let v: unknown, last: unknown;
        try { [v, last] = JSON.parse(Buffer.from(cursor, 'base64url').toString()); } catch { throw new AppError('bad_cursor', 'That page link has expired. Reload the list.'); }
        params.push(v, last);
        page += `${w.sql ? ' and' : 'where'} (${s.expr}, c.id) ${s.dir === 'desc' ? '<' : '>'} ($${params.length - 1}::${s.cast}, $${params.length}::int)`;
      }
      const rows = await db.query<CreatorRow & { sort_value: unknown }>(`
        with page as materialized (select c.*, ${s.expr} sort_value from creators c ${page} order by ${s.expr} ${s.dir}, c.id ${s.dir} limit ${limit + 1})
        select c.id, c.name, c.headline, c.avatar_url, c.platforms, c.max_followers, c.best_engagement, c.last_post_at, c.starred, c.do_not_contact, c.sort_value,
          coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'term', k.term) order by k.term) from creator_keywords ck join keywords k on k.id = ck.keyword_id where ck.creator_id = c.id), '[]') keywords,
          coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) order by o.name) from org_creators oc join organizations o on o.id = oc.org_id where oc.creator_id = c.id), '[]') orgs
        from page c order by c.sort_value ${s.dir}, c.id ${s.dir}`, params);
      const more = rows.length > limit;
      const items = rows.slice(0, limit).map(({ sort_value, ...r }) => r as CreatorRow);
      const end = rows[limit - 1];
      return { items, total, next: more ? Buffer.from(JSON.stringify([end.sort_value, end.id])).toString('base64url') : null };
    },
  }),
  'creators.get': action({
    description: 'Everything about one creator: profiles, keywords with the content that matched, contacts, rates, organizations, and every campaign with its price.', scope: 'read', input: z.object({ id }),
    async run({ db, vault }, { id }) {
      const [c] = await db.query<{ id: number; name: string; headline: string; bio: string; location: string; website: string | null; avatar_url: string | null; company: string; notes: string; starred: boolean; do_not_contact: boolean; source: string; created_at: string }>(
        'select id, name, headline, bio, location, website, avatar_url, company, notes, starred, do_not_contact, source, created_at from creators where id = $1', [id]);
      if (!c) throw notFound('That creator');
      const [profiles, kws, contacts, rates, orgs, campaigns, groups, activity] = await Promise.all([
        db.query<{ id: number; platform: Platform; handle: string; url: string; followers: number | null; avg_engagement: number | null; avg_likes: number | null; avg_comments: number | null; avg_views: number | null; posts_per_month: number | null; last_post_at: string | null; enriched_at: string | null }>('select id, platform, handle, url, followers, avg_engagement, avg_likes, avg_comments, avg_views, posts_per_month, last_post_at, enriched_at from creator_profiles where creator_id = $1 order by followers desc nulls last', [id]),
        db.query<{ id: number; term: string; category: string | null; source: string; evidence_url: string | null; evidence_title: string | null }>('select k.id, k.term, p.term category, ck.source, ck.evidence_url, ck.evidence_title from creator_keywords ck join keywords k on k.id = ck.keyword_id left join keywords p on p.id = k.parent_id where ck.creator_id = $1 order by coalesce(p.term, k.term), k.term', [id]),
        db.query<{ id: number; kind: 'email' | 'phone'; value_enc: string; source: string; confidence: string | null }>('select id, kind, value_enc, source, confidence from contacts where creator_id = $1 order by kind, id', [id]),
        db.query<{ id: number; platform: Platform | null; label: string; amount_cents: number; currency: string }>('select id, platform, label, amount_cents, currency from creator_rates where creator_id = $1 order by id', [id]),
        db.query<{ id: number; name: string; added_at: string }>('select o.id, o.name, oc.added_at from org_creators oc join organizations o on o.id = oc.org_id where oc.creator_id = $1 order by lower(o.name)', [id]),
        db.query<{ id: number; name: string; status: string; org_id: number; org_name: string; project: string | null; stage: string; agreed_price_cents: number | null; pricing_model: string; currency: string; paid_cents: number; starts_on: string | null; ends_on: string | null }>(`
          select m.id, m.name, m.status, m.org_id, o.name org_name, p.name project, cc.stage, cc.agreed_price_cents, cc.pricing_model, m.currency, m.starts_on, m.ends_on,
            coalesce((select sum(amount_cents) from payments y where y.campaign_id = m.id and y.creator_id = $1 and y.status = 'paid'), 0)::float8 paid_cents
          from campaign_creators cc join campaigns m on m.id = cc.campaign_id join organizations o on o.id = m.org_id left join projects p on p.id = cc.project_id
          where cc.creator_id = $1 order by m.starts_on desc nulls last, m.id desc`, [id]),
        db.query<{ id: number; name: string }>('select g.id, g.name from group_members gm join groups g on g.id = gm.group_id where gm.creator_id = $1 order by lower(g.name)', [id]),
        db.query<{ id: number; text: string; created_at: string; by: string | null }>('select a.id, a.text, a.created_at, u.name "by" from activity a left join users u on u.id = a.user_id where a.creator_id = $1 order by a.id desc limit 50', [id]),
      ]);
      return { ...c, profiles, keywords: kws, rates, orgs, campaigns, groups, activity, contacts: contacts.map(({ value_enc, ...x }) => ({ ...x, value: vault.open(value_enc, 'contact') })) };
    },
  }),
  'creators.create': action({
    description: 'Add a creator by hand. Give at least a name; add profile links so their numbers can be fetched.', scope: 'write',
    input: z.object({ ...editable, profile_urls: z.array(webUrl).max(12).default([]), email: z.email().optional(), keywords: z.array(z.string().trim().min(1).max(60)).max(30).default([]), org_id: id.optional() }),
    async run(ctx, i) {
      const cid = await ctx.db.tx(async (t) => {
        const [c] = await t.query<{ id: number }>('insert into creators (name, headline, bio, location, website, company, notes) values ($1,$2,$3,$4,$5,$6,$7) returning id', [i.name, i.headline ?? '', i.bio ?? '', i.location ?? '', i.website ?? null, i.company ?? '', i.notes ?? '']);
        await addProfiles(t, c.id, i.profile_urls);
        for (const k of i.keywords) await t.query('insert into creator_keywords (creator_id, keyword_id) values ($1,$2) on conflict do nothing', [c.id, await keywordId(t, k)]);
        if (i.org_id) await linkOrg(t, i.org_id, { creators: [c.id] });
        if (i.email) await saveContacts(t, ctx.vault, c.id, [{ kind: 'email', value: i.email }], 'manual');
        await refreshCreators(t, [c.id]);
        return c.id;
      });
      await log(ctx, `Added ${i.name}`, { creator_id: cid, org_id: i.org_id });
      return { id: cid };
    },
  }),
  'creators.update': action({
    description: 'Edit a creator, star them, or mark them as do not contact.', scope: 'write',
    input: z.object({ ...editable, starred: z.boolean(), do_not_contact: z.boolean() }).partial().extend({ id }),
    async run(ctx, { id, ...f }) {
      const s = setClause(f);
      if (s.sql && !(await ctx.db.query(`update creators set ${s.sql} where id = $1 returning id`, [id, ...s.params])).length) throw notFound('That creator');
      await refreshCreators(ctx.db, [id]);
      if (f.do_not_contact !== undefined) await log(ctx, f.do_not_contact ? 'Marked as do not contact' : 'Can be contacted again', { creator_id: id });
      return { id };
    },
  }),
  'creators.delete': action({
    description: 'Delete creators everywhere, including their campaign history.', scope: 'write', mcp: false, input: z.object({ ids }),
    async run({ db }, { ids }) { return { deleted: (await db.query('delete from creators where id = any($1::int[]) returning id', [ids])).length }; },
  }),
  'creators.merge': action({
    description: 'Combine two records of the same person. Everything moves to keep_id and the other record is removed. This cannot be undone.', scope: 'write', input: z.object({ keep_id: id, remove_id: id }),
    async run(ctx, { keep_id, remove_id }) {
      if (keep_id === remove_id) throw new AppError('same', 'Choose two different creators.');
      const removed = await nameOf(ctx.db, remove_id); await nameOf(ctx.db, keep_id);
      const clash = await ctx.db.query<{ name: string }>('select m.name from campaign_creators a join campaign_creators b on a.campaign_id = b.campaign_id join campaigns m on m.id = a.campaign_id where a.creator_id = $1 and b.creator_id = $2', [keep_id, remove_id]);
      if (clash.length) throw new AppError('both_in_campaign', `Both are in ${clash.map((c) => c.name).join(', ')}. Remove one from the campaign first so no price is lost.`, 409);
      await ctx.db.tx(async (t) => {
        for (const table of ['creator_profiles', 'creator_rates', 'campaign_creators', 'contracts', 'deliverables', 'payments', 'messages', 'activity'])
          await t.query(`update ${table} set creator_id = $1 where creator_id = $2`, [keep_id, remove_id]);
        await t.query('update metric_entries set creator_id = $1 where creator_id = $2', [keep_id, remove_id]);
        for (const [table, other] of [['creator_keywords', 'keyword_id'], ['org_creators', 'org_id'], ['group_members', 'group_id'], ['contacts', 'value_hash']])
          await t.query(`update ${table} a set creator_id = $1 where creator_id = $2 and not exists (select 1 from ${table} b where b.creator_id = $1 and b.${other} = a.${other})`, [keep_id, remove_id]);
        await t.query(`update creators k set bio = coalesce(nullif(k.bio,''), r.bio), headline = coalesce(nullif(k.headline,''), r.headline), company = coalesce(nullif(k.company,''), r.company), location = coalesce(nullif(k.location,''), r.location),
          website = coalesce(k.website, r.website), avatar_url = coalesce(k.avatar_url, r.avatar_url), notes = concat_ws(E'\\n\\n', nullif(k.notes,''), nullif(r.notes,'')), do_not_contact = k.do_not_contact or r.do_not_contact from creators r where k.id = $1 and r.id = $2`, [keep_id, remove_id]);
        await t.query('delete from creators where id = $1', [remove_id]);
        await refreshCreators(t, [keep_id]);
      });
      await log(ctx, `Merged with ${removed}`, { creator_id: keep_id });
      return { id: keep_id };
    },
  }),
  'creators.add_profile': action({
    description: 'Add a profile on another platform to a creator.', scope: 'write', input: z.object({ creator_id: id, url: webUrl }),
    async run({ db }, i) { await nameOf(db, i.creator_id); await addProfiles(db, i.creator_id, [i.url]); await refreshCreators(db, [i.creator_id]); return { id: i.creator_id }; },
  }),
  'creators.remove_profile': action({
    description: 'Remove a platform profile from a creator.', scope: 'write', input: z.object({ profile_id: id }),
    async run({ db }, i) { const [p] = await db.query<{ creator_id: number }>('delete from creator_profiles where id = $1 returning creator_id', [i.profile_id]); if (p) await refreshCreators(db, [p.creator_id]); return { ok: true }; },
  }),
  'creators.set_keywords': action({
    description: 'Add or remove keywords on creators. New keywords join the master list.', scope: 'write',
    input: z.object({ creator_ids: ids, add: z.array(z.string().trim().min(1).max(60)).max(30).default([]), remove_ids: z.array(id).default([]) }),
    async run({ db }, i) {
      const added: number[] = [];
      for (const k of i.add) {
        const kid = await keywordId(db, k); added.push(kid);
        await db.query('insert into creator_keywords (creator_id, keyword_id) select unnest($1::int[]), $2 on conflict do nothing', [i.creator_ids, kid]);
      }
      if (i.remove_ids.length) await db.query('delete from creator_keywords where creator_id = any($1::int[]) and keyword_id = any($2::int[])', [i.creator_ids, i.remove_ids]);
      // An organization that has these creators gets their new keywords too.
      if (added.length) await db.query('insert into org_keywords (org_id, keyword_id) select distinct oc.org_id, k from org_creators oc, unnest($2::int[]) k where oc.creator_id = any($1::int[]) on conflict do nothing', [i.creator_ids, added]);
      await refreshCreators(db, i.creator_ids);
      return { ok: true };
    },
  }),
  'creators.set_orgs': action({
    description: 'Add creators to an organization, or take them out of it. Their keywords are added to the organization too.', scope: 'write', input: z.object({ creator_ids: ids, org_id: id, member: z.boolean() }),
    async run(ctx, i) {
      const { db } = ctx;
      if (i.member) {
        await linkOrg(db, i.org_id, { creators: i.creator_ids, keywords: (await db.query<{ keyword_id: number }>('select distinct keyword_id from creator_keywords where creator_id = any($1::int[])', [i.creator_ids])).map((r) => r.keyword_id) });
      } else {
        const busy = await db.query<{ name: string }>('select distinct c.name from campaign_creators cc join campaigns m on m.id = cc.campaign_id join creators c on c.id = cc.creator_id where m.org_id = $1 and cc.creator_id = any($2::int[]) limit 5', [i.org_id, i.creator_ids]);
        if (busy.length) throw new AppError('in_campaign', `${busy.map((b) => b.name).join(', ')} ${busy.length > 1 ? 'are' : 'is'} in a campaign for this organization. Remove them from the campaign first.`, 409);
        await db.query('delete from org_creators where org_id = $1 and creator_id = any($2::int[])', [i.org_id, i.creator_ids]);
      }
      if (i.creator_ids.length === 1) await log(ctx, i.member ? 'Added to organization' : 'Removed from organization', { creator_id: i.creator_ids[0], org_id: i.org_id });
      return { ok: true };
    },
  }),
  'creators.add_contact': action({
    description: 'Save an email address or phone number. It is stored encrypted.', scope: 'write', input: z.object({ creator_id: id, kind: z.enum(['email', 'phone']), value: z.string().trim().min(3).max(320) }),
    async run({ db, vault }, i) {
      if (i.kind === 'email' && !z.email().safeParse(i.value).success) throw new AppError('bad_email', 'That email address does not look right.');
      await nameOf(db, i.creator_id);
      return { added: await saveContacts(db, vault, i.creator_id, [i], 'manual') };
    },
  }),
  'creators.remove_contact': action({
    description: 'Delete a saved email address or phone number.', scope: 'write', input: z.object({ contact_id: id }),
    async run({ db }, i) { await db.query('delete from contacts where id = $1', [i.contact_id]); return { ok: true }; },
  }),
  'creators.find_contacts': action({
    description: 'Look up a creator’s email with Apollo, RocketReach or Hunter. This can use credits on your account with them.', scope: 'write', input: z.object({ creator_id: id, provider: z.enum(CONTACT_PROVIDERS).optional() }),
    async run(ctx, i) {
      const [c] = await ctx.db.query<{ name: string; website: string | null; company: string; linkedin: string | null }>(`select name, website, company, (select url from creator_profiles where creator_id = c.id and platform = 'linkedin' and handle not like 'company/%' limit 1) linkedin from creators c where id = $1`, [i.creator_id]);
      if (!c) throw notFound('That creator');
      const r = await findContacts(ctx, { name: c.name, linkedinUrl: c.linkedin ?? undefined, domain: domainOf(c.website), company: c.company || undefined }, i.provider).catch(async (e) => {
        if (e instanceof AppError && e.code === 'opted_out') await ctx.db.query('update creators set do_not_contact = true where id = $1', [i.creator_id]);
        throw e;
      });
      const added = await saveContacts(ctx.db, ctx.vault, i.creator_id, r.found, r.source);
      if (added) await log(ctx, `Found ${added} contact detail${added > 1 ? 's' : ''} with ${integration(r.source)?.label}`, { creator_id: i.creator_id });
      return { added, found: r.found.length, tried: r.tried };
    },
  }),
  'creators.refresh': action({
    description: 'Fetch current followers and engagement for one profile. LinkedIn, X and Instagram can take a few minutes: pass the returned state back to check again.', scope: 'write',
    input: z.object({ profile_id: id, state: z.object({ snapshots: z.record(z.string(), z.string().regex(/^[\w-]+$/)).optional(), since: z.number().optional() }).default({}) }),
    async run(ctx, i) {
      const [p] = await ctx.db.query<Target & { platform: Platform }>('select p.id, p.platform, p.handle, p.url, p.external_id, c.name from creator_profiles p join creators c on c.id = p.creator_id where p.id = $1', [i.profile_id]);
      if (!p) throw notFound('That profile');
      const e = await enricherFor(ctx, p.platform);
      if (e && 'missing' in e) throw missingKey(e.missing, integration(e.missing)!.label, 'Reading this profile');
      const r = await enrich(ctx, p.platform, [p], i.state);
      if (r.state) return { done: false as const, state: r.state };
      const s = r.stats?.get(p.id);
      if (!s) throw new AppError('no_data', `No public data was found for ${p.handle}. Check that the link is right.`);
      await saveStats(ctx, p.id, s, r.source);
      return { done: true as const };
    },
  }),
  'creators.set_rate': action({
    description: 'Save what a creator usually charges, such as “Sponsored video”.', scope: 'write', input: z.object({ creator_id: id, platform: platform.nullish(), label: z.string().trim().min(1).max(80), amount_cents: cents, currency: currency.default('USD') }),
    async run({ db }, i) { return (await db.query<{ id: number }>('insert into creator_rates (creator_id, platform, label, amount_cents, currency) values ($1,$2,$3,$4,$5) returning id', [i.creator_id, i.platform ?? null, i.label, i.amount_cents, i.currency]))[0]; },
  }),
  'creators.remove_rate': action({
    description: 'Delete a saved rate.', scope: 'write', input: z.object({ id }),
    async run({ db }, { id }) { await db.query('delete from creator_rates where id = $1', [id]); return { ok: true }; },
  }),
  'creators.import': action({
    description: 'Import creators from rows with name, profile links, email, company and keywords. Creators already saved are matched by profile link.', scope: 'write',
    input: z.object({ org_id: id.optional(), rows: z.array(z.object({ name: z.string().max(120), profile_urls: z.array(z.string().max(2000)).max(12).default([]), email: z.string().max(320).optional(), company: z.string().max(120).optional(), keywords: z.array(z.string().max(60)).max(30).default([]) })).min(1).max(2000) }),
    async run(ctx, i) {
      let added = 0, matched = 0; const problems: string[] = [], touched: number[] = [];
      for (const [n, r] of i.rows.entries()) {
        const refs = r.profile_urls.map((u) => parseProfile(u.includes('://') ? u : `https://${u}`)).filter((x) => x !== null);
        if (!r.name.trim() && !refs.length) { problems.push(`Row ${n + 1}: no name or profile link`); continue; }
        let cid: number | undefined;
        for (const ref of refs) cid ??= (await ctx.db.query<{ creator_id: number }>('select creator_id from creator_profiles where platform = $1 and lower(handle) = lower($2)', [ref.platform, ref.handle]))[0]?.creator_id;
        if (cid) matched++;
        else { cid = (await ctx.db.query<{ id: number }>(`insert into creators (name, company, source) values ($1,$2,'import') returning id`, [r.name.trim() || refs[0].handle, r.company ?? '']))[0].id; added++; }
        for (const ref of refs) await ctx.db.query('insert into creator_profiles (creator_id, platform, handle, url, external_id) values ($1,$2,$3,$4,$5) on conflict do nothing', [cid, ref.platform, ref.handle, ref.url, ref.externalId ?? null]);
        const kids: number[] = []; for (const k of r.keywords.filter((x) => x.trim())) kids.push(await keywordId(ctx.db, k));
        if (kids.length) await ctx.db.query('insert into creator_keywords (creator_id, keyword_id) select $1, unnest($2::int[]) on conflict do nothing', [cid, kids]);
        if (r.email) { if (z.email().safeParse(r.email.trim()).success) await saveContacts(ctx.db, ctx.vault, cid, [{ kind: 'email', value: r.email }], 'import'); else problems.push(`Row ${n + 1}: “${r.email}” is not an email address`); }
        if (i.org_id) await linkOrg(ctx.db, i.org_id, { creators: [cid], keywords: kids });
        touched.push(cid);
      }
      await refreshCreators(ctx.db, touched);
      return { added, matched, problems: problems.slice(0, 50) };
    },
  }),
  'creators.export': action({
    description: 'Export the filtered creators as CSV text.', scope: 'read', mcp: false, input: Filters.extend({ contacts: z.boolean().default(false) }),
    async run({ db, vault }, { contacts, ...f }) {
      const w = where(f);
      const rows = await db.query(`select c.id, c.name, c.company, c.location, c.website, c.max_followers, c.best_engagement, c.last_post_at,
        (select string_agg(url, ' ') from creator_profiles where creator_id = c.id) profiles,
        (select string_agg(k.term, '; ' order by k.term) from creator_keywords ck join keywords k on k.id = ck.keyword_id where ck.creator_id = c.id) keywords,
        ${contacts ? `(select jsonb_agg(value_enc) from contacts where creator_id = c.id and kind = 'email')` : 'null'} mails from creators c ${w.sql} order by coalesce(c.max_followers,-1) desc, c.id desc limit 50000`, w.params);
      const head = ['name', 'company', 'location', 'website', 'followers', 'avg_engagement', 'last_post', 'profiles', 'keywords', ...(contacts ? ['email'] : [])];
      const lines = rows.map((r: any) => [r.name, r.company, r.location, r.website, r.max_followers, r.best_engagement, r.last_post_at, r.profiles, r.keywords, ...(contacts ? [(r.mails ?? []).map((m: string) => vault.open(m, 'contact')).join(' ')] : [])].map(csvCell).join(','));
      return { csv: [head.join(','), ...lines].join('\n'), count: rows.length };
    },
  }),
};

export const groups = {
  'groups.list': action({
    description: 'List creator groups. Groups can be emailed together.', scope: 'read', input: z.object({ org_id: id.optional() }),
    run: ({ db }, i) => db.query<{ id: number; name: string; org_id: number | null; org_name: string | null; members: number }>(`select g.id, g.name, g.org_id, o.name org_name, (select count(*)::int from group_members where group_id = g.id) members from groups g left join organizations o on o.id = g.org_id ${i.org_id ? 'where g.org_id = $1 or g.org_id is null' : ''} order by lower(g.name)`, i.org_id ? [i.org_id] : []),
  }),
  'groups.create': action({
    description: 'Create a group, optionally with creators in it.', scope: 'write', input: z.object({ name: z.string().trim().min(1, 'Enter a name.').max(80), org_id: id.nullish(), creator_ids: z.array(id).default([]) }),
    async run({ db }, i) {
      const [g] = await db.query<{ id: number }>('insert into groups (name, org_id) values ($1,$2) returning id', [i.name, i.org_id ?? null]);
      if (i.creator_ids.length) await db.query('insert into group_members select $1, unnest($2::int[]) on conflict do nothing', [g.id, i.creator_ids]);
      return g;
    },
  }),
  'groups.set_members': action({
    description: 'Add creators to a group or remove them.', scope: 'write', input: z.object({ group_id: id, creator_ids: ids, member: z.boolean() }),
    async run({ db }, i) {
      await db.query(i.member ? 'insert into group_members select $1, unnest($2::int[]) on conflict do nothing' : 'delete from group_members where group_id = $1 and creator_id = any($2::int[])', [i.group_id, i.creator_ids]);
      return { ok: true };
    },
  }),
  'groups.delete': action({
    description: 'Delete a group. Its creators are kept.', scope: 'write', input: z.object({ id }),
    async run({ db }, { id }) { await db.query('delete from groups where id = $1', [id]); return { ok: true }; },
  }),
};
