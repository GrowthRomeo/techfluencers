// Every service a person can connect. The settings page is generated from this list.

export interface Integration {
  id: string; label: string; group: 'ai' | 'search' | 'data' | 'contacts' | 'email';
  use: string; url: string; env?: string;
  fields: { name: string; label: string; optional?: boolean; plain?: boolean }[];
}
const key = [{ name: 'apiKey', label: 'API key' }];

export const INTEGRATIONS: Integration[] = [
  { id: 'anthropic', label: 'Claude', group: 'ai', use: 'Turns a description into keywords and suggests related ones.', url: 'https://platform.claude.com/settings/keys', env: 'ANTHROPIC_API_KEY', fields: key },
  { id: 'openai', label: 'OpenAI', group: 'ai', use: 'Same as Claude. Pick whichever you already pay for.', url: 'https://platform.openai.com/api-keys', env: 'OPENAI_API_KEY', fields: key },
  { id: 'gemini', label: 'Gemini', group: 'ai', use: 'Same as Claude. Pick whichever you already pay for.', url: 'https://aistudio.google.com/apikey', env: 'GEMINI_API_KEY', fields: key },
  { id: 'exa', label: 'Exa', group: 'search', use: 'Finds creators on every platform. Recommended.', url: 'https://dashboard.exa.ai/api-keys', env: 'EXA_API_KEY', fields: key },
  { id: 'contextdev', label: 'Context.dev', group: 'search', use: 'Alternative to Exa.', url: 'https://www.context.dev', env: 'CONTEXT_DEV_API_KEY', fields: key },
  { id: 'zyte', label: 'Zyte', group: 'search', use: 'Alternative to Exa. Searches Google.', url: 'https://app.zyte.com', env: 'ZYTE_API_KEY', fields: key },
  { id: 'decodo', label: 'Decodo', group: 'search', use: 'Alternative to Exa. Searches Google.', url: 'https://dashboard.decodo.com', env: 'DECODO_API_TOKEN', fields: [{ name: 'apiKey', label: 'Web Scraping API token' }] },
  { id: 'youtube', label: 'YouTube', group: 'data', use: 'Finds channels and reads subscribers, views and posting frequency.', url: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com', env: 'YOUTUBE_API_KEY', fields: key },
  { id: 'brightdata', label: 'Bright Data', group: 'data', use: 'Reads followers and engagement on LinkedIn, X and Instagram. Can also search Google.', url: 'https://brightdata.com/cp/setting/users', env: 'BRIGHTDATA_API_KEY', fields: [...key, { name: 'serpZone', label: 'SERP API zone name (to search with Bright Data)', optional: true, plain: true }] },
  { id: 'github', label: 'GitHub', group: 'data', use: 'Tracks stars and forks. Works without a token at a lower rate.', url: 'https://github.com/settings/tokens', env: 'GITHUB_TOKEN', fields: [{ name: 'apiKey', label: 'Personal access token' }] },
  { id: 'apollo', label: 'Apollo', group: 'contacts', use: 'Finds email addresses.', url: 'https://app.apollo.io/#/settings/integrations/api', env: 'APOLLO_API_KEY', fields: key },
  { id: 'rocketreach', label: 'RocketReach', group: 'contacts', use: 'Finds email addresses and phone numbers.', url: 'https://rocketreach.co/account?section=nav_gen_api', env: 'ROCKETREACH_API_KEY', fields: key },
  { id: 'hunter', label: 'Hunter', group: 'contacts', use: 'Finds email addresses.', url: 'https://hunter.io/api-keys', env: 'HUNTER_API_KEY', fields: key },
  { id: 'google_oauth', label: 'Google sign-in for Gmail', group: 'email', use: 'Lets you connect Gmail and Google Workspace accounts.', url: 'https://console.cloud.google.com/apis/credentials', fields: [{ name: 'clientId', label: 'Client ID', plain: true }, { name: 'clientSecret', label: 'Client secret' }] },
  { id: 'microsoft_oauth', label: 'Microsoft sign-in for Outlook', group: 'email', use: 'Lets you connect Outlook and Microsoft 365 accounts.', url: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade', fields: [{ name: 'clientId', label: 'Application (client) ID', plain: true }, { name: 'clientSecret', label: 'Client secret' }] },
];
export const integration = (id: string) => INTEGRATIONS.find((i) => i.id === id);
