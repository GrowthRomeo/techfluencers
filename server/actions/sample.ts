import { z } from 'zod';
import { action, type Ctx } from '../registry.ts';
import { keywordId, linkOrg, refreshCreators } from '../store.ts';
import { AppError } from '../errors.ts';

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Invented people and numbers, for looking around before connecting anything. */
const PEOPLE: [string, string, string[], [string, string, number | null, number | null, number | null, number | null][]][] = [
  ['Maya Lindqvist', 'Builds agents on camera', ['ai agents tutorial', 'langgraph'], [['youtube', 'sample-maya', 84200, 3120, 6, 3], ['x', 'sample_maya', 21800, 214, 40, 1]]],
  ['Tomasz Wren', 'Backend engineer who writes about databases', ['postgres performance', 'vector database'], [['dev', 'sample-tomasz', null, 146, 4, 5], ['linkedin', 'sample-tomasz', 15400, 390, 9, 2]]],
  ['Ifeoma Castellan', 'Teaches Kubernetes to app developers', ['kubernetes tutorial', 'platform engineering'], [['youtube', 'sample-ifeoma', 131000, 4075, 4, 9]]],
  ['Ravi Holloway', 'MCP servers, tools and evals', ['build mcp server', 'ai agents tutorial', 'llm evals'], [['x', 'sample_ravi', 48900, 805, 55, 0], ['linkedin', 'sample-ravi', 27100, 610, 12, 4]]],
  ['Greta Okonjo', 'Frontend performance deep dives', ['react performance', 'web vitals'], [['youtube', 'sample-greta', 39600, 1510, 3, 12], ['dev', 'sample-greta', null, 212, 2, 20]]],
  ['Dmitri Salazar', 'Weekly DevOps newsletter', ['platform engineering', 'terraform'], [['linkedin', 'sample-dmitri', 62300, 940, 16, 1]]],
  ['Noor Whitfield', 'Rust and systems programming', ['rust async', 'wasm'], [['youtube', 'sample-noor', 17700, 880, 2, 31], ['github', 'sample-noor', 5300, null, null, null]]],
  ['Caleb Ferreira', 'API design and developer experience', ['api design', 'developer experience'], [['hackernoon', 'sample-caleb', null, null, 2, 18], ['linkedin', 'sample-caleb', 8900, 175, 6, 6]]],
  ['Hana Voss', 'LLM apps in production', ['llm evals', 'rag tutorial'], [['x', 'sample_hana', 73400, 1260, 48, 0], ['youtube', 'sample-hana', 22100, 990, 2, 8]]],
  ['Owen Adeyemi', 'Security for web developers', ['appsec', 'oauth'], [['youtube', 'sample-owen', 56800, 2240, 5, 5], ['instagram', 'sample.owen', 12400, 530, 11, 2]]],
];
const CATEGORY: Record<string, string> = { 'ai agents tutorial': 'agents', langgraph: 'agents', 'build mcp server': 'agents', 'llm evals': 'agents', 'rag tutorial': 'agents', 'postgres performance': 'databases', 'vector database': 'databases', 'kubernetes tutorial': 'infrastructure', 'platform engineering': 'infrastructure', terraform: 'infrastructure', 'react performance': 'frontend', 'web vitals': 'frontend', wasm: 'frontend', 'rust async': 'languages', 'api design': 'dev experience', 'developer experience': 'dev experience', appsec: 'security', oauth: 'security' };

