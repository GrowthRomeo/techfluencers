import { z } from 'zod';
import { DESCRIBE_MAX, KEYWORD_MAX, PLATFORMS, SEARCH_PLATFORMS, type Platform } from '../../shared/catalog.ts';
import { judge, score, type Verdict } from '../../shared/match.ts';
import { AppError, missingKey, notFound } from '../errors.ts';
import { expandKeywords } from '../providers/ai.ts';
import { pickWebSearch } from '../providers/discover.ts';
import { secretsFor } from '../providers/keys.ts';
import type { Notice, Pipeline } from '../pipeline.ts';
import { action, log } from '../registry.ts';
import { keywordId, linkOrg } from '../store.ts';
import { getCampaign } from './campaigns.ts';
import { id } from './orgs.ts';
import { env } from '../env.ts';

let pipeline: Pipeline;
export const usePipeline = (p: Pipeline) => { pipeline = p; };

const platforms = z.array(z.enum(SEARCH_PLATFORMS)).min(1, 'Choose at least one platform.');
const mode = z.enum(['keyword', 'describe']);
const perKeyword = (priority: number) => (priority >= 70 ? 25 : priority >= 40 ? 15 : 10);

export const searches = {
  'searches.plan': action({
    description: `Work out keywords before searching the web for creators. mode "keyword" takes up to ${KEYWORD_MAX} characters; mode "describe" takes a sentence or two, up to ${DESCRIBE_MAX}. Returns keywords with priorities as JSON to review. Nothing is searched yet.`,
    scope: 'write', input: z.object({ mode, text: z.string().trim().min(2, 'Type what to search for.'), related: z.boolean().default(true).describe('Also suggest related keywords'), count: z.number().int().min(5).max(10).default(7) }),
    async run(ctx, i) {
      const max = i.mode === 'keyword' ? KEYWORD_MAX : DESCRIBE_MAX;
      if (i.text.length > max) throw new AppError('too_long', i.mode === 'keyword' ? `Keep keywords under ${max} characters, or switch to Describe.` : `Keep the description under ${max} characters.`);
      if (i.mode === 'keyword' && !i.related) return { intent: '', keywords: [{ term: i.text, category: '', priority: 100, source: 'user' as const }] };
      const cats = await ctx.db.query<{ term: string }>('select term from keywords k where parent_id is null order by (select count(*) from keywords where parent_id = k.id) desc limit 40');
      const e = await expandKeywords(ctx, i.text, i.mode, i.count, cats.map((c) => c.term));
      const same = (t: string) => i.mode === 'keyword' && t.toLowerCase() === i.text.toLowerCase();
      const list = e.keywords.map((k) => ({ ...k, source: same(k.term) ? ('user' as const) : ('expanded' as const) }));
      // The keyword someone typed is always searched first, whatever the AI returned.
      if (i.mode === 'keyword' && !list.some((k) => same(k.term))) list.unshift({ term: i.text, category: list[0]?.category ?? '', priority: 100, source: 'user' });
      return { intent: e.intent, keywords: list.sort((a, b) => b.priority - a.priority).slice(0, i.count) };
    },
  }),
  'searches.run': action({
    description: 'Search the web for creators using keywords from searches.plan. Runs in the background; follow it with searches.get. Uses credits on the connected search and data services. Creators found join the master list and are linked to the keywords they matched.',
    scope: 'write', input: z.object({
      org_id: id.optional(), campaign_id: id.optional().describe('Apply this campaign’s minimums to the results'), mode: mode.default('keyword'), input: z.string().trim().max(DESCRIBE_MAX), intent: z.string().max(300).default(''), platforms,
      keywords: z.array(z.object({ term: z.string().trim().min(1).max(KEYWORD_MAX), category: z.string().trim().max(KEYWORD_MAX).default(''), priority: z.number().int().min(0).max(100), source: z.enum(['user', 'expanded']).default('user') })).min(1, 'Add at least one keyword.').max(10),
    }),
    async run(ctx, i) {
      const { db } = ctx;
      const campaign = i.campaign_id ? await getCampaign(db, i.campaign_id) : null;
      const orgId = campaign?.org_id ?? i.org_id ?? null;
      const web = await pickWebSearch(ctx), yt = Boolean(await secretsFor(ctx, 'youtube'));
      const usable = i.platforms.filter((p) => web || (p === 'youtube' && yt));
      if (!usable.length) throw missingKey('exa', 'Exa', 'Searching for creators');
      const notices: Notice[] = [], skipped = i.platforms.filter((p) => !usable.includes(p));
      if (skipped.length) notices.push({ text: `${skipped.map((p) => PLATFORMS[p].label).join(', ')} ${skipped.length > 1 ? 'were' : 'was'} skipped. Searching there needs an Exa API key.`, action: { label: 'Add Exa key in Settings', to: '/settings/integrations?focus=exa' } });

      const sid = await db.tx(async (t) => {
        const [s] = await t.query<{ id: number }>('insert into searches (org_id, campaign_id, mode, input, intent, platforms, notices) values ($1,$2,$3,$4,$5,$6,$7) returning id', [orgId, campaign?.id ?? null, i.mode, i.input, i.intent, usable, JSON.stringify(notices)]);
        const kws: { kid: number; term: string; priority: number }[] = [];
        for (const k of [...i.keywords].sort((a, b) => b.priority - a.priority)) {
          const kid = await keywordId(t, k.term, k.category);
          if (kws.some((x) => x.kid === kid)) continue;
          kws.push({ kid, term: k.term, priority: k.priority });
          await t.query('insert into search_keywords (search_id, keyword_id, priority, source) values ($1,$2,$3,$4)', [s.id, kid, k.priority, k.source]);
        }
        if (orgId) await linkOrg(t, orgId, { keywords: kws.map((k) => k.kid) });
        for (const k of kws) for (const p of usable) await t.query(`insert into search_tasks (search_id, kind, platform, payload) values ($1,'discover',$2,$3)`, [s.id, p, JSON.stringify({ keyword_id: k.kid, term: k.term, limit: perKeyword(k.priority) })]);
        return s.id;
      });
      await log(ctx, `Searched for “${i.input.slice(0, 80)}”`, { org_id: orgId, campaign_id: campaign?.id });
      pipeline.wake();
      return { id: sid };
    },
  }),
  'searches.list': action({
    description: 'Recent creator searches.', scope: 'read', input: z.object({ org_id: id.optional() }),
    run: ({ db }, i) => db.query<{ id: number; input: string; mode: string; status: string; platforms: Platform[]; created_at: string; org_name: string | null; campaign: string | null; creators: number }>(`select s.id, s.input, s.mode, s.status, s.platforms, s.created_at, o.name org_name, m.name campaign,
      (select count(distinct p.creator_id)::int from search_hits h join creator_profiles p on p.id = h.profile_id where h.search_id = s.id) creators
      from searches s left join organizations o on o.id = s.org_id left join campaigns m on m.id = s.campaign_id where $1::int is null or s.org_id = $1 order by s.id desc limit 50`, [i.org_id ?? null]),
  }),
  'searches.get': action({
    description: 'Progress and ranked results of a search. verdict: "match" meets the campaign minimums, "check" is missing a number, "below" does not meet them.', scope: 'read', input: z.object({ id }),
    async run(ctx, i) {
      const { db } = ctx;
      const load = async () => (await db.query<{ id: number; org_id: number | null; org_name: string | null; campaign_id: number | null; campaign: string | null; mode: string; input: string; intent: string; platforms: Platform[]; status: 'running' | 'done' | 'cancelled'; notices: Notice[]; unresolved: number; created_at: string }>(
        'select s.*, o.name org_name, m.name campaign from searches s left join organizations o on o.id = s.org_id left join campaigns m on m.id = s.campaign_id where s.id = $1', [i.id]))[0];
      let s = await load();
      if (!s) throw notFound('That search');
      if (s.status === 'running') { if (env.serverless) { await pipeline.pump(20_000); s = await load(); } else pipeline.wake(); }
      const [progress, kws, rows, criteria] = await Promise.all([
        db.query<{ kind: 'discover' | 'enrich'; done: number; total: number }>(`select kind, count(*) filter (where status in ('done','failed'))::int done, count(*)::int total from search_tasks where search_id = $1 group by kind`, [i.id]),
        db.query<{ id: number; term: string; category: string | null; priority: number; source: string; creators: number }>(`select k.id, k.term, p.term category, sk.priority, sk.source,
          (select count(distinct cp.creator_id)::int from search_hits h join creator_profiles cp on cp.id = h.profile_id where h.search_id = sk.search_id and h.keyword_id = k.id) creators
          from search_keywords sk join keywords k on k.id = sk.keyword_id left join keywords p on p.id = k.parent_id where sk.search_id = $1 order by sk.priority desc, k.id`, [i.id]),
        db.query<{ profile_id: number; creator_id: number; name: string; headline: string; bio: string; avatar_url: string | null; platform: Platform; handle: string; url: string; followers: number | null; avg_engagement: number | null; avg_likes: number | null; avg_comments: number | null; posts_per_month: number | null; last_post_at: string | null; enriched_at: string | null; keyword_ids: number[]; hits: { url: string; title: string }[]; in_org: boolean; in_campaign: boolean }>(`
          select p.id profile_id, c.id creator_id, c.name, c.headline, left(c.bio, 240) bio, c.avatar_url, p.platform, p.handle, p.url, p.followers, p.avg_engagement, p.avg_likes, p.avg_comments, p.posts_per_month, p.last_post_at, p.enriched_at, h.keyword_ids, h.hits,
            exists (select 1 from org_creators where org_id = $2 and creator_id = c.id) in_org, exists (select 1 from campaign_creators where campaign_id = $3 and creator_id = c.id) in_campaign
          from (select profile_id, array_agg(distinct keyword_id) keyword_ids, (jsonb_agg(jsonb_build_object('url', url, 'title', title) order by published_at desc nulls last)) hits from search_hits where search_id = $1 group by 1) h
          join creator_profiles p on p.id = h.profile_id join creators c on c.id = p.creator_id`, [i.id, s.org_id, s.campaign_id]),
        s.campaign_id ? getCampaign(db, s.campaign_id).then((c) => c.criteria) : null,
      ]);
      const priority = new Map(kws.map((k) => [k.id, k.priority])), all = kws.map((k) => k.priority);
      const RANK: Record<Verdict, number> = { match: 2, check: 1, below: 0 };
      const byCreator = new Map<number, any>();
      for (const r of rows) {
        const j = judge(r, criteria?.[r.platform]), sc = score(r.keyword_ids.map((k) => priority.get(k) ?? 0), all, r);
        const profile = { platform: r.platform, handle: r.handle, url: r.url, followers: r.followers, avg_engagement: r.avg_engagement, avg_likes: r.avg_likes, avg_comments: r.avg_comments, posts_per_month: r.posts_per_month, last_post_at: r.last_post_at, enriched: Boolean(r.enriched_at) };
        const e = byCreator.get(r.creator_id);
        if (!e) byCreator.set(r.creator_id, { creator_id: r.creator_id, name: r.name, headline: r.headline, bio: r.bio, avatar_url: r.avatar_url, in_org: r.in_org, in_campaign: r.in_campaign, profiles: [profile], keyword_ids: r.keyword_ids, hits: r.hits.slice(0, 3), score: sc, ...j });
        else {
          e.profiles.push(profile); e.keyword_ids = [...new Set([...e.keyword_ids, ...r.keyword_ids])]; e.hits = [...e.hits, ...r.hits].slice(0, 3); e.score = Math.max(e.score, sc);
          if (RANK[j.verdict] > RANK[e.verdict as Verdict]) Object.assign(e, j);
        }
      }
      type Result = { creator_id: number; name: string; headline: string; bio: string; avatar_url: string | null; in_org: boolean; in_campaign: boolean; profiles: { platform: Platform; handle: string; url: string; followers: number | null; avg_engagement: number | null; avg_likes: number | null; avg_comments: number | null; posts_per_month: number | null; last_post_at: string | null; enriched: boolean }[]; keyword_ids: number[]; hits: { url: string; title: string }[]; score: number; verdict: Verdict; missing: string[]; failing: string[] };
      const step = (k: string) => { const p = progress.find((x) => x.kind === k); return { done: p?.done ?? 0, total: p?.total ?? 0 }; };
      return { ...s, keywords: kws, progress: { discover: step('discover'), enrich: step('enrich') }, has_criteria: Boolean(criteria && Object.values(criteria).some((c) => c && Object.keys(c).length)), results: ([...byCreator.values()] as Result[]).sort((a, b) => Number(a.verdict === 'below') - Number(b.verdict === 'below') || b.score - a.score || a.creator_id - b.creator_id) };
    },
  }),
  'searches.cancel': action({
    description: 'Stop a running search and keep what it found.', scope: 'write', input: z.object({ id }),
    async run({ db }, { id }) { await db.query(`update searches set status = 'cancelled', finished_at = now() where id = $1 and status = 'running'`, [id]); return { ok: true }; },
  }),
};
