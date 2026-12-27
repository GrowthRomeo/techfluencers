import { randomBytes } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import QRCode from 'qrcode';
import { z } from 'zod';
import { base32, checkTotp, derive, randomToken, safeEqual, sha256 } from './crypto.ts';
import type { Db } from './db.ts';
import { env } from './env.ts';
import { AppError } from './errors.ts';
import type { Scope } from './registry.ts';
import type { Vault } from './vault.ts';

const COOKIE = 'tf_session';
const IDLE_HOURS = 12, MAX_DAYS = 7;
export const password = z.string().min(12, 'Use at least 12 characters.').max(200);

export interface User {
  id: number; email: string; name: string; role: 'admin' | 'member'; salt: string; verifier: string; vault_wrap: string;
  totp_enc: string | null; totp_enabled: boolean; totp_last_step: number; must_change_password: boolean;
  failed_attempts: number; locked_until: string | null;
}
export interface Session { user: User; mfa_ok: boolean; token_hash: string }

export async function passwordFields(vault: Vault, pw: string) {
  const salt = randomBytes(16).toString('base64url');
  const { kek, verifier } = await derive(pw, salt);
  return { salt, verifier, vault_wrap: vault.wrapFor(kek) };
}

export class Auth {
  constructor(private db: Db, private vault: Vault) {}

  async session(c: Context): Promise<Session | null> {
    const token = getCookie(c, COOKIE);
    if (!token) return null;
    const [row] = await this.db.query<User & { mfa_ok: boolean; token_hash: string }>(
      `update sessions s set last_seen_at = now() from users u
       where s.token_hash = $1 and u.id = s.user_id
         and s.last_seen_at > now() - interval '${IDLE_HOURS} hours' and s.created_at > now() - interval '${MAX_DAYS} days'
       returning u.*, s.mfa_ok, s.token_hash`, [sha256(token)]);
    // After a restart on a personal computer the vault needs the password again.
    if (!row || this.vault.locked) return null;
    return { user: row, mfa_ok: row.mfa_ok, token_hash: row.token_hash };
  }

  /** What still stands between this session and the app, if anything. */
  pending(s: Session): 'totp' | 'password' | 'enroll' | null {
    if (s.user.totp_enabled && !s.mfa_ok) return 'totp';
    if (s.user.must_change_password) return 'password';
    if (env.mode === 'cloud' && !s.user.totp_enabled) return 'enroll';
    return null;
  }

  async apiToken(header: string | undefined): Promise<{ user: User; scope: Scope } | null> {
    if (!header?.startsWith('Bearer tf_')) return null;
    const [row] = await this.db.query<User & { scope: Scope }>(
      `update api_tokens t set last_used_at = now() from users u where t.token_hash = $1 and u.id = t.user_id returning u.*, t.scope`,
      [sha256(header.slice(7))]);
    return row ? { user: row, scope: row.scope } : null;
  }