async function load(ctx: Ctx) {
  if ((await ctx.db.query('select 1 from organizations where is_sample')).length) throw new AppError('loaded', 'The sample data is already loaded.', 409);
  return ctx.db.tx(async (t) => {
    const one = async (sql: string, p: unknown[]) => (await t.query<{ id: number }>(sql, p))[0].id;
    const org = await one(`insert into organizations (name, website, is_sample) values ('Northwind Devtools (sample)', 'https://example.com', true) returning id`, []);
    const org2 = await one(`insert into organizations (name, website, is_sample) values ('Larkspur Cloud (sample)', 'https://example.org', true) returning id`, []);
    const ids: number[] = [];
    for (const [name, headline, kws, profiles] of PEOPLE) {
      const c = await one(`insert into creators (name, headline, source) values ($1,$2,'sample') returning id`, [name, headline]); ids.push(c);
      for (const [platform, handle, followers, eng, perMonth, ago] of profiles)
        await t.query(`insert into creator_profiles (creator_id, platform, handle, url, followers, avg_engagement, avg_likes, avg_comments, posts_per_month, last_post_at, enriched_at, enrich_source) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now(), 'sample')`,
          [c, platform, handle, `https://example.com/${handle}`, followers, eng, eng && Math.round(eng * 0.9), eng && Math.round(eng * 0.1), perMonth, ago === null ? null : new Date(Date.now() - ago * 86_400_000).toISOString()]);
      const kids: number[] = []; for (const k of kws) kids.push(await keywordId(t, k, CATEGORY[k]));
      await t.query('insert into creator_keywords (creator_id, keyword_id) select $1, unnest($2::int[])', [c, kids]);
      await linkOrg(t, ids.length % 4 === 0 ? org2 : org, { creators: [c], keywords: kids });
    }
    await refreshCreators(t, ids);
    const camp = async (o: number, name: string, status: string, from: number, to: number, platforms: object, values: object, budget: number) =>
      one(`insert into campaigns (org_id, name, goal, expectations, status, starts_on, ends_on, budget_cents, platforms, criteria, metric_values, landing_url) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'https://example.com/start') returning id`,
        [o, name, 'Get developers to try the new SDK', 'One hands-on tutorial each, with the link in the first line and a clear sponsorship note.', status, day(from), day(to), budget, JSON.stringify(platforms), JSON.stringify({ youtube: { minFollowers: 15000, minEngagement: 500 }, x: { minFollowers: 10000 }, linkedin: { minFollowers: 8000 } }), JSON.stringify(values)]);
    const c1 = await camp(org, 'Agent SDK launch', 'active', -24, 36, { youtube: ['views', 'likes', 'comments'], x: ['impressions', 'likes', 'reposts'], linkedin: ['impressions', 'likes'], website: ['clicks', 'signups'], github: ['stars'] }, { signups: 45 }, 2_400_000);
    const c2 = await camp(org, 'Docs refresh tutorials', 'planning', 14, 70, { dev: ['likes', 'comments'], youtube: ['views'] }, {}, 800_000);
    const c3 = await camp(org2, 'Platform week', 'active', -10, 20, { linkedin: ['impressions', 'likes'], youtube: ['views'] }, { signups: 60 }, 1_200_000);
    const p1 = await one(`insert into projects (campaign_id, name, status, starts_on, ends_on) values ($1,'Launch week','active',$2,$3) returning id`, [c1, day(-24), day(-10)]);
    await t.query(`insert into projects (campaign_id, name, status, starts_on, ends_on) values ($1,'Follow-up tutorials','planning',$2,$3)`, [c1, day(5), day(36)]);
    const join = (c: number, i: number, stage: string, price: number | null, p: number | null = null) => t.query('insert into campaign_creators (campaign_id, creator_id, stage, agreed_price_cents, project_id) values ($1,$2,$3,$4,$5)', [c, ids[i], stage, price, p]);
    await join(c1, 0, 'completed', 450_000, p1); await join(c1, 4, 'active', 280_000, p1); await join(c1, 8, 'contracted', 320_000); await join(c1, 1, 'negotiating', null); await join(c1, 5, 'shortlisted', null); await join(c1, 9, 'contacted', null);
    await join(c2, 1, 'shortlisted', null); await join(c3, 3, 'active', 350_000); await join(c3, 7, 'contacted', null);
    await linkOrg(t, org2, { creators: [ids[3], ids[7]] });
    const del = (c: number, i: number, platform: string, title: string, status: string, due: number, pub: number | null = null) => one('insert into deliverables (campaign_id, creator_id, platform, title, status, due_on, published_on, url, disclosure_ok) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id', [c, ids[i], platform, title, status, day(due), pub === null ? null : day(pub), pub === null ? null : 'https://example.com/post', pub !== null]);
    const d1 = await del(c1, 0, 'youtube', 'Build an agent in 20 minutes', 'published', -15, -14), d2 = await del(c1, 0, 'x', 'Launch thread', 'published', -14, -14);
    await del(c1, 4, 'youtube', 'Streaming UI for agents', 'in_review', 3); await del(c1, 8, 'x', 'Evals walkthrough thread', 'planned', 9); await del(c3, 3, 'linkedin', 'Platform week recap', 'in_progress', -2);
    const metric = (c: number, i: number | null, d: number | null, p: string, m: string, v: number, ago: number) => t.query(`insert into metric_entries (campaign_id, creator_id, deliverable_id, platform, metric, value, recorded_on, source) values ($1,$2,$3,$4,$5,$6,$7,'sample')`, [c, i === null ? null : ids[i], d, p, m, v, day(-ago)]);
    for (const [ago, v, l, k] of [[12, 9200, 510, 48], [8, 21400, 1180, 96], [1, 38600, 2050, 171]]) { await metric(c1, 0, d1, 'youtube', 'views', v, ago); await metric(c1, 0, d1, 'youtube', 'likes', l, ago); await metric(c1, 0, d1, 'youtube', 'comments', k, ago); }
    await metric(c1, 0, d2, 'x', 'impressions', 96400, 1); await metric(c1, 0, d2, 'x', 'likes', 1320, 1); await metric(c1, 0, null, 'website', 'clicks', 2910, 1); await metric(c1, 0, null, 'website', 'signups', 318, 1); await metric(c1, null, null, 'github', 'stars', 640, 1);
    await t.query(`insert into payments (campaign_id, creator_id, amount_cents, status, due_on, paid_on, note) values ($1,$2,450000,'paid',$3,$3,'Paid in full'), ($1,$4,140000,'due',$5,null,'Half on delivery')`, [c1, ids[0], day(-7), ids[4], day(6)]);
    await t.query(`insert into activity (org_id, campaign_id, creator_id, user_id, text) values ($1,$2,$3,$4,'Published “Build an agent in 20 minutes”')`, [org, c1, ids[0], ctx.user.id]);
    return { ok: true };
  });
}

export const sample = {
  'sample.load': action({ description: 'Load invented sample data.', scope: 'admin', input: z.object({}), run: load }),
  'sample.remove': action({
    description: 'Remove the sample data.', scope: 'admin', input: z.object({}),
    async run({ db }) {
      await db.query('delete from organizations where is_sample'); await db.query(`delete from creators where source = 'sample'`);
      await db.query('delete from keywords k where not exists (select 1 from creator_keywords where keyword_id = k.id) and not exists (select 1 from org_keywords where keyword_id = k.id) and not exists (select 1 from search_keywords where keyword_id = k.id) and not exists (select 1 from keywords c where c.parent_id = k.id) and lower(k.term) = any($1::text[])', [Object.keys(CATEGORY)]);
      await db.query('delete from keywords k where not exists (select 1 from creator_keywords where keyword_id = k.id) and not exists (select 1 from org_keywords where keyword_id = k.id) and not exists (select 1 from search_keywords where keyword_id = k.id) and not exists (select 1 from keywords c where c.parent_id = k.id) and lower(k.term) = any($1::text[])', [[...new Set(Object.values(CATEGORY))]]);
      return { ok: true };
    },
  }),
};
