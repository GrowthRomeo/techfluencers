import type { Platform } from '../../shared/catalog.ts';
import { call, json, ProviderError } from './http.ts';
import { connected, requireSecrets, secretsFor, type KeyRing } from './keys.ts';

export interface Stats {
  followers?: number | null; avgLikes?: number | null; avgComments?: number | null; avgViews?: number | null; avgEngagement?: number | null;
  postsPerMonth?: number | null; lastPostAt?: string | null;
  name?: string; bio?: string; avatarUrl?: string; location?: string; website?: string; company?: string; externalId?: string; handle?: string;
}
export interface Target { id: number; handle: string; url: string; external_id: string | null; name: string }
export interface EnrichState { snapshots?: Record<string, string>; since?: number }
/** `stats` is ready, or `state` says what to check again later. */
export interface EnrichResult { stats?: Map<number, Stats>; state?: EnrichState; source: string }

interface Post { at?: string | null; likes?: number | null; comments?: number | null; views?: number | null; other?: number | null }

/** Averages the 10 latest posts. Missing numbers stay missing, so they are never treated as zero. */
export function summarize(posts: Post[], now = Date.now()): Stats {
  const dated = posts.filter((p) => p.at && !isNaN(Date.parse(p.at))).sort((a, b) => Date.parse(b.at!) - Date.parse(a.at!));
  const recent = (dated.length ? dated : posts).slice(0, 10);
  const avg = (f: (p: Post) => number | null | undefined) => {
    const v = recent.map(f).filter((x): x is number => typeof x === 'number' && isFinite(x));
    return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null;
  };
  let postsPerMonth: number | null = null;
  if (dated.length >= 2) {
    // Measured up to today, so a creator who has stopped posting scores lower over time.
    const days = Math.max(1, (now - Date.parse(dated[dated.length - 1].at!)) / 86_400_000);
    postsPerMonth = Math.round((dated.length / days) * 30.4 * 10) / 10;
  }
  const any = (p: Post) => [p.likes, p.comments, p.other].some((x) => typeof x === 'number');
  return {
    avgLikes: avg((p) => p.likes), avgComments: avg((p) => p.comments), avgViews: avg((p) => p.views),
    avgEngagement: avg((p) => (any(p) ? (p.likes ?? 0) + (p.comments ?? 0) + (p.other ?? 0) : null)),
    postsPerMonth, lastPostAt: dated[0]?.at ? new Date(dated[0].at).toISOString() : null,
  };
}

const num = (v: unknown) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));

/** Which service will measure a platform, or the one that is missing. */
export async function enricherFor(ring: KeyRing, platform: Platform): Promise<{ ready: string } | { missing: string } | null> {
  const have = await connected(ring.db);
  if (platform === 'dev' || platform === 'github') return { ready: platform };
  if (platform === 'youtube') return have.has('youtube') ? { ready: 'youtube' } : { missing: 'youtube' };
  if (platform === 'linkedin' || platform === 'x' || platform === 'instagram') return have.has('brightdata') ? { ready: 'brightdata' } : { missing: 'brightdata' };
  if (platform === 'hackernoon' || platform === 'dzone') return have.has('exa') ? { ready: 'exa' } : { missing: 'exa' };
  return null;
}
/** How many profiles go in one request. */
export const BATCH: Partial<Record<Platform, number>> = { youtube: 25, linkedin: 25, x: 25, instagram: 25, dev: 5, hackernoon: 5, dzone: 5, github: 5 };

export async function enrich(ring: KeyRing, platform: Platform, targets: Target[], state: EnrichState): Promise<EnrichResult> {
  switch (platform) {
    case 'youtube': return { source: 'youtube', stats: await youtube((await requireSecrets(ring, 'youtube', 'Reading YouTube channels')).apiKey, targets) };
    case 'dev': return { source: 'dev', stats: await each(targets, devTo) };
    case 'github': { const s = await secretsFor(ring, 'github'); return { source: 'github', stats: await each(targets, (t) => github(t, s?.apiKey)) }; }
    case 'hackernoon': case 'dzone': {
      const { apiKey } = await requireSecrets(ring, 'exa', 'Reading author activity');
      return { source: 'exa', stats: await each(targets, (t) => articles(apiKey, platform, t)) };
    }
    case 'linkedin': case 'x': case 'instagram': return brightdata((await requireSecrets(ring, 'brightdata', 'Reading profiles')).apiKey, platform, targets, state);
    default: return { source: 'none', stats: new Map() };
  }
}

