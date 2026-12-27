import { afterEach, describe, expect, it, vi } from 'vitest';
import { codeNow, fakeNet, PASSWORD, ready, start, until } from './helpers.ts';

afterEach(() => vi.unstubAllGlobals());

describe('sign-in and key safety', () => {
  it('locks the keys after a restart until someone signs in', async () => {
    const a = await ready();
    fakeNet([[/i18nLanguages/, () => ({ items: [] })]]);
    await a.act('integrations.save', { id: 'youtube', fields: { apiKey: 'yt-secret-key-123456' } });
    const [row] = await a.db.query('select * from integrations');
    expect(JSON.stringify(row)).not.toContain('yt-secret-key');
    expect(JSON.stringify(await a.act('integrations.list'))).not.toContain('yt-secret-key');
    const token = (await a.act('tokens.create', { name: 'cli', scope: 'read' })).token;

    const b = await start(a.db); // same database, fresh process
    expect(b.vault.locked).toBe(true);
    expect((await b.send('/api/auth/state')).body).toMatchObject({ setupNeeded: false, signedIn: false });
    const r = await b.send('/api/actions/integrations.save', { id: 'exa', fields: { apiKey: 'x' } }, { authorization: `Bearer ${token}` });
    expect(r.status).toBe(403);
    expect((await b.send('/api/auth/login', { email: 'dev@example.com', password: 'wrong password!' })).status).toBe(401);
    expect(b.vault.locked).toBe(true);
    expect((await b.send('/api/auth/login', { email: 'DEV@example.com', password: PASSWORD })).status).toBe(200);
    expect(b.vault.locked).toBe(false);
    await b.send('/api/auth/logout', {});
    expect(b.vault.locked).toBe(true);
  });

  it('asks for a two-factor code on every new sign-in and limits guesses', async () => {
    const t = await ready();
    const { secret } = (await t.send('/api/auth/totp/start', {})).body;
    expect((await t.send('/api/auth/totp/enable', { code: codeNow(secret, -1) })).status).toBe(200);
    t.signOutCookie();
    await t.send('/api/auth/login', { email: 'dev@example.com', password: PASSWORD });
    expect((await t.send('/api/auth/state')).body.pending).toBe('totp');
    expect((await t.send('/api/actions/orgs.list', {})).status).toBe(401);
    expect((await t.send('/api/auth/password', { current: PASSWORD, next: 'another long one' })).status).toBe(403);
    expect((await t.send('/api/auth/totp/verify', { code: codeNow(secret, -1) })).status).toBe(403); // already used
    expect((await t.send('/api/auth/totp/verify', { code: codeNow(secret) })).status).toBe(200);
    expect((await t.send('/api/actions/orgs.list', {})).status).toBe(200);
    for (let i = 0; i < 5; i++) { t.signOutCookie(); await t.send('/api/auth/login', { email: 'dev@example.com', password: PASSWORD }); await t.send('/api/auth/totp/verify', { code: '000000' }); }
    expect((await t.send('/api/auth/totp/verify', { code: codeNow(secret, 1) })).status).toBe(429);
  });

  it('recovers with the recovery key and keeps saved keys readable', async () => {
    const a = await ready();
    const [{ id }] = [await a.act('creators.create', { name: 'Ana', email: 'ana@example.com' })];
    const b = await start(a.db);
    expect((await b.send('/api/auth/recover', { email: 'dev@example.com', recoveryKey: 'WRONG', password: 'brand new password' })).status).toBe(403);
    expect((await b.send('/api/auth/recover', { email: 'dev@example.com', recoveryKey: a.recoveryKey, password: 'brand new password' })).status).toBe(200);
    expect((await b.act('creators.get', { id })).contacts[0].value).toBe('ana@example.com');
  });

  it('blocks forged requests, foreign hosts and a second setup', async () => {
    const t = await ready();
    expect((await t.send('/api/actions/orgs.list', {}, { 'x-techfluencers': '' })).status).toBe(403);
    expect((await t.send('/api/auth/state', undefined, { host: 'evil.example' })).status).toBe(403);
    expect((await t.send('/api/auth/setup', { email: 'b@example.com', name: 'B', password: PASSWORD })).status).toBe(409);
  });
});
