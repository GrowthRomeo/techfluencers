import { describe, expect, it } from 'vitest';
import { fill } from '../server/actions/outreach.ts';
import { base32, checkTotp, open, seal, totpAt } from '../server/crypto.ts';
import { domainOf } from '../server/providers/contacts.ts';
import { readBrightData, summarize } from '../server/providers/enrich.ts';
import { isWebUrl, parseProfile, youtubeVideoId } from '../server/providers/profile-url.ts';
import { judge } from '../shared/match.ts';
import { randomBytes } from 'node:crypto';

describe('crypto', () => {
  it('matches the RFC 6238 test vectors', () => {
    const secret = Buffer.from('12345678901234567890');
    for (const [time, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']] as const) expect(totpAt(secret, Math.floor(time / 30))).toBe(code);
    expect(base32(secret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });
  it('accepts a code once', () => {
    const s = randomBytes(20), now = 1_700_000_000_000, step = Math.floor(now / 30_000);
    expect(checkTotp(s, totpAt(s, step), 0, now)).toBe(step);
    expect(checkTotp(s, totpAt(s, step), step, now)).toBeNull();
  });
  it('refuses tampered values and values moved to another field', () => {
    const k = randomBytes(32), v = seal(k, 'secret', 'a');
    expect(open(k, v, 'a').toString()).toBe('secret');
    expect(() => open(k, v, 'b')).toThrow();
    expect(() => open(k, v.slice(0, -2) + 'xx', 'a')).toThrow();
  });
});

describe('profile links', () => {
  it.each([
    ['https://www.youtube.com/@ThePrimeagen/videos', 'youtube', 'ThePrimeagen'], ['https://youtube.com/channel/UCabcdefghijklmnopqrstuv', 'youtube', 'UCabcdefghijklmnopqrstuv'],
    ['https://twitter.com/dan_abramov/status/123', 'x', 'dan_abramov'], ['https://de.linkedin.com/in/Jane-Doe?trk=x', 'linkedin', 'jane-doe'],
    ['https://www.linkedin.com/posts/jane-doe_agents-are-here-activity-7439-AbCd', 'linkedin', 'jane-doe'], ['https://www.instagram.com/some.dev/p/ABC/', 'instagram', 'some.dev'],
    ['https://dev.to/ben/a-post-1abc', 'dev', 'ben'], ['https://hackernoon.com/u/davidd', 'hackernoon', 'davidd'], ['https://dzone.com/users/123/someone.html', 'dzone', 'users/123/someone.html'],
  ])('%s', (url, platform, handle) => { expect(parseProfile(url)).toMatchObject({ platform, handle }); });
  it.each(['https://www.youtube.com/watch?v=abc', 'https://x.com/i/status/1', 'https://x.com/search?q=a', 'https://www.instagram.com/p/ABC/', 'https://dev.to/t/ai', 'https://hackernoon.com/some-article', 'https://notx.com/jane', 'https://evil.com/?u=linkedin.com/in/x', 'nonsense'])('no author in %s', (url) => { expect(parseProfile(url)).toBeNull(); });
  it('reads video ids', () => { expect(youtubeVideoId('https://youtu.be/abc123')).toBe('abc123'); expect(youtubeVideoId('https://www.youtube.com/shorts/xyz')).toBe('xyz'); });
  it('rejects links that can run code', () => { expect(isWebUrl('javascript:alert(1)')).toBe(false); expect(isWebUrl('https://a.co')).toBe(true); });
});

describe('measuring', () => {
  const now = Date.parse('2026-12-27T00:00:00Z'), ago = (d: number) => new Date(now - d * 86_400_000).toISOString();
  it('averages recent posts and keeps unknown numbers unknown', () => {
    const s = summarize([{ at: ago(1), likes: 100, comments: 10 }, { at: ago(16), likes: 50, comments: null }], now);
    expect(s).toMatchObject({ avgLikes: 75, avgComments: 10, avgEngagement: 80, avgViews: null, postsPerMonth: 3.8 });
    expect(summarize([], now)).toMatchObject({ avgLikes: null, avgEngagement: null, postsPerMonth: null, lastPostAt: null });
  });
  it('separates below the minimum from not known', () => {
    const p = { followers: 500, avg_engagement: null, avg_likes: 3, avg_comments: null, posts_per_month: 2, last_post_at: ago(40) };
    expect(judge(p, { minFollowers: 1000, minEngagement: 5 }, now)).toEqual({ verdict: 'below', missing: ['engagement'], failing: ['followers'] });
    expect(judge(p, { minEngagement: 5 }, now).verdict).toBe('check');
    expect(judge(p, { minFollowers: 100, activeWithinDays: 60 }, now).verdict).toBe('match');
    expect(judge(p, { activeWithinDays: 30 }, now).failing).toEqual(['last post date']);
  });
  it('matches Bright Data rows to profiles across address styles', () => {
    const t = { id: 1, handle: 'jane', url: 'https://www.linkedin.com/in/jane/', external_id: null, name: 'Jane' };
    const m = readBrightData('linkedin', [t], { profile: [{ url: 'https://de.linkedin.com/in/jane?trk=1', name: 'Jane D', followers: null }], posts: [{ use_url: 'https://uk.linkedin.com/in/jane', user_followers: 900, num_likes: 4, num_comments: 1, date_posted: ago(2) }] });
    expect(m.get(1)).toMatchObject({ followers: 900, avgLikes: 4, name: 'Jane D' });
  });
});

describe('email text', () => {
  it('fills fields and refuses unknown or empty ones', () => {
    expect(fill('Hi {{ first_name }}', { first_name: 'Ana' })).toBe('Hi Ana');
    expect(() => fill('{{nope}}', {})).toThrow(/not a field/);
    expect(() => fill('{{campaign}}', {})).toThrow(/Choose one/);
  });
  it('ignores sites that are not an employer', () => { expect(domainOf('https://linktr.ee/x')).toBeUndefined(); expect(domainOf('www.acme.dev')).toBe('acme.dev'); });
});
