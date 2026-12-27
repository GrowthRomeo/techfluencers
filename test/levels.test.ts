import { describe, expect, it } from 'vitest';
import { ready } from './helpers.ts';

describe('levels and keywords', () => {
  it('keeps one master record linked to organizations, categories and creators', async () => {
    const t = await ready();
    const acme = (await t.act('orgs.create', { name: 'Acme' })).id, beta = (await t.act('orgs.create', { name: 'Beta' })).id;
    await t.act('keywords.create', { term: 'langgraph', category: 'agents' });
    const ana = (await t.act('creators.create', { name: 'Ana', profile_urls: ['https://x.com/ana'], keywords: ['langgraph', 'rust'] })).id;
    const camp = (await t.act('campaigns.create', { org_id: acme, name: 'Launch' })).id;
    await t.act('campaigns.add_creators', { campaign_id: camp, creator_ids: [ana] });

    // Joining a campaign links the creator, their niche keyword and its category to the organization.
    const tree = await t.act('keywords.list', { org_id: acme });
    expect(tree.map((k: any) => [k.term, k.niches.map((n: any) => `${n.term}:${n.creators}`)])).toEqual([['agents', ['langgraph:1']], ['rust', []]]);
    expect((await t.act('creators.list', { org_id: acme })).total).toBe(1);
    expect((await t.act('creators.list', { org_id: beta })).total).toBe(0);
    const agents = tree[0].id;
    expect((await t.act('creators.list', { keyword_id: agents })).total).toBe(1);
    expect((await t.act('creators.list', { q: 'agents' })).total).toBe(1);
    expect((await t.act('campaigns.list')).map((c: any) => c.org_name)).toEqual(['Acme']);

    await expect(t.act('keywords.update', { id: agents, parent_id: tree[1].id })).rejects.toThrow(/niche keywords/);
    await expect(t.act('keywords.update', { id: tree[1].id, parent_id: tree[0].niches[0].id })).rejects.toThrow(/category/);
    await expect(t.act('creators.set_orgs', { creator_ids: [ana], org_id: acme, member: false })).rejects.toThrow(/campaign/);
    await t.act('orgs.delete', { id: acme });
    expect((await t.act('creators.list')).total).toBe(1);
  });

  it('merges two records of one person without losing campaigns', async () => {
    const t = await ready();
    const org = (await t.act('orgs.create', { name: 'Acme' })).id, camp = (await t.act('campaigns.create', { org_id: org, name: 'L' })).id;
    const a = (await t.act('creators.create', { name: 'Ana', profile_urls: ['https://x.com/ana'], keywords: ['rust'] })).id;
    const b = (await t.act('creators.create', { name: 'Ana D', profile_urls: ['https://dev.to/ana'], keywords: ['rust', 'wasm'], email: 'ana@example.com' })).id;
    await t.act('campaigns.add_creators', { campaign_id: camp, creator_ids: [b] });
    await t.act('creators.merge', { keep_id: a, remove_id: b });
    const c = await t.act('creators.get', { id: a });
    expect([c.profiles.length, c.keywords.length, c.contacts.length, c.campaigns.length]).toEqual([2, 2, 1, 1]);
    await expect(t.act('creators.create', { name: 'X', profile_urls: ['https://twitter.com/ANA'] })).rejects.toThrow(/already belongs to Ana/);
  });

  it('pages through creators in a stable order', async () => {
    const t = await ready();
    await t.db.query(`insert into creators (name, max_followers) select 'c' || g, case when g % 7 = 0 then null else g % 50 end from generate_series(1, 500) g`);
    for (const sort of ['followers', 'engagement', 'newest', 'name']) {
      const seen = new Set<number>(); let cursor: string | undefined;
      do { const p = await t.act('creators.list', { sort, limit: 90, cursor }); p.items.forEach((x: any) => seen.add(x.id)); cursor = p.next ?? undefined; } while (cursor);
      expect(seen.size).toBe(500);
    }
  });
});
