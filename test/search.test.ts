import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeNet, ready, until } from './helpers.ts';

afterEach(() => vi.unstubAllGlobals());

describe('finding creators', () => {
  const ai = (keywords: unknown[]) => ({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify({ intent: 'People who teach agents', keywords }) }] });
  const recent = new Date(Date.now() - 3 * 86_400_000).toISOString();

  it('goes from a description to ranked creators mapped to keywords', async () => {
    const t = await ready();
    const org = (await t.act('orgs.create', { name: 'Acme' })).id;
    const camp = (await t.act('campaigns.create', { org_id: org, name: 'L', criteria: { dev: { minLikes: 50 }, linkedin: { minFollowers: 1000 } } })).id;
    await expect(t.act('searches.plan', { mode: 'describe', text: 'people who teach agents' })).rejects.toMatchObject({ code: 'missing_key', action: { to: '/settings/integrations?focus=anthropic' } });
    await expect(t.act('searches.plan', { mode: 'keyword', text: 'x'.repeat(61) })).rejects.toThrow(/60/);

    const calls = fakeNet([
      [/anthropic\.com\/v1\/models/, () => ({ data: [{ id: 'claude-opus-5-6', type: 'model' }], has_more: false, first_id: null, last_id: null })],
      [/anthropic\.com\/v1\/messages/, () => ai([{ term: 'langgraph', priority: 95, category: 'Agents' }, { term: 'LangGraph', priority: 20, category: 'Agents' }, { term: 'tool calling', priority: 45, category: 'Agents' }])],
      [/api\.exa\.ai/, (_u, b) => ({ results: b.includeDomains[0] === 'dev.to'
        ? [{ url: 'https://dev.to/ana/langgraph-1', title: 'LangGraph', publishedDate: recent }, ...(b.query === 'langgraph' ? [{ url: 'https://dev.to/bo/x-2', title: 'X', publishedDate: recent }] : []), { url: 'https://dev.to/t/ai', title: 'Tag page' }]
        : [{ url: 'https://www.linkedin.com/in/cy', title: 'Cy', author: 'Cy Lee' }] })],
      [/dev\.to\/api\/articles/, (u) => [{ published_timestamp: recent, public_reactions_count: u.searchParams.get('username') === 'ana' ? 90 : 5, comments_count: 4, user: { name: u.searchParams.get('username') === 'ana' ? 'Ana Diaz' : 'Bo Li' } }]],
    ]);
    await t.act('integrations.save', { id: 'anthropic', fields: { apiKey: 'sk-ant-test-123456' } });
    await t.act('integrations.save', { id: 'exa', fields: { apiKey: 'exa-test-1234567' } });
    const plan = await t.act('searches.plan', { mode: 'describe', text: 'people who teach agents' });
    expect(plan.keywords.map((k: any) => [k.term, k.priority, k.category])).toEqual([['langgraph', 95, 'agents'], ['tool calling', 45, 'agents']]);
    expect(calls.find((c) => /messages/.test(c.url))!.body).toMatchObject({ model: 'claude-opus-5-6', output_config: { effort: 'low', format: { type: 'json_schema' } }, fallbacks: 'default' });

    const { id } = await t.act('searches.run', { campaign_id: camp, mode: 'describe', input: 'people who teach agents', intent: plan.intent, keywords: plan.keywords, platforms: ['dev', 'linkedin'] });
    await until(async () => (await t.act('searches.get', { id })).status === 'done');
    const s = await t.act('searches.get', { id });
    expect(s.results.map((r: any) => [r.name, r.verdict, r.keyword_ids.length])).toEqual(expect.arrayContaining([['Ana Diaz', 'match', 2], ['Bo Li', 'below', 1], ['Cy Lee', 'check', 2]]));
    expect(s.results[0].name).toBe('Ana Diaz');
    expect(s.results.at(-1).name).toBe('Bo Li'); // below the minimums, so last
    expect(s.unresolved).toBe(2);
    expect(s.notices.some((n: any) => /Bright Data/.test(n.text) && n.action.to.includes('brightdata'))).toBe(true);
    // The map works both ways: one creator to many keywords, one keyword to many creators.
    const [agents] = await t.act('keywords.list', {});
    expect([agents.term, agents.niches.map((n: any) => [n.term, n.creators])]).toEqual(['agents', [['langgraph', 3], ['tool calling', 2]]]);
    const ana = await t.act('creators.get', { id: s.results[0].creator_id });
    expect(ana.keywords[0]).toMatchObject({ category: 'agents', source: 'search', evidence_url: 'https://dev.to/ana/langgraph-1' });
    // Changing a minimum re-filters without searching again.
    const before = calls.length;
    await t.act('campaigns.update', { id: camp, criteria: { dev: { minLikes: 1 } } });
    expect((await t.act('searches.get', { id })).results.every((r: any) => r.verdict === 'match')).toBe(true);
    expect(calls.length).toBe(before);
  });

  it('keeps going when one platform fails, and falls back when YouTube runs out', async () => {
    const t = await ready();
    fakeNet([
      [/i18nLanguages/, () => ({})],
      [/youtube\/v3\/search/, () => new Response('{"error":{"errors":[{"reason":"quotaExceeded"}]}}', { status: 403 })],
      [/oembed/, () => ({ author_name: 'Vid Person', author_url: 'https://www.youtube.com/@vid' })],
      [/youtube\/v3\/channels/, () => ({ items: [{ id: 'UCabcdefghijklmnopqrstuv', snippet: { title: 'Vid Person', description: 'mail: hi@vid.example' }, statistics: { subscriberCount: '5000' }, contentDetails: {} }] })],
      [/api\.exa\.ai/, (_u, b) => b.includeDomains[0] === 'x.com' ? new Response('no', { status: 400 }) : { results: [{ url: 'https://www.youtube.com/watch?v=a1', title: 'V' }] }],
    ]);
    await t.act('integrations.save', { id: 'youtube', fields: { apiKey: 'yt-123456789012' } });
    await t.act('integrations.save', { id: 'exa', fields: { apiKey: 'exa-123456789012' } });
    const { id } = await t.act('searches.run', { input: 'mcp', keywords: [{ term: 'mcp', priority: 100 }], platforms: ['youtube', 'x'] });
    await until(async () => (await t.act('searches.get', { id })).status === 'done');
    const s = await t.act('searches.get', { id });
    expect(s.results[0]).toMatchObject({ name: 'Vid Person', profiles: [{ followers: 5000 }] });
    expect(s.notices.map((n: any) => n.text).join(' ')).toMatch(/daily search limit.*X: Exa returned an error|X: Exa returned an error.*daily search limit/s);
    expect((await t.act('creators.get', { id: s.results[0].creator_id })).contacts[0]).toMatchObject({ value: 'hi@vid.example', confidence: 'in public bio' });
  });

  it('polls slow collections and saves what comes back', async () => {
    const t = await ready(); let polls = 0;
    fakeNet([
      [/zone\/get_active_zones/, () => []], [/datasets\/v3\/trigger/, () => ({ snapshot_id: 's_1' })],
      [/progress/, () => ({ status: ++polls < 2 ? 'running' : 'ready' })],
      [/snapshot/, () => [{ url: 'https://x.com/ana', followers: 1200, profile_name: 'Ana', posts: [{ date_posted: recent, likes: 10, replies: 2, reposts: 3 }] }]],
    ]);
    await t.act('integrations.save', { id: 'brightdata', fields: { apiKey: 'bd-123456789012' } });
    const { id } = await t.act('creators.create', { name: 'Ana', profile_urls: ['https://x.com/ana'] });
    const pid = (await t.act('creators.get', { id })).profiles[0].id;
    let r = await t.act('creators.refresh', { profile_id: pid }); expect(r.done).toBe(false);
    r = await t.act('creators.refresh', { profile_id: pid, state: r.state }); expect(r.done).toBe(false);
    r = await t.act('creators.refresh', { profile_id: pid, state: r.state }); expect(r.done).toBe(true);
    expect((await t.act('creators.get', { id })).profiles[0]).toMatchObject({ followers: 1200, avg_engagement: 15 });
  });
});
