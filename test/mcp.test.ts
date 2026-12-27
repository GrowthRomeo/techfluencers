import { describe, expect, it } from 'vitest';
import { ready } from './helpers.ts';

describe('API tokens and MCP', () => {
  it('limits each token to its access level', async () => {
    const t = await ready();
    const mcp = async (scope: string, method: string, params: unknown = {}) => {
      const { token } = await t.act('tokens.create', { name: scope, scope });
      return (await t.send('/mcp', { jsonrpc: '2.0', id: 1, method, params }, { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' })).body;
    };
    const names = async (s: string) => (await mcp(s, 'tools/list')).result.tools.map((x: any) => x.name) as string[];
    const read = await names('read'), write = await names('write'), send = await names('send');
    expect(read).toContain('creators_list'); expect(read).not.toContain('campaigns_create');
    expect(write).toContain('campaigns_create'); expect(write).not.toContain('messages_send'); expect(send).toContain('messages_send');
    expect(send.some((n) => /tokens|users|integrations_save|orgs_delete/.test(n))).toBe(false);
    const r = await mcp('write', 'tools/call', { name: 'orgs_create', arguments: { name: 'Via MCP' } });
    expect(r.result.isError).toBeFalsy();
    expect((await t.act('orgs.list')).map((o: any) => o.name)).toEqual(['Via MCP']);
    expect((await t.send('/mcp', {}, { authorization: 'Bearer tf_nope' })).status).toBe(401);
  });
  it('loads and removes sample data cleanly', async () => {
    const t = await ready();
    await t.act('sample.load');
    const d = await t.act('dashboard.summary'); expect(d.campaigns.length).toBe(3); expect(d.due[0].org_name).toMatch(/sample/);
    await t.act('sample.remove');
    expect((await t.act('dashboard.summary')).counts).toMatchObject({ creators: 0, keywords: 0, campaigns: 0, organizations: 0 });
  });
});
