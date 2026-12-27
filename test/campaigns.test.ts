import { describe, expect, it } from 'vitest';
import { ready } from './helpers.ts';

describe('campaign money and results', () => {
  it('counts running totals once and works out ROI', async () => {
    const t = await ready();
    const org = (await t.act('orgs.create', { name: 'Acme' })).id;
    const ana = (await t.act('creators.create', { name: 'Ana' })).id, bo = (await t.act('creators.create', { name: 'Bo' })).id;
    const id = (await t.act('campaigns.create', { org_id: org, name: 'L', platforms: { youtube: ['views'], website: ['signups', 'revenue'] }, metric_values: { signups: 50 } })).id;
    await t.act('campaigns.add_creators', { campaign_id: id, creator_ids: [ana, bo] });
    expect((await t.act('campaigns.get', { id })).totals).toMatchObject({ committed_cents: 0, value_cents: null, roi: null });
    await t.act('campaigns.update_creator', { campaign_id: id, creator_id: ana, stage: 'contracted', agreed_price_cents: 200_000 });
    await t.act('campaigns.update_creator', { campaign_id: id, creator_id: bo, stage: 'negotiating', agreed_price_cents: 900_000 }); // not committed yet
    const rec = (creator_id: number, recorded_on: string, metric: string, value: number) => t.act('metrics.record', { campaign_id: id, creator_id, recorded_on, entries: [{ platform: 'website', metric, value }] });
    await rec(ana, '2026-12-01', 'signups', 10); await rec(ana, '2026-12-10', 'signups', 60); await rec(ana, '2026-12-10', 'revenue', 1000); await rec(bo, '2026-12-10', 'signups', 20);
    const c = await t.act('campaigns.get', { id });
    expect(c.totals).toMatchObject({ committed_cents: 200_000, value_cents: 500_000, roi: 1.5 });
    expect(c.results.find((r: any) => r.metric === 'signups').value).toBe(80);
    expect(c.creators.find((x: any) => x.creator_id === ana)).toMatchObject({ value_cents: 400_000, roi: 1 });
    await expect(t.act('metrics.record', { campaign_id: id, entries: [{ platform: 'youtube', metric: 'stars', value: 1 }] })).rejects.toThrow(/does not have/);
    await t.act('campaigns.update', { id, platforms: { youtube: ['views'], x: ['likes'], website: ['signups'] } }); // platforms can be added later
    const h = (await t.act('creators.get', { id: ana })).campaigns[0];
    expect(h).toMatchObject({ org_name: 'Acme', agreed_price_cents: 200_000, stage: 'contracted' });
  });

  it('drafts one email each, skips people who should not be written to, and never sends twice', async () => {
    const t = await ready();
    const ids = [] as number[];
    for (const [name, email] of [['Ana Diaz', 'ana@example.com'], ['Bo', undefined], ['Cy', 'cy@example.com']] as const) ids.push((await t.act('creators.create', { name, email })).id);
    await t.act('creators.update', { id: ids[2], do_not_contact: true });
    const sent: string[] = [];
    const { createServer } = await import('node:net');
    const srv = createServer((s) => { let data = false; s.write('220 x\r\n'); s.on('data', (d) => { for (const l of d.toString().split('\r\n').filter(Boolean)) { if (data) { sent.push(l); if (l === '.') { data = false; s.write('250 ok\r\n'); } } else if (/^DATA/.test(l)) { data = true; s.write('354 go\r\n'); } else if (/^QUIT/.test(l)) s.end('221 bye\r\n'); else s.write('250 ok\r\n'); } }); s.on('error', () => {}); });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const acc = (await t.act('email.connect_smtp', { address: 'me@example.com', from_name: 'Dev', host: '127.0.0.1', port: (srv.address() as any).port, user: '', pass: '' })).id;
    const d = await t.act('messages.draft', { creator_ids: ids, account_id: acc, subject: 'Hello {{first_name}}', body: 'Hi {{name}}' });
    expect(d.drafts).toHaveLength(1);
    expect(d.skipped).toEqual([{ name: 'Bo', reason: 'no email address' }, { name: 'Cy', reason: 'marked do not contact' }]);
    expect(JSON.stringify(await t.db.query('select * from messages'))).not.toContain('ana@example.com');
    const [a, b] = await Promise.all([t.act('messages.send', { ids: d.drafts }), t.act('messages.send', { ids: d.drafts })]);
    expect(a.sent + b.sent).toBe(1);
    expect(sent.filter((l) => l === 'Subject: Hello Ana')).toHaveLength(1);
    srv.close();
  });
});
