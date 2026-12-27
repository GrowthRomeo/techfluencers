import type { z } from 'zod';
import type { Db } from './db.ts';
import type { Vault } from './vault.ts';

export type Scope = 'read' | 'write' | 'send' | 'admin';

export interface Ctx {
  db: Db;
  vault: Vault;
  user: { id: number; name: string; email: string; role: 'admin' | 'member' };
  /** Public address of this install, used for sign-in redirects. */
  origin: string;
}

export interface Action<I extends z.ZodType = z.ZodType, O = unknown> {
  description: string;
  /** `send` contacts people outside the app. `admin` is never available to API tokens or MCP. */
  scope: Scope;
  input: I;
  run(ctx: Ctx, input: z.output<I>): Promise<O>;
  /** Set to false to keep an action out of MCP. */
  mcp?: false;
}

/** Every capability is one action. The web app, the HTTP API and MCP all call the same code. */
export const action = <I extends z.ZodType, O>(a: Action<I, O>) => a;

const RANK: Record<Scope, number> = { read: 0, write: 1, send: 2, admin: 3 };
export const allows = (have: Scope, need: Scope) => RANK[have] >= RANK[need];

export async function log(ctx: Ctx, text: string, at: { org_id?: number | null; campaign_id?: number | null; creator_id?: number | null } = {}) {
  await ctx.db.query('insert into activity (org_id, campaign_id, creator_id, user_id, text) values ($1,$2,$3,$4,$5)',
    [at.org_id ?? null, at.campaign_id ?? null, at.creator_id ?? null, ctx.user.id, text]);
}

/** Builds `set a = $2, b = $3` from the defined fields. Column names come from code, never from input. */
export function setClause(fields: Record<string, unknown>, from = 2): { sql: string; params: unknown[] } {
  const keys = Object.keys(fields).filter((k) => fields[k] !== undefined);
  return { sql: keys.map((k, i) => `${k} = $${i + from}`).join(', '), params: keys.map((k) => fields[k]) };
}
