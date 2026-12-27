import type { Platform } from '../../shared/catalog.ts';

export interface ProfileRef { platform: Platform; handle: string; url: string; externalId?: string }

const RESERVED: Partial<Record<Platform, Set<string>>> = {
  x: new Set(['i', 'home', 'search', 'hashtag', 'explore', 'intent', 'share', 'settings', 'login', 'signup', 'tos', 'privacy']),
  instagram: new Set(['p', 'reel', 'reels', 'explore', 'stories', 'tv', 'accounts', 'about', 'popular']),
  dev: new Set(['t', 'search', 'about', 'tags', 'settings', 'enter', 'pod', 'videos', 'challenges', 'devteam', 'top', 'latest', 'subforems', 'help', 'privacy', 'terms']),
  github: new Set(['topics', 'orgs', 'features', 'search', 'marketplace', 'sponsors', 'collections', 'trending', 'about', 'login', 'apps', 'settings']),
};

export const canonical: Record<string, (h: string) => string> = {
  youtube: (h) => (/^UC[\w-]{22}$/.test(h) ? `https://www.youtube.com/channel/${h}` : `https://www.youtube.com/@${h}`),
  x: (h) => `https://x.com/${h}`,
  linkedin: (h) => (h.startsWith('company/') ? `https://www.linkedin.com/${h}/` : `https://www.linkedin.com/in/${h}/`),
  instagram: (h) => `https://www.instagram.com/${h}/`,
  dev: (h) => `https://dev.to/${h}`,
  hackernoon: (h) => `https://hackernoon.com/u/${h}`,
  dzone: (h) => `https://dzone.com/${h}`,
  github: (h) => `https://github.com/${h}`,
};

const on = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

export function platformOf(raw: string): Platform | null {
  let host: string;
  try { host = new URL(raw).hostname.toLowerCase(); } catch { return null; }
  if (on(host, 'youtube.com') || host === 'youtu.be') return 'youtube';
  if (on(host, 'x.com') || on(host, 'twitter.com')) return 'x';
  if (on(host, 'linkedin.com')) return 'linkedin';
  if (on(host, 'instagram.com')) return 'instagram';
  if (host === 'dev.to') return 'dev';
  if (on(host, 'hackernoon.com')) return 'hackernoon';
  if (on(host, 'dzone.com')) return 'dzone';
  if (host === 'github.com' || host === 'www.github.com') return 'github';
  return null;
}

/** Finds whose profile a link belongs to. Returns null when the address does not name its author. */
export function parseProfile(raw: string): ProfileRef | null {
  const platform = platformOf(raw);
  if (!platform) return null;
  const parts = new URL(raw).pathname.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  const [a, b, c] = parts;
  if (!a) return null;
  const ref = (handle: string, externalId?: string): ProfileRef | null =>
    handle && handle.length <= 120 && !/[\s?#<>"]/.test(handle) ? { platform, handle, url: canonical[platform](handle), externalId } : null;

  switch (platform) {
    case 'youtube':
      if (a.startsWith('@')) return ref(a.slice(1));
      if (a === 'channel' && b) return ref(b, b);
      if ((a === 'c' || a === 'user') && b) return ref(b);
      return null;
    case 'linkedin':
      if (a === 'in' && b) return ref(b.toLowerCase());
      if (a === 'company' && b) return ref(`company/${b.toLowerCase()}`);
      // Post addresses look like /posts/<handle>_<words>-activity-<id>
      if (a === 'posts' && b?.includes('_')) return ref(b.slice(0, b.indexOf('_')).toLowerCase());
      return null;
    case 'x':
      return RESERVED.x!.has(a.toLowerCase()) || !/^@?\w{1,15}$/.test(a) ? null : ref(a.replace(/^@/, ''));
    case 'instagram':
      return RESERVED.instagram!.has(a.toLowerCase()) ? null : ref(a);
    case 'dev':
      return RESERVED.dev!.has(a.toLowerCase()) ? null : ref(a);
    case 'hackernoon':
      return a === 'u' && b ? ref(b) : null;
    case 'dzone':
      if (a === 'users' && b && c) return ref(`users/${b}/${c}`, b);
      return a === 'authors' && b ? ref(`authors/${b}`) : null;
    case 'github':
      return RESERVED.github!.has(a.toLowerCase()) ? null : ref(a);
    default: return null;
  }
}

export function youtubeVideoId(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.hostname === 'youtu.be') return u.pathname.slice(1) || null;
    const parts = u.pathname.split('/').filter(Boolean);
    return u.searchParams.get('v') ?? (['shorts', 'live', 'embed'].includes(parts[0]) ? parts[1] ?? null : null);
  } catch { return null; }
}

/** Only web links are stored, so a saved link can never run code when clicked. */
export const isWebUrl = (s: string) => { try { return /^https?:$/.test(new URL(s).protocol); } catch { return false; } };