async function each(targets: Target[], fn: (t: Target) => Promise<Stats | null>) {
  const out = new Map<number, Stats>();
  for (const t of targets) { const s = await fn(t); if (s) out.set(t.id, s); }
  return out;
}

// ---- YouTube ----
async function youtube(key: string, targets: Target[]) {
  const get = (path: string, q: Record<string, string>) => call('youtube', `https://www.googleapis.com/youtube/v3/${path}?${new URLSearchParams(q)}`, { headers: { 'x-goog-api-key': key } });
  const out = new Map<number, Stats>();
  const part = 'snippet,statistics,contentDetails';
  const byId = targets.filter((t) => /^UC[\w-]{22}$/.test(t.external_id ?? t.handle));
  const channels: [Target, any][] = [];
  if (byId.length) {
    const r = await get('channels', { part, id: byId.map((t) => t.external_id ?? t.handle).join(','), maxResults: '50' });
    for (const ch of r.items ?? []) { const t = byId.find((x) => (x.external_id ?? x.handle) === ch.id); if (t) channels.push([t, ch]); }
  }
  for (const t of targets.filter((x) => !byId.includes(x))) {
    const ch = (await get('channels', { part, forHandle: `@${t.handle}` })).items?.[0];
    if (ch) channels.push([t, ch]);
  }
  for (const [t, ch] of channels) {
    const uploads = ch.contentDetails?.relatedPlaylists?.uploads;
    let posts: Post[] = [];
    if (uploads) {
      const list = await get('playlistItems', { part: 'contentDetails', playlistId: uploads, maxResults: '15' }).catch((e) => { if (e instanceof ProviderError && e.httpStatus === 404) return { items: [] }; throw e; });
      const ids = (list.items ?? []).map((i: any) => i.contentDetails.videoId);
      if (ids.length) posts = ((await get('videos', { part: 'snippet,statistics', id: ids.join(',') })).items ?? []).map((v: any) => ({ at: v.snippet.publishedAt, likes: num(v.statistics.likeCount), comments: num(v.statistics.commentCount), views: num(v.statistics.viewCount) }));
    }
    out.set(t.id, {
      ...summarize(posts), followers: ch.statistics?.hiddenSubscriberCount ? null : num(ch.statistics?.subscriberCount), externalId: ch.id,
      name: ch.snippet?.title, bio: ch.snippet?.description?.slice(0, 1000), avatarUrl: ch.snippet?.thumbnails?.default?.url, location: ch.snippet?.country, handle: ch.snippet?.customUrl?.replace(/^@/, ''),
    });
  }
  return out;
}

// ---- DEV and GitHub: public APIs, no key needed ----
async function devTo(t: Target): Promise<Stats | null> {
  const arts = await call<any[]>('dev', `https://dev.to/api/articles?${new URLSearchParams({ username: t.handle, per_page: '30' })}`, { headers: { accept: 'application/vnd.forem.api-v1+json' } });
  if (!arts?.length) return null;
  const u = arts[0].user;
  await new Promise((r) => setTimeout(r, 300));
  // DEV does not publish follower counts.
  return { ...summarize(arts.map((a) => ({ at: a.published_timestamp, likes: num(a.public_reactions_count), comments: num(a.comments_count) }))), followers: null, name: u?.name, avatarUrl: u?.profile_image_90, website: u?.website_url ?? undefined };
}

