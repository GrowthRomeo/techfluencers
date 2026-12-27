import { INTEGRATIONS, integration } from '../../shared/integrations.ts';
import type { Db } from '../db.ts';
import { missingKey } from '../errors.ts';
import type { Vault } from '../vault.ts';

export type Secrets = Record<string, string>;
export interface KeyRing { db: Db; vault: Vault }

/** A key saved in Settings wins over one in the environment. */
export async function secretsFor({ db, vault }: KeyRing, id: string): Promise<Secrets | null> {
  const [row] = await db.query<{ secret_enc: string }>('select secret_enc from integrations where id = $1', [id]);
  if (row) return JSON.parse(vault.open(row.secret_enc, `integration:${id}`));
  const name = integration(id)?.env;
  const value = name && process.env[name];
  return value ? { apiKey: value } : null;
}

export async function requireSecrets(ring: KeyRing, id: string, why: string): Promise<Secrets> {
  const s = await secretsFor(ring, id);
  if (!s) throw missingKey(id, integration(id)?.label ?? id, why);
  return s;
}

/** Which services are connected, without decrypting anything. */
export async function connected(db: Db): Promise<Map<string, 'settings' | 'env'>> {
  const out = new Map<string, 'settings' | 'env'>();
  for (const i of INTEGRATIONS) if (i.env && process.env[i.env]) out.set(i.id, 'env');
  for (const r of await db.query<{ id: string }>('select id from integrations')) out.set(r.id, 'settings');
  return out;
}

export interface Prefs { aiProvider?: string; models?: Record<string, string>; searchProvider?: string }
export async function getPrefs(db: Db): Promise<Prefs> {
  return (await db.query<{ value: Prefs }>(`select value from app_settings where key = 'prefs'`))[0]?.value ?? {};
}
