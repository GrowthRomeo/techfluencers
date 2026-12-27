import { hkdfSync, randomBytes } from 'node:crypto';
import { hmac, open, randomToken, seal } from './crypto.ts';
import type { Db } from './db.ts';
import { env } from './env.ts';
import { AppError } from './errors.ts';

/**
 * Encrypts API keys, contact details, email text and contract terms.
 *
 * One random data key encrypts everything. It is stored only in wrapped form:
 *   - once per user, wrapped by a key derived from their password
 *   - once wrapped by the recovery key shown at setup
 *   - in cloud mode, once wrapped by MASTER_KEY so the server can restart unattended
 * On a personal computer nothing on disk can decrypt it, so the vault stays locked until someone signs in.
 */
export class Vault {
  #key: Buffer | null = null;
  constructor(private db: Db) {}

  get locked() { return !this.#key; }
  lock() { if (!env.masterKey) this.#key = null; }

  #need(): Buffer {
    if (!this.#key) throw new AppError('locked', 'Techfluencers is locked. Open the app and sign in to unlock your keys.', 423);
    return this.#key;
  }

  static #expand = (secret: string, use: string) => Buffer.from(hkdfSync('sha256', secret, 'techfluencers', use, 32));

  /** First run: makes the data key and returns the recovery key, which is shown once. */
  async create(): Promise<string> {
    this.#key = randomBytes(32);
    if (env.masterKey) await this.#put('master_wrap', seal(Vault.#expand(env.masterKey, 'master'), this.#key, 'wrap:master'));
    return this.newRecoveryKey();
  }

  async newRecoveryKey(): Promise<string> {
    const recovery = randomToken(20).replace(/[-_]/g, 'x').toUpperCase().match(/.{1,5}/g)!.join('-');
    await this.#put('recovery_wrap', seal(Vault.#expand(recovery, 'recovery'), this.#need(), 'wrap:recovery'));
    return recovery;
  }

  async unlockWithMaster() {
    if (!env.masterKey) return;
    const wrapped = await this.#get('master_wrap');
    if (!wrapped) return;
    try { this.#key = open(Vault.#expand(env.masterKey, 'master'), wrapped, 'wrap:master'); }
    catch { throw new Error('MASTER_KEY does not match this database. Restore the original MASTER_KEY to continue.'); }
  }

  async unlockWithRecovery(recovery: string): Promise<boolean> {
    const wrapped = await this.#get('recovery_wrap');
    if (!wrapped) return false;
    try { this.#key = open(Vault.#expand(recovery.trim().toUpperCase(), 'recovery'), wrapped, 'wrap:recovery'); return true; }
    catch { return false; }
  }

  wrapFor(kek: Buffer) { return seal(kek, this.#need(), 'wrap:user'); }
  unlockWith(kek: Buffer, wrapped: string) { this.#key = open(kek, wrapped, 'wrap:user'); }

  seal(plain: string, context: string) { return seal(this.#need(), plain, context); }
  open(sealed: string, context: string) { return open(this.#need(), sealed, context).toString('utf8'); }
  /** Keyed hash used to spot duplicates without storing the value. */
  fingerprint(value: string) { return hmac(this.#need(), value.trim().toLowerCase()); }

  async #put(key: string, value: string) {
    await this.db.query('insert into app_settings values ($1, $2) on conflict (key) do update set value = excluded.value', [key, JSON.stringify(value)]);
  }
  async #get(key: string): Promise<string | undefined> {
    return (await this.db.query<{ value: string }>('select value from app_settings where key = $1', [key]))[0]?.value;
  }
}
