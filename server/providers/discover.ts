import { PLATFORMS, type Platform } from '../../shared/catalog.ts';
import { AppError } from '../errors.ts';
import { call, json, ProviderError } from './http.ts';
import { connected, getPrefs, requireSecrets, secretsFor, type KeyRing } from './keys.ts';
import { canonical, parseProfile, platformOf, youtubeVideoId, type ProfileRef } from './profile-url.ts';

export interface WebResult { url: string; title: string; publishedAt?: string | null; author?: string | null; text?: string }
/** One piece of content and, when it can be worked out, the creator behind it. */
export interface Hit { url: string; title: string; publishedAt: string | null; profile: ProfileRef | null; name: string | null }

type WebSearch = (secrets: Record<string, string>, query: string, domains: readonly string[], limit: number, withText: boolean) => Promise<WebResult[]>;

const google = (query: string, domains: readonly string[]) => `${query} (${domains.map((d) => `site:${d}`).join(' OR ')})`;
const tens = (n: number) => Math.min(100, Math.ceil(n / 10) * 10);

const WEB_SEARCH: Record<string, WebSearch> = {
  async exa({ apiKey }, query, domains, limit, withText) {
    const r = await call('exa', 'https://api.exa.ai/search', json({
      query, type: 'auto', numResults: limit, includeDomains: domains, ...(withText ? { contents: { text: { maxCharacters: 4000 } } } : {}),
    }, { 'x-api-key': apiKey }));
    return (r.results ?? []).map((x: any) => ({ url: x.url, title: x.title ?? '', publishedAt: x.publishedDate, author: x.author, text: x.text }));
  },
  async contextdev({ apiKey }, query, domains) {
    const r = await call('contextdev', 'https://api.context.dev/v1/search', json({ query, index: { id: 'web', includeDomains: domains } }, { authorization: `Bearer ${apiKey}` }));
    return (r.results ?? []).map((x: any) => ({ url: x.url, title: x.title ?? '', publishedAt: x.published_at }));
  },
  async zyte({ apiKey }, query, domains, limit) {
    const r = await call('zyte', 'https://api.zyte.com/v1/search', json({ domain: 'google.com', query: google(query, domains), include: ['organic'], maxResults: tens(limit) },
      { authorization: `Basic ${Buffer.from(`${apiKey}:`).toString('base64')}` }));
    return (r.organicResults ?? []).map((x: any) => ({ url: x.url, title: x.name ?? x.title ?? '' }));
  },
  async decodo({ apiKey }, query, domains, limit) {
    const r = await call('decodo', 'https://data.decodo.com/v1/scrape', { ...json({ target: 'google_search', query: google(query, domains), parse: true, page_count: Math.min(10, Math.ceil(limit / 10)) }, { authorization: `Bearer ${apiKey}` }), timeoutMs: 90_000 });
    return findOrganic(r).map((x: any) => ({ url: x.url, title: x.title ?? '' }));
  },
  async brightdata({ apiKey, serpZone }, query, domains, limit) {
    if (!serpZone) throw new AppError('missing_zone', 'Searching with Bright Data needs your SERP API zone name.', 400, { label: 'Add the zone in Settings', to: '/settings/integrations?focus=brightdata' });
    const url = `https://www.google.com/search?q=${encodeURIComponent(google(query, domains))}&num=${tens(limit)}&brd_json=1`;
    const r = await call('brightdata', 'https://api.brightdata.com/request', { ...json({ zone: serpZone, url, format: 'raw' }, { authorization: `Bearer ${apiKey}` }), timeoutMs: 60_000 });
    return (r.organic ?? []).map((x: any) => ({ url: x.link, title: x.title ?? '' }));
  },
};
export const WEB_SEARCH_IDS = Object.keys(WEB_SEARCH);

/** Decodo nests parsed results at a depth that depends on the plan, so look for the list by name. */
function findOrganic(v: any, depth = 0): any[] {
  if (!v || typeof v !== 'object' || depth > 7) return [];
  if (Array.isArray(v.organic)) return v.organic;
  if (v.results?.organic) return v.results.organic;
  for (const x of Array.isArray(v) ? v : Object.values(v)) { const f = findOrganic(x, depth + 1); if (f.length) return f; }
  return [];
}

export async function pickWebSearch(ring: KeyRing): Promise<string | null> {
  const have = await connected(ring.db);
  const { searchProvider } = await getPrefs(ring.db);
  if (searchProvider && have.has(searchProvider)) return searchProvider;
  for (const id of WEB_SEARCH_IDS) {
    if (!have.has(id)) continue;
    if (id === 'brightdata' && !(await secretsFor(ring, id))?.serpZone) continue;
    return id;
  }
  return null;
}

