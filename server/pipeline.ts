import type { Platform } from '../shared/catalog.ts';
import { PLATFORMS } from '../shared/catalog.ts';
import { integration } from '../shared/integrations.ts';
import { saveStats } from './actions/creators.ts';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';
import { discover } from './providers/discover.ts';
import { BATCH, enrich, enricherFor, type EnrichState, type Target } from './providers/enrich.ts';
import { ProviderError } from './providers/http.ts';
import { creatorForProfile, refreshCreators } from './store.ts';
import type { Vault } from './vault.ts';

/**
 * Runs searches in small saved steps, so a restart picks up where it stopped:
 *   discover  one per keyword and platform. Finds content, resolves the author, links creator and keyword
 *   enrich    one per batch of profiles. Reads followers, engagement and posting activity
 */
export interface Notice { text: string; action?: { label: string; to: string } }
interface Task { id: number; search_id: number; kind: 'discover' | 'enrich'; platform: Platform; payload: any; state: EnrichState; attempts: number }

const CONCURRENCY = 4, MAX_ATTEMPTS = 3;
/** Measuring profiles costs money, so only the best matches on each platform are measured. */
export const MAX_ENRICH = 75;
const FRESH_DAYS = 7;

export class Pipeline {
  #running = 0; #timer: NodeJS.Timeout | null = null;
  constructor(readonly db: Db, readonly vault: Vault, private background: boolean) {}

