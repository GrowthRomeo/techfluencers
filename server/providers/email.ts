import { createHash } from 'node:crypto';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import type { Db } from '../db.ts';
import { AppError } from '../errors.ts';
import type { Vault } from '../vault.ts';
import { call, json } from './http.ts';
import { requireSecrets, type KeyRing } from './keys.ts';

export interface Smtp { host: string; port: number; user: string; pass: string }
export interface Account { id: number; kind: 'google' | 'microsoft' | 'smtp'; address: string; from_name: string; secret_enc: string }
export interface Mail { to: string; subject: string; text: string }

export const OAUTH = {
  google: { integration: 'google_oauth', label: 'Google', authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scope: 'openid email https://www.googleapis.com/auth/gmail.send', extra: { access_type: 'offline', prompt: 'consent' } },
  microsoft: { integration: 'microsoft_oauth', label: 'Microsoft', authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', scope: 'openid email offline_access https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/User.Read', extra: { prompt: 'select_account' } },
} as const;
export type OauthKind = keyof typeof OAUTH;

export const challenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

async function tokens(ring: KeyRing, kind: OauthKind, params: Record<string, string>) {
  const o = OAUTH[kind], app = await requireSecrets(ring, o.integration, `Connecting ${o.label} email`);
  return call(o.integration, o.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, ...params }) });
}

export async function finishOauth(ring: KeyRing, kind: OauthKind, code: string, verifier: string, redirect: string): Promise<{ address: string; refresh: string }> {
  const t = await tokens(ring, kind, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect });
  if (!t.refresh_token) throw new AppError('no_refresh', `${OAUTH[kind].label} did not give lasting access. Remove this app from your account’s connected apps and connect again.`);
  const auth = { headers: { authorization: `Bearer ${t.access_token}` } };
  const address = kind === 'google' ? (await call('google_oauth', 'https://openidconnect.googleapis.com/v1/userinfo', auth)).email
    : await call('microsoft_oauth', 'https://graph.microsoft.com/v1.0/me', auth).then((m) => m.mail ?? m.userPrincipalName);
  return { address, refresh: t.refresh_token };
}

export const smtpTransport = (s: Smtp) => nodemailer.createTransport({
  host: s.host, port: s.port, secure: s.port === 465,
  // Never send a password over an unencrypted connection to another machine.
  requireTLS: s.port !== 465 && !['localhost', '127.0.0.1'].includes(s.host),
  auth: s.user ? { user: s.user, pass: s.pass } : undefined, connectionTimeout: 15_000, socketTimeout: 30_000,
});

export async function sendMail(db: Db, vault: Vault, a: Account, m: Mail) {
  const secret = JSON.parse(vault.open(a.secret_enc, 'email-account'));
  const from = a.from_name ? { name: a.from_name, address: a.address } : a.address;
  if (a.kind === 'smtp') {
    try { await smtpTransport(secret).sendMail({ from, to: m.to, subject: m.subject, text: m.text }); }
    catch (err: any) { throw new AppError('smtp', err.responseCode ? `The mail server refused it: ${String(err.response).slice(0, 200)}` : `Could not reach the mail server (${err.code ?? 'no answer'}).`, 502); }
    return;
  }
  const t = await tokens({ db, vault }, a.kind, { grant_type: 'refresh_token', refresh_token: secret.refresh }).catch((e) => {
    if (e.httpStatus === 400 || e.httpStatus === 401) throw new AppError('reconnect', `${a.address} needs to be connected again.`, 400, { label: 'Reconnect email', to: '/settings/email' });
    throw e;
  });
  if (t.refresh_token && t.refresh_token !== secret.refresh) await db.query('update email_accounts set secret_enc = $2 where id = $1', [a.id, vault.seal(JSON.stringify({ refresh: t.refresh_token }), 'email-account')]);
  const auth = { authorization: `Bearer ${t.access_token}` };
  if (a.kind === 'google') {
    const raw = await new MailComposer({ from, to: m.to, subject: m.subject, text: m.text }).compile().build();
    await call('google_oauth', 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', json({ raw: raw.toString('base64url') }, auth));
  } else {
    await call('microsoft_oauth', 'https://graph.microsoft.com/v1.0/me/sendMail', json({ message: { subject: m.subject, body: { contentType: 'Text', content: m.text }, toRecipients: [{ emailAddress: { address: m.to } }] } }, auth));
  }
}
