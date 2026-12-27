import { campaignParts, campaigns, dashboard } from './campaigns.ts';
import { creators, groups } from './creators.ts';
import { keywords, orgs } from './orgs.ts';
import { outreach } from './outreach.ts';
import { sample } from './sample.ts';
import { searches } from './searches.ts';
import { settings } from './settings.ts';

export const actions = { ...dashboard, ...orgs, ...keywords, ...creators, ...groups, ...searches, ...campaigns, ...campaignParts, ...outreach, ...settings, ...sample };
export type Actions = typeof actions;
export type ActionName = keyof Actions;