  /** Starts work if there is any. Safe to call often. */
  wake() {
    if (!this.background || this.vault.locked) return;
    if (this.#timer) { clearTimeout(this.#timer); this.#timer = null; }
    while (this.#running < CONCURRENCY) {
      this.#running++;
      this.#drain(Infinity).catch((e) => console.error('Search worker stopped:', e.message)).finally(() => { this.#running--; if (!this.#running) void this.#sleep(); });
    }
  }
  stop() { if (this.#timer) clearTimeout(this.#timer); this.background = false; }

  async #sleep() {
    const waiting = await this.db.query(`select 1 from search_tasks t join searches s on s.id = t.search_id where s.status = 'running' and t.status in ('pending','running') limit 1`).catch(() => []);
    if (waiting.length && this.background && !this.#timer) this.#timer = setTimeout(() => { this.#timer = null; this.wake(); }, 3000);
  }

  /** Serverless hosts call this from a request, for a limited time. */
  async pump(ms: number) {
    if (this.vault.locked) return;
    const until = Date.now() + ms;
    await Promise.all(Array.from({ length: CONCURRENCY }, () => this.#drain(until)));
  }

  async #drain(until: number) {
    while (Date.now() < until && !this.vault.locked) {
      const task = await this.#claim();
      if (!task) return;
      await this.#run(task);
    }
  }

  async #claim(): Promise<Task | undefined> {
    return (await this.db.query<Task>(`
      update search_tasks set status = 'running', claimed_at = now(), attempts = attempts + 1 where id = (
        select t.id from search_tasks t join searches s on s.id = t.search_id where s.status = 'running'
          and ((t.status = 'pending' and t.run_after <= now()) or (t.status = 'running' and t.claimed_at < now() - interval '5 minutes'))
        order by t.id limit 1 for update of t skip locked) returning id, search_id, kind, platform, payload, state, attempts`))[0];
  }

  async #run(t: Task) {
    try {
      if (t.kind === 'discover') await this.#discover(t);
      else if (!(await this.#enrich(t))) return; // still collecting, checked again later
      await this.db.query(`update search_tasks set status = 'done' where id = $1`, [t.id]);
    } catch (err) {
      if (err instanceof AppError && err.code === 'locked') { await this.db.query(`update search_tasks set status = 'pending', attempts = attempts - 1 where id = $1`, [t.id]); return; }
      const again = err instanceof ProviderError && err.retryable && t.attempts < MAX_ATTEMPTS;
      if (again) { await this.db.query(`update search_tasks set status = 'pending', run_after = now() + $2 * interval '1 second' where id = $1`, [t.id, 8 * t.attempts ** 2]); return; }
      const known = err instanceof AppError;
      if (!known) console.error(`Search step ${t.id} failed:`, err);
      const message = known ? err.message : 'Something went wrong in this step.';
      await this.db.query(`update search_tasks set status = 'failed', error = $2 where id = $1`, [t.id, message]);
      await this.notice(t.search_id, { text: `${PLATFORMS[t.platform].label}: ${message}`, action: known ? err.action : undefined });
    }
    await this.#advance(t.search_id);
  }

  async notice(searchId: number, n: Notice) {
    await this.db.query(`update searches set notices = notices || $2::jsonb where id = $1 and not notices @> $2::jsonb`, [searchId, JSON.stringify([n])]);
  }

  async #discover(t: Task) {
    const { keyword_id, term, limit } = t.payload;
    const { hits, notice } = await discover(this, t.platform, term, limit);
    if (notice) await this.notice(t.search_id, { text: notice });
    let unresolved = 0; const touched = new Set<number>();
    for (const h of hits) {
      if (!h.profile) { unresolved++; continue; }
      const c = await creatorForProfile(this.db, h.profile, h.name, 'search');
      await this.db.query('insert into search_hits (search_id, keyword_id, profile_id, url, title, published_at) values ($1,$2,$3,$4,$5,$6) on conflict do nothing', [t.search_id, keyword_id, c.profileId, h.url, h.title, h.publishedAt]);
      await this.db.query(`insert into creator_keywords (creator_id, keyword_id, source, evidence_url, evidence_title, platform) values ($1,$2,'search',$3,$4,$5) on conflict do nothing`, [c.creatorId, keyword_id, h.url, h.title, t.platform]);
      if (h.publishedAt) await this.db.query('update creator_profiles set last_post_at = greatest(last_post_at, $2::timestamptz) where id = $1', [c.profileId, h.publishedAt]);
      touched.add(c.creatorId);
    }
    await refreshCreators(this.db, [...touched]);
    if (unresolved) await this.db.query('update searches set unresolved = unresolved + $2 where id = $1', [t.search_id, unresolved]);
  }

  async #enrich(t: Task): Promise<boolean> {
    const targets = await this.db.query<Target>('select p.id, p.handle, p.url, p.external_id, c.name from creator_profiles p join creators c on c.id = p.creator_id where p.id = any($1::int[])', [t.payload.profile_ids]);
    if (!targets.length) return true;
    const r = await enrich(this, t.platform, targets, t.state);
    if (r.state) {
      await this.db.query(`update search_tasks set status = 'pending', attempts = 0, state = $2, run_after = now() + interval '12 seconds' where id = $1`, [t.id, JSON.stringify(r.state)]);
      return false;
    }
    for (const p of targets) {
      const s = r.stats?.get(p.id);
      if (s) await saveStats(this, p.id, s, r.source);
      else await this.db.query(`update creator_profiles set enriched_at = now(), enrich_source = $2, enrich_error = 'No public data found' where id = $1`, [p.id, r.source]);
    }
    return true;
  }

  /** Moves a search from discovery to measuring, then to done. */
  async #advance(searchId: number) {
    const ready = await this.db.tx(async (tx) => {
      const [s] = await tx.query<{ enrich_planned: boolean }>(`select enrich_planned from searches where id = $1 and status = 'running' for update`, [searchId]);
      if (!s) return null;
      const [{ open }] = await tx.query<{ open: number }>(`select count(*)::int open from search_tasks where search_id = $1 and status in ('pending','running')`, [searchId]);
      if (open) return null;
      if (s.enrich_planned) { await tx.query(`update searches set status = 'done', finished_at = now() where id = $1`, [searchId]); return null; }
      await tx.query('update searches set enrich_planned = true where id = $1', [searchId]);
      return tx.query<{ id: number; platform: Platform }>(`
        select id, platform from (select p.id, p.platform, row_number() over (partition by p.platform order by w.weight desc, p.id) n from creator_profiles p
          join (select h.profile_id, sum(distinct sk.priority) weight from search_hits h join search_keywords sk on sk.search_id = h.search_id and sk.keyword_id = h.keyword_id where h.search_id = $1 group by 1) w on w.profile_id = p.id
          where p.enriched_at is null or p.enriched_at < now() - interval '${FRESH_DAYS} days') x where n <= ${MAX_ENRICH} order by platform, n`, [searchId]);
    });
    if (!ready) return;
    for (const platform of new Set(ready.map((r) => r.platform))) {
      const e = await enricherFor(this, platform);
      if (!e) continue;
      if ('missing' in e) {
        const label = integration(e.missing)!.label;
        await this.notice(searchId, { text: `${PLATFORMS[platform].label} followers and engagement were not checked. That needs a ${label} API key.`, action: { label: `Add ${label} key in Settings`, to: `/settings/integrations?focus=${e.missing}` } });
        continue;
      }
      const ids = ready.filter((r) => r.platform === platform).map((r) => r.id), size = BATCH[platform] ?? 10;
      for (let i = 0; i < ids.length; i += size) await this.db.query(`insert into search_tasks (search_id, kind, platform, payload) values ($1,'enrich',$2,$3)`, [searchId, platform, JSON.stringify({ profile_ids: ids.slice(i, i + size) })]);
    }
    await this.#advance(searchId);
  }
}
