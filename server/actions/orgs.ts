import { z } from 'zod';
import { KEYWORD_MAX } from '../../shared/catalog.ts';
import { AppError, notFound } from '../errors.ts';
import { isWebUrl } from '../providers/profile-url.ts';
import { action, log, setClause } from '../registry.ts';
import { keywordId, linkOrg, refreshCreators } from '../store.ts';

export const id = z.number().int().positive();
export const webUrl = z.string().trim().max(2000).refine(isWebUrl, 'Enter a full web address starting with https://');
export const optionalUrl = z.union([webUrl, z.literal('').transform(() => null), z.null()]);
export const date = z.union([z.iso.date(), z.literal('').transform(() => null), z.null()]);

const orgFields = { name: z.string().trim().min(1, 'Enter a name.').max(120), website: optionalUrl.optional(), notes: z.string().max(5000).optional() };

export const orgs = {
  'orgs.list': action({
    description: 'List organizations with counts of creators, keywords and campaigns.', scope: 'read', input: z.object({}),
    run: ({ db }) => db.query<{ id: number; name: string; website: string | null; is_sample: boolean; creators: number; keywords: number; campaigns: number; active_campaigns: number }>(`
      select o.id, o.name, o.website, o.is_sample,
        (select count(*)::int from org_creators where org_id = o.id) creators,
        (select count(*)::int from org_keywords where org_id = o.id) keywords,
        (select count(*)::int from campaigns where org_id = o.id) campaigns,
        (select count(*)::int from campaigns where org_id = o.id and status = 'active') active_campaigns
      from organizations o order by lower(o.name)`),
  }),
  'orgs.create': action({
    description: 'Create an organization. Campaigns and projects belong to one organization.', scope: 'write', input: z.object(orgFields),
    async run(ctx, i) {
      const [o] = await ctx.db.query<{ id: number }>('insert into organizations (name, website, notes) values ($1,$2,$3) on conflict do nothing returning id', [i.name, i.website ?? null, i.notes ?? '']);
      if (!o) throw new AppError('duplicate', `There is already an organization called ${i.name}.`, 409);
      await log(ctx, `Created organization ${i.name}`, { org_id: o.id });
      return o;
    },
  }),
  'orgs.update': action({
    description: 'Rename or edit an organization.', scope: 'write', input: z.object({ id, ...orgFields }).partial().required({ id: true }),
    async run({ db }, { id, ...f }) {
      const s = setClause(f);
      if (s.sql && !(await db.query(`update organizations set ${s.sql} where id = $1 returning id`, [id, ...s.params])).length) throw notFound('That organization');
      return { id };
    },
  }),
  'orgs.delete': action({
    description: 'Delete an organization with its campaigns, projects and history. Creators and keywords stay in the master lists.', scope: 'write', input: z.object({ id }), mcp: false,
    async run({ db }, { id }) {
      if (!(await db.query('delete from organizations where id = $1 returning id', [id])).length) throw notFound('That organization');
      return { id };
    },
  }),
};

const term = z.string().trim().min(1, 'Enter a keyword.').max(KEYWORD_MAX, `Keep keywords under ${KEYWORD_MAX} characters.`);
const affected = `select creator_id from creator_keywords ck join keywords k on k.id = ck.keyword_id where k.id = $1 or k.parent_id = $1`;

export const keywords = {
  'keywords.list': action({
    description: 'List keywords as categories with their niche keywords, and how many creators each has. Pass org_id for one organization, or leave it out for the master list.',
    scope: 'read', input: z.object({ org_id: id.optional() }),
    async run({ db }, { org_id }) {
      type Row = { id: number; term: string; parent_id: number | null; creators: number };
      const rows = await db.query<Row>(`
        select k.id, k.term, k.parent_id, coalesce(n.c, 0)::int creators from keywords k
        left join (select keyword_id, count(*) c from creator_keywords ck
          ${org_id ? 'where exists (select 1 from org_creators oc where oc.org_id = $1 and oc.creator_id = ck.creator_id)' : ''} group by 1) n on n.keyword_id = k.id
        ${org_id ? 'where exists (select 1 from org_keywords ok where ok.org_id = $1 and ok.keyword_id = k.id)' : ''}
        order by lower(k.term)`, org_id ? [org_id] : []);
      const ids = new Set(rows.map((r) => r.id));
      const top = rows.filter((r) => !r.parent_id || !ids.has(r.parent_id));
      return top.map((c) => ({ ...c, niches: rows.filter((r) => r.parent_id === c.id) }));
    },
  }),
  'keywords.create': action({
    description: 'Add a keyword to the master list. Set category to file it under a category keyword, which is created if new. Set org_id to add it to an organization too.',
    scope: 'write', input: z.object({ term, category: term.nullish(), org_id: id.nullish() }),
    async run({ db }, i) {
      const kid = await keywordId(db, i.term, i.category);
      if (i.org_id) await linkOrg(db, i.org_id, { keywords: [kid] });
      return { id: kid };
    },
  }),
  'keywords.update': action({
    description: 'Rename a keyword, or move it under a category. parent_id null makes it a category.', scope: 'write',
    input: z.object({ id, term: term.optional(), parent_id: id.nullish() }),
    async run({ db }, i) {
      if (i.parent_id) {
        const [p] = await db.query<{ parent_id: number | null }>('select parent_id from keywords where id = $1', [i.parent_id]);
        if (!p) throw notFound('That category');
        if (p.parent_id || i.parent_id === i.id) throw new AppError('bad_parent', 'Choose a category, not a niche keyword.');
        if ((await db.query('select 1 from keywords where parent_id = $1 limit 1', [i.id])).length) throw new AppError('has_niches', 'This category has niche keywords. Move them first.');
      }
      if (i.term && (await db.query('select 1 from keywords where lower(term) = lower($1) and id <> $2', [i.term, i.id])).length) throw new AppError('duplicate', `“${i.term}” is already in the list.`, 409);
      const s = setClause({ term: i.term, parent_id: i.parent_id });
      if (s.sql && !(await db.query(`update keywords set ${s.sql} where id = $1 returning id`, [i.id, ...s.params])).length) throw notFound('That keyword');
      if (i.parent_id) await db.query('insert into org_keywords (org_id, keyword_id) select org_id, $2 from org_keywords where keyword_id = $1 on conflict do nothing', [i.id, i.parent_id]);
      await refreshCreators(db, (await db.query<{ creator_id: number }>(affected, [i.id])).map((r) => r.creator_id));
      return { id: i.id };
    },
  }),
  'keywords.remove': action({
    description: 'Remove a keyword. With org_id it only leaves that organization. Without org_id it is deleted everywhere.', scope: 'write', mcp: false,
    input: z.object({ id, org_id: id.optional() }),
    async run({ db }, i) {
      if (i.org_id) { await db.query('delete from org_keywords where org_id = $1 and (keyword_id = $2 or keyword_id in (select id from keywords where parent_id = $2))', [i.org_id, i.id]); return { id: i.id }; }
      const creators = (await db.query<{ creator_id: number }>(affected, [i.id])).map((r) => r.creator_id);
      await db.query('delete from keywords where id = $1', [i.id]);
      await refreshCreators(db, creators);
      return { id: i.id };
    },
  }),
};
