import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

if (existsSync('.env')) process.loadEnvFile('.env');

const e = process.env;
export const env = {
  /** `local` binds to this computer only. `cloud` requires MASTER_KEY, HTTPS and two-factor sign-in. */
  mode: (e.APP_MODE ?? (e.VERCEL ? 'cloud' : 'local')) as 'local' | 'cloud',
  /** Serverless hosts stop between requests, so searches advance while a client polls. */
  serverless: Boolean(e.VERCEL || e.AWS_LAMBDA_FUNCTION_NAME),
  port: Number(e.PORT ?? 4141),
  databaseUrl: e.DATABASE_URL,
  databaseSsl: e.DATABASE_SSL,
  dataDir: e.DATA_DIR ?? path.join(homedir(), '.techfluencers', 'db'),
  masterKey: e.MASTER_KEY,
  setupToken: e.SETUP_TOKEN,
  /** Set by the double-click launcher, which has no window to close. */
  desktop: e.TECHFLUENCERS_DESKTOP === '1',
  publicUrl: e.PUBLIC_URL?.replace(/\/$/, ''),
  /** Set by a reverse proxy that you trust to send X-Forwarded-For. */
  secureCookies: e.APP_MODE === 'cloud' || Boolean(e.VERCEL),
};