  async #start(c: Context, userId: number, mfaOk: boolean) {
    const token = randomToken();
    await this.db.query(`delete from sessions where last_seen_at < now() - interval '${IDLE_HOURS} hours' or created_at < now() - interval '${MAX_DAYS} days'`);
    await this.db.query('insert into sessions (token_hash, user_id, mfa_ok) values ($1,$2,$3)', [sha256(token), userId, mfaOk]);
    setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', path: '/', secure: env.secureCookies, maxAge: MAX_DAYS * 86400 });
  }

  async #setPassword(userId: number, pw: string) {
    const f = await passwordFields(this.vault, pw);
    await this.db.query('update users set salt=$2, verifier=$3, vault_wrap=$4, must_change_password=false, failed_attempts=0, locked_until=null where id=$1',
      [userId, f.salt, f.verifier, f.vault_wrap]);
  }

  routes() {
    const app = new Hono();
    const body = async <T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> => schema.parse(await c.req.json().catch(() => ({})));
    const need = async (c: Context) => {
      const s = await this.session(c);
      if (!s) throw new AppError('signed_out', 'Sign in to continue.', 401);
      return s;
    };
    const hasUsers = async () => (await this.db.query('select 1 from users limit 1')).length > 0;

    app.get('/state', async (c) => {
      const s = await this.session(c);
      const setup = !s && !(await hasUsers());
      return c.json({
        mode: env.mode, desktop: env.desktop, setupNeeded: setup, setupTokenNeeded: setup && env.mode === 'cloud', signedIn: Boolean(s),
        pending: s ? this.pending(s) : null,
        user: s ? { id: s.user.id, email: s.user.email, name: s.user.name, role: s.user.role, totpEnabled: s.user.totp_enabled } : null,
      });
    });

    app.post('/setup', async (c) => {
      const b = await body(c, z.object({ email: z.email(), name: z.string().trim().min(1).max(100), password, setupToken: z.string().optional() }));
      if (env.mode === 'cloud' && !(env.setupToken && b.setupToken && safeEqual(env.setupToken, b.setupToken)))
        throw new AppError('bad_setup_token', 'That setup code is not right. It is the SETUP_TOKEN set on your server.', 403);
      if (await hasUsers()) throw new AppError('already_setup', 'This install already has an account. Sign in instead.', 409);
      const recoveryKey = await this.vault.create();
      const f = await passwordFields(this.vault, b.password);
      // The guard in the insert stops two setup requests from both creating an admin.
      const [u] = await this.db.query<{ id: number }>(
        `insert into users (email, name, role, salt, verifier, vault_wrap) select $1,$2,'admin',$3,$4,$5 where not exists (select 1 from users) returning id`,
        [b.email, b.name, f.salt, f.verifier, f.vault_wrap]);
      if (!u) throw new AppError('already_setup', 'This install already has an account. Sign in instead.', 409);
      await this.#start(c, u.id, false);
      return c.json({ recoveryKey });
    });

    app.post('/login', async (c) => {
      const b = await body(c, z.object({ email: z.string().max(320), password: z.string().max(200) }));
      const wrong = new AppError('bad_login', 'That email and password do not match.', 401);
      const [u] = await this.db.query<User>('select * from users where lower(email) = lower($1)', [b.email.trim()]);
      if (!u) { await derive(b.password, 'AAAAAAAAAAAAAAAAAAAAAA'); throw wrong; }
      if (u.locked_until && new Date(u.locked_until) > new Date())
        throw new AppError('too_many_attempts', 'Too many wrong passwords. Wait five minutes, then try again.', 429);
      const { kek, verifier } = await derive(b.password, u.salt);
      if (!safeEqual(verifier, u.verifier)) {
        await this.#fail(u.id);
        throw wrong;
      }
      // With two-factor on, only a correct code resets the counter. Otherwise signing in again would allow endless code guesses.
      if (!u.totp_enabled) await this.db.query('update users set failed_attempts = 0, locked_until = null where id = $1', [u.id]);
      if (this.vault.locked) this.vault.unlockWith(kek, u.vault_wrap);
      await this.#start(c, u.id, false);
      return c.json({ ok: true });
    });

    app.post('/totp/verify', async (c) => {
      const s = await need(c);
      const { code } = await body(c, z.object({ code: z.string().trim().max(20) }));
      if (!s.user.totp_enabled || !s.user.totp_enc) throw new AppError('not_enrolled', 'Two-factor sign-in is not turned on.', 400);
      await this.#checkCode(s.user, code);
      await this.db.query('update sessions set mfa_ok = true where token_hash = $1', [s.token_hash]);
      return c.json({ ok: true });
    });

    app.post('/totp/start', async (c) => {
      const s = await need(c);
      if (s.user.totp_enabled) throw new AppError('already_on', 'Two-factor sign-in is already on.', 409);
      const secret = randomBytes(20);
      await this.db.query('update users set totp_enc = $2, totp_last_step = 0 where id = $1', [s.user.id, this.vault.seal(secret.toString('base64'), `totp:${s.user.id}`)]);
      const uri = `otpauth://totp/${encodeURIComponent(`Techfluencers:${s.user.email}`)}?secret=${base32(secret)}&issuer=Techfluencers`;
      return c.json({ secret: base32(secret), qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) });
    });

    app.post('/totp/enable', async (c) => {
      const s = await need(c);
      const { code } = await body(c, z.object({ code: z.string().trim().max(20) }));
      if (!s.user.totp_enc || s.user.totp_enabled) throw new AppError('not_started', 'Start two-factor setup first.', 400);
      await this.#checkCode(s.user, code);
      await this.db.query('update users set totp_enabled = true where id = $1', [s.user.id]);
      await this.db.query('update sessions set mfa_ok = true where token_hash = $1', [s.token_hash]);
      return c.json({ ok: true });
    });

    app.post('/totp/disable', async (c) => {
      const s = await need(c);
      const { code } = await body(c, z.object({ code: z.string().trim().max(20) }));
      if (this.pending(s) === 'totp') throw new AppError('totp_needed', 'Enter your two-factor code first.', 403);
      if (env.mode === 'cloud') throw new AppError('required', 'Two-factor sign-in is required on hosted installs.', 403);
      await this.#checkCode(s.user, code);
      await this.db.query('update users set totp_enabled = false, totp_enc = null where id = $1', [s.user.id]);
      return c.json({ ok: true });
    });

    app.post('/password', async (c) => {
      const s = await need(c);
      if (this.pending(s) === 'totp') throw new AppError('totp_needed', 'Enter your two-factor code first.', 403);
      const b = await body(c, z.object({ current: z.string().max(200), next: password }));
      const { verifier } = await derive(b.current, s.user.salt);
      if (!safeEqual(verifier, s.user.verifier)) throw new AppError('bad_login', 'Your current password is not right.', 403);
      await this.#setPassword(s.user.id, b.next);
      await this.db.query('delete from sessions where user_id = $1 and token_hash <> $2', [s.user.id, s.token_hash]);
      return c.json({ ok: true });
    });

    app.post('/recovery-key', async (c) => {
      const s = await need(c);
      if (this.pending(s) || s.user.role !== 'admin') throw new AppError('forbidden', 'Only an admin can make a new recovery key.', 403);
      const b = await body(c, z.object({ current: z.string().max(200) }));
      const { verifier } = await derive(b.current, s.user.salt);
      if (!safeEqual(verifier, s.user.verifier)) throw new AppError('bad_login', 'Your current password is not right.', 403);
      return c.json({ recoveryKey: await this.vault.newRecoveryKey() });
    });

    /** Resets a password with the recovery key. Also clears two-factor, which must be set up again. */
    app.post('/recover', async (c) => {
      const b = await body(c, z.object({ email: z.string().max(320), recoveryKey: z.string().max(100), password }));
      const [u] = await this.db.query<User>(`select * from users where lower(email) = lower($1) and role = 'admin'`, [b.email.trim()]);
      if (!u || !(await this.vault.unlockWithRecovery(b.recoveryKey)))
        throw new AppError('bad_recovery', 'That email and recovery key do not match an admin account.', 403);
      await this.#setPassword(u.id, b.password);
      await this.db.query('update users set totp_enabled = false, totp_enc = null where id = $1', [u.id]);
      await this.db.query('delete from sessions where user_id = $1', [u.id]);
      await this.#start(c, u.id, false);
      return c.json({ ok: true });
    });

    /** Signs out. On a personal computer this also locks the keys until the next sign-in. */
    app.post('/logout', async (c) => {
      const s = await this.session(c);
      if (s) {
        await this.db.query('delete from sessions where token_hash = $1', [s.token_hash]);
        if (env.mode === 'local') this.vault.lock();
      }
      deleteCookie(c, COOKIE, { path: '/' });
      return c.json({ ok: true });
    });

    return app;
  }

  async #fail(userId: number) {
    await this.db.query(
      `update users set failed_attempts = case when failed_attempts >= 4 then 0 else failed_attempts + 1 end,
         locked_until = case when failed_attempts >= 4 then now() + interval '5 minutes' else locked_until end where id = $1`, [userId]);
  }

  async #checkCode(u: User, code: string) {
    if (u.locked_until && new Date(u.locked_until) > new Date())
      throw new AppError('too_many_attempts', 'Too many wrong codes. Wait five minutes, then try again.', 429);
    const secret = Buffer.from(this.vault.open(u.totp_enc!, `totp:${u.id}`), 'base64');
    const step = checkTotp(secret, code.replace(/\s/g, ''), u.totp_last_step);
    // The guard on totp_last_step makes each code single use, even for simultaneous requests.
    const used = step && (await this.db.query('update users set totp_last_step = $2, failed_attempts = 0 where id = $1 and totp_last_step < $2 returning id', [u.id, step])).length;
    if (!used) {
      await this.#fail(u.id);
      throw new AppError('bad_code', 'That code is not right. Check that your phone’s clock is correct and try the newest code.', 403);
    }
  }
}
