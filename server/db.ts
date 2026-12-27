import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { env } from './env.ts';
import { MIGRATIONS } from './schema.ts';

export interface Db {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// Same value shapes from both drivers: int8 -> number, date -> 'YYYY-MM-DD', timestamptz -> ISO string.
const parsers: Record<number, (v: string) => unknown> = {
  20: Number,
  1700: Number,
  1082: (v) => v,
  1184: (v) => new Date(v).toISOString(),
};

/** Embedded Postgres. Needs no install and stores its files in `dir` (in memory when omitted). `snapshot` starts from a saved copy. */
export async function openLocal(dir?: string, snapshot?: Blob): Promise<Db & { dump(): Promise<Blob> }> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm');
  if (dir) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const pg = await PGlite.create({ dataDir: dir, loadDataDir: snapshot, extensions: { pg_trgm }, parsers });
  const wrap = (c: { query: (s: string, p?: any[]) => Promise<{ rows: any[] }> }, nested = false): Db => ({
    query: async (s, p) => (await c.query(s, p as any[])).rows,
    tx: (fn) => (nested ? fn(wrap(c, true)) : pg.transaction((t) => fn(wrap(t as any, true))) as Promise<any>),
    close: () => pg.close(),
  });
  return { ...wrap(pg as any), dump: () => pg.dumpDataDir('none') };
}

export async function openPostgres(url: string): Promise<Db> {
  const { default: pg } = await import('pg');
  const types = { getTypeParser: (oid: number, format?: any) => parsers[oid] ?? pg.types.getTypeParser(oid, format) };
  const pool = new pg.Pool({
    connectionString: url,
    max: env.serverless ? 3 : 10,
    types: types as any,
    ssl: env.databaseSsl === 'no-verify' ? { rejectUnauthorized: false } : undefined,
  });
  pool.on('error', (err) => console.error('Database connection lost:', err.message));
  const wrap = (c: { query: (s: string, p?: any[]) => Promise<{ rows: any[] }> }, nested = false): Db => ({
    query: async (s, p) => (await c.query(s, p as any[])).rows,
    async tx(fn) {
      if (nested) return fn(wrap(c, true));
      const client = await pool.connect();
      try {
        await client.query('begin');
        const out = await fn(wrap(client, true));
        await client.query('commit');
        return out;
      } catch (err) {
        await client.query('rollback').catch(() => {});
        throw err;
      } finally { client.release(); }
    },
    close: () => pool.end(),
  });
  return wrap(pool);
}

export async function migrate(db: Db) {
  await db.tx(async (t) => {
    await t.query('select pg_advisory_xact_lock(727401)');
    await t.query('create table if not exists schema_version (version int primary key, applied_at timestamptz not null default now())');
    const [{ v }] = await t.query<{ v: number }>('select coalesce(max(version), 0)::int as v from schema_version');
    for (let i = v; i < MIGRATIONS.length; i++) {
      for (const stmt of MIGRATIONS[i].split(/;\s*\n/).map((s) => s.trim()).filter(Boolean)) await t.query(stmt);
      await t.query('insert into schema_version (version) values ($1)', [i + 1]);
    }
  });
}

/** The embedded database allows one process at a time, so refuse to open it twice. */
function claimDir(dir: string) {
  mkdirSync(path.dirname(dir), { recursive: true, mode: 0o700 });
  const file = `${dir}.lock`;
  try {
    const pid = Number(readFileSync(file, 'utf8'));
    if (pid && pid !== process.pid) {
      try { process.kill(pid, 0); } catch { rmSync(file, { force: true }); }
    }
  } catch { /* no lock yet */ }
  try { writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 }); }
  catch { throw new Error(`Techfluencers is already running with the database in ${dir}. Close it first, or set DATA_DIR to another folder.`); }
  process.on('exit', () => rmSync(file, { force: true }));
}

export async function openDb(): Promise<Db> {
  if (!env.databaseUrl) claimDir(env.dataDir);
  const db = env.databaseUrl ? await openPostgres(env.databaseUrl) : await openLocal(env.dataDir);
  await migrate(db);
  return db;
}