async function cached<T>(ring: KeyRing, key: string, hours: number, make: () => Promise<T>): Promise<T> {
  const [row] = await ring.db.query<{ value: T }>('select value from provider_cache where key = $1 and expires_at > now()', [key]);
  if (row) return row.value;
  const value = await make();
  await ring.db.query(`insert into provider_cache values ($1, $2, now() + $3 * interval '1 hour')
    on conflict (key) do update set value = excluded.value, expires_at = excluded.expires_at`, [key, JSON.stringify(value), hours]);
  return value;
}

export interface Discovery { hits: Hit[]; notice?: string }

/** Finds content about `term` on one platform and works out who made it. */
export async function discover(ring: KeyRing, platform: Platform, term: string, limit: number): Promise<Discovery> {
  if (platform === 'youtube') {
    const yt = await secretsFor(ring, 'youtube');
    if (yt) {
      try { return { hits: await cached(ring, `yt|${term.toLowerCase()}|${limit}`, 24, () => youtubeSearch(yt.apiKey, term, limit)) }; }
      catch (err) {
        // The free YouTube quota is 100 searches a day. Carry on with web search when it runs out.
        if (!(err instanceof ProviderError) || err.httpStatus !== 403 || !(await pickWebSearch(ring))) throw err;
        const r = await viaWeb(ring, platform, term, limit);
        return { ...r, notice: 'YouTube’s daily search limit was reached, so web search was used for the rest.' };
      }
    }
  }
  return viaWeb(ring, platform, term, limit);
}

async function viaWeb(ring: KeyRing, platform: Platform, term: string, limit: number): Promise<Discovery> {
  const id = await pickWebSearch(ring);
  const secrets = await requireSecrets(ring, id ?? 'exa', `Searching ${PLATFORMS[platform].label}`);
  const provider = id ?? 'exa';
  // These two sites do not name the author in the address, so read it from the page.
  const withText = platform === 'hackernoon' || platform === 'dzone';
  const results = await cached(ring, `${provider}|${platform}|${term.toLowerCase()}|${limit}`, 24, () => WEB_SEARCH[provider](secrets, term, PLATFORMS[platform].domains, limit, withText));
  const hits = await Promise.all(results.filter((r) => r.url && platformOf(r.url) === platform).map((r) => toHit(platform, r)));
  return { hits };
}

export async function toHit(platform: Platform, r: WebResult): Promise<Hit> {
  const published = r.publishedAt ? new Date(r.publishedAt) : null;
  const base = { url: r.url, title: (r.title ?? '').slice(0, 300), publishedAt: published && !isNaN(+published) ? published.toISOString() : null };
  let profile = parseProfile(r.url);
  let name = r.author?.trim().slice(0, 120) || null;

  if (!profile && platform === 'youtube' && youtubeVideoId(r.url)) {
    const o = await call('youtube', `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${youtubeVideoId(r.url)}`)}`, { timeoutMs: 8000 }).catch(() => null);
    if (o?.author_url) { profile = parseProfile(o.author_url); name = o.author_name ?? name; }
  }
  if (!profile && r.text) {
    const m = platform === 'hackernoon' ? r.text.match(/hackernoon\.com\/u\/([\w.-]+)|\(\/u\/([\w.-]+)/) : r.text.match(/dzone\.com\/((?:users|authors)\/[\w./-]+)|\(\/((?:users|authors)\/[\w./-]+)/);
    const path = m?.[1] ?? m?.[2];
    if (path) profile = parseProfile(platform === 'hackernoon' ? `https://hackernoon.com/u/${path}` : `https://dzone.com/${path}`);
  }
  // Last resort on these sites: the author's name identifies them, and the article is the link.
  if (!profile && name && (platform === 'hackernoon' || platform === 'dzone')) profile = { platform, handle: name.toLowerCase(), url: r.url };
  return { ...base, profile, name };
}

async function youtubeSearch(apiKey: string, term: string, limit: number): Promise<Hit[]> {
  const r = await call('youtube', `https://www.googleapis.com/youtube/v3/search?${new URLSearchParams({ part: 'snippet', type: 'video', q: term, maxResults: String(Math.min(50, limit)) })}`, { headers: { 'x-goog-api-key': apiKey } });
  return (r.items ?? []).filter((x: any) => x.id?.videoId && x.snippet?.channelId).map((x: any) => ({
    url: `https://www.youtube.com/watch?v=${x.id.videoId}`, title: unescape(x.snippet.title), publishedAt: x.snippet.publishedAt,
    profile: { platform: 'youtube', handle: x.snippet.channelId, url: canonical.youtube(x.snippet.channelId), externalId: x.snippet.channelId }, name: unescape(x.snippet.channelTitle),
  }));
}
const unescape = (s = '') => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