async function github(t: Target, token?: string): Promise<Stats | null> {
  const u = await call('github', `https://api.github.com/users/${encodeURIComponent(t.handle)}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'techfluencers', ...(token ? { authorization: `Bearer ${token}` } : {}) } })
    .catch((e) => { if (e instanceof ProviderError && e.httpStatus === 404) return null; throw e; });
  return u && { followers: num(u.followers), name: u.name ?? undefined, bio: u.bio ?? undefined, avatarUrl: u.avatar_url, location: u.location ?? undefined, website: u.blog || undefined, company: u.company?.replace(/^@/, '') ?? undefined };
}

// ---- HackerNoon and DZone: posting activity only, neither publishes engagement ----
async function articles(apiKey: string, platform: 'hackernoon' | 'dzone', t: Target): Promise<Stats | null> {
  const r = await call('exa', 'https://api.exa.ai/search', json({ query: `articles written by ${t.name}`, numResults: 25, includeDomains: [`${platform}.com`] }, { 'x-api-key': apiKey }));
  const mine = (r.results ?? []).filter((x: any) => x.author && x.author.toLowerCase().includes(t.name.toLowerCase()));
  return mine.length ? { ...summarize(mine.map((x: any) => ({ at: x.publishedDate }))), followers: null } : null;
}

// ---- Bright Data: starts a collection, then checks back until it is ready ----
const BD = 'https://api.brightdata.com/datasets/v3';
const DATASETS: Record<string, Record<string, { id: string; extra?: Record<string, string>; limit?: number }>> = {
  linkedin: { profile: { id: 'gd_l1viktl72bvl7bjuj0' }, posts: { id: 'gd_lyy3tktm25m4avu764', extra: { type: 'discover_new', discover_by: 'profile_url' }, limit: 10 } },
  x: { profile: { id: 'gd_lwxmeb2u1cniijd7t4' } },
  instagram: { profile: { id: 'gd_l1vikfch901nx3by4' } },
};
const GIVE_UP_MS = 20 * 60_000;

async function brightdata(apiKey: string, platform: 'linkedin' | 'x' | 'instagram', targets: Target[], state: EnrichState): Promise<EnrichResult> {
  const auth = { authorization: `Bearer ${apiKey}` };
  const sets = DATASETS[platform];
  if (!state.snapshots) {
    const snapshots: Record<string, string> = {};
    for (const [name, d] of Object.entries(sets)) {
      const q = new URLSearchParams({ dataset_id: d.id, notify: 'false', include_errors: 'true', ...d.extra });
      const r = await call('brightdata', `${BD}/trigger?${q}`, json({ input: targets.map((t) => ({ url: t.url })), ...(d.limit ? { limit_per_input: d.limit } : {}) }, auth));
      snapshots[name] = r.snapshot_id;
    }
    return { source: 'brightdata', state: { snapshots, since: Date.now() } };
  }
  const data: Record<string, any[]> = {};
  for (const [name, id] of Object.entries(state.snapshots)) {
    const { status } = await call('brightdata', `${BD}/progress/${id}`, { headers: auth });
    if (status === 'failed' || status === 'canceled') { data[name] = []; continue; }
    if (status !== 'ready') {
      if (Date.now() - (state.since ?? 0) < GIVE_UP_MS) return { source: 'brightdata', state };
      throw new ProviderError('brightdata', 400, 'Bright Data did not finish within 20 minutes.');
    }
    const rows = await call('brightdata', `${BD}/snapshot/${id}?format=json`, { headers: auth, timeoutMs: 60_000 });
    data[name] = Array.isArray(rows) ? rows : [];
  }
  return { source: 'brightdata', stats: readBrightData(platform, targets, data) };
}

const slug = (u: unknown) => String(u ?? '').toLowerCase().replace(/^https?:\/\/([\w-]+\.)*(linkedin\.com|x\.com|twitter\.com|instagram\.com)/, '').split('?')[0].replace(/\/+$/, '');

export function readBrightData(platform: 'linkedin' | 'x' | 'instagram', targets: Target[], data: Record<string, any[]>): Map<number, Stats> {
  const out = new Map<number, Stats>();
  for (const t of targets) {
    const key = slug(t.url);
    const mine = (r: any) => !r.error && [r.input?.url, r.input_url, r.url, r.use_url].some((u) => u && slug(u) === key);
    const p = data.profile?.find(mine) ?? (platform === 'instagram' ? data.profile?.find((r) => String(r.account).toLowerCase() === t.handle.toLowerCase()) : undefined);
    if (platform === 'linkedin') {
      const posts = (data.posts ?? []).filter(mine);
      if (!p && !posts.length) continue;
      out.set(t.id, {
        ...summarize(posts.map((x) => ({ at: x.date_posted, likes: num(x.num_likes), comments: num(x.num_comments) }))),
        followers: num(p?.followers) ?? num(posts[0]?.user_followers), name: p?.name, bio: p?.about ?? undefined, location: p?.city ?? undefined, avatarUrl: p?.avatar ?? undefined, company: p?.current_company?.name ?? undefined,
      });
    } else if (p) {
      const posts: Post[] = (p.posts ?? []).map((x: any) => platform === 'x'
        ? { at: x.date_posted, likes: num(x.likes), comments: num(x.replies), other: num(x.reposts), views: num(x.views) }
        : { at: x.datetime, likes: num(x.likes), comments: num(x.comments) });
      out.set(t.id, { ...summarize(posts), followers: num(p.followers), name: p.profile_name ?? p.full_name ?? undefined, bio: p.biography ?? undefined, avatarUrl: p.profile_image_link ?? undefined, location: p.location ?? undefined, website: p.external_link ?? undefined });
    }
  }
  return out;
}
