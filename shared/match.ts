import type { Criteria } from './catalog.ts';

export interface Measured { followers: number | null; avg_engagement: number | null; avg_likes: number | null; avg_comments: number | null; posts_per_month: number | null; last_post_at: string | null }
export type Verdict = 'match' | 'check' | 'below';

const LABEL = { minFollowers: 'followers', minEngagement: 'engagement', minLikes: 'likes', minComments: 'comments', minPostsPerMonth: 'posting frequency', activeWithinDays: 'last post date' } as const;

/** Compares a profile with a campaign's minimums. A number that is not known is reported, never treated as zero. */
export function judge(p: Measured, c: Criteria | undefined, now = Date.now()): { verdict: Verdict; missing: string[]; failing: string[] } {
  const missing: string[] = [], failing: string[] = [];
  const min = (key: keyof Criteria, have: number | null) => {
    const want = c?.[key];
    if (!want) return;
    if (have === null) missing.push(LABEL[key]); else if (have < want) failing.push(LABEL[key]);
  };
  min('minFollowers', p.followers); min('minEngagement', p.avg_engagement); min('minLikes', p.avg_likes); min('minComments', p.avg_comments); min('minPostsPerMonth', p.posts_per_month);
  if (c?.activeWithinDays) {
    if (!p.last_post_at) missing.push(LABEL.activeWithinDays);
    else if ((now - Date.parse(p.last_post_at)) / 86_400_000 > c.activeWithinDays) failing.push(LABEL.activeWithinDays);
  }
  return { verdict: failing.length ? 'below' : missing.length ? 'check' : 'match', missing, failing };
}

/** 0 to 100. Mostly how well the keywords match, then engagement for the audience size, then how recent the last post is. */
export function score(priorities: number[], allPriorities: number[], p: Measured, now = Date.now()): number {
  const total = allPriorities.reduce((a, b) => a + b, 0) || 1;
  const best = Math.max(0, ...priorities) / 100, breadth = priorities.reduce((a, b) => a + b, 0) / total;
  const rate = p.followers && p.avg_engagement !== null ? Math.min(1, p.avg_engagement / p.followers / 0.05) : 0;
  const days = p.last_post_at ? (now - Date.parse(p.last_post_at)) / 86_400_000 : Infinity;
  const recent = days <= 30 ? 1 : days <= 90 ? 0.6 : days <= 180 ? 0.3 : 0;
  return Math.round(100 * (0.45 * best + 0.25 * breadth + 0.15 * rate + 0.15 * recent));
}
