import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { migrate, openLocal } from '../server/db.ts';

export const SNAPSHOT = 'node_modules/.cache/techfluencers-test-db.tar';

/** Builds one migrated database before the run. Each test loads its own copy, which is far quicker than starting from nothing. */
export async function setup() {
  const db = await openLocal();
  await migrate(db);
  mkdirSync('node_modules/.cache', { recursive: true });
  writeFileSync(SNAPSHOT, Buffer.from(await (await db.dump()).arrayBuffer()));
  await db.close();
}
export const teardown = () => rmSync(SNAPSHOT, { force: true });
