// Platforms, metrics and stages shared by the server and the web app.

export const PLATFORMS = {
  youtube: { label: 'YouTube', followers: 'Subscribers', domains: ['youtube.com'], metrics: ['views', 'likes', 'comments', 'followers_gained'] },
  x: { label: 'X', followers: 'Followers', domains: ['x.com', 'twitter.com'], metrics: ['impressions', 'engagements', 'likes', 'reposts', 'saves', 'followers_gained'] },
  linkedin: { label: 'LinkedIn', followers: 'Followers', domains: ['linkedin.com'], metrics: ['impressions', 'likes', 'comments', 'shares', 'followers_gained'] },
  instagram: { label: 'Instagram', followers: 'Followers', domains: ['instagram.com'], metrics: ['views', 'likes', 'comments', 'shares', 'saves', 'followers_gained'] },
  dev: { label: 'DEV', followers: 'Followers', domains: ['dev.to'], metrics: ['views', 'likes', 'comments'] },
  hackernoon: { label: 'HackerNoon', followers: 'Followers', domains: ['hackernoon.com'], metrics: ['views', 'likes', 'comments'] },
  dzone: { label: 'DZone', followers: 'Followers', domains: ['dzone.com'], metrics: ['views', 'likes', 'comments'] },
  github: { label: 'GitHub', followers: 'Followers', domains: ['github.com'], metrics: ['stars', 'forks', 'followers_gained'] },
  website: { label: 'Website', followers: 'Followers', domains: [], metrics: ['clicks', 'signups', 'revenue'] },
} as const;

export type Platform = keyof typeof PLATFORMS;
export const PLATFORM_IDS = Object.keys(PLATFORMS) as [Platform, ...Platform[]];
/** Platforms the creator search can cover. GitHub and website are for profiles and results only. */
export const SEARCH_PLATFORMS = ['youtube', 'linkedin', 'x', 'instagram', 'dev', 'hackernoon', 'dzone'] as const satisfies readonly Platform[];

export const METRIC_LABELS: Record<string, string> = {
  views: 'Views', impressions: 'Impressions', engagements: 'Engagements', likes: 'Likes', comments: 'Comments',
  shares: 'Shares', reposts: 'Reposts', saves: 'Saves', followers_gained: 'Followers gained', stars: 'Stars gained',
  forks: 'Forks gained', clicks: 'Clicks', signups: 'Signups', revenue: 'Revenue',
};
export const METRIC_IDS = Object.keys(METRIC_LABELS) as [string, ...string[]];

export const STAGES = ['shortlisted', 'contacted', 'negotiating', 'contracted', 'active', 'completed', 'declined'] as const;
export type Stage = (typeof STAGES)[number];
/** Stages at which an agreed price counts as money committed. */
export const COMMITTED_STAGES: Stage[] = ['contracted', 'active', 'completed'];

export const CAMPAIGN_STATUSES = ['planning', 'active', 'paused', 'completed'] as const;
export const PRICING_MODELS = ['flat', 'per_post', 'per_month', 'affiliate', 'free_product'] as const;
export const DELIVERABLE_STATUSES = ['planned', 'in_progress', 'in_review', 'approved', 'published'] as const;
export const CONTRACT_STATUSES = ['draft', 'sent', 'signed', 'ended'] as const;

export const KEYWORD_MAX = 60;
export const DESCRIBE_MAX = 600;

export interface Criteria {
  minFollowers?: number; minEngagement?: number; minLikes?: number; minComments?: number;
  minPostsPerMonth?: number; activeWithinDays?: number;
}
