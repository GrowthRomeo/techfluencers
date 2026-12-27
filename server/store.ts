import type { Db } from './db.ts';
import type { ProfileRef } from './providers/profile-url.ts';
import type { Vault } from './vault.ts';

/** Recomputes the summary columns that make the creator list fast. Call after changing profiles or keywords. */
export async function refreshCreators(db: Db, ids: number[]) {
  if (!ids.length) return;
  await db.query(`
    update creators c set
      max_followers = p.max_followers, best_engagement = p.best_engagement, last_post_at = p.last_post_at,
      platforms = coalesce(p.platforms, '{}'), updated_at = now(),
      search_text = lower(concat_ws(' ', c.name, c.headline, c.company, c.location, left(c.bio, 300), p.handles, k.terms))
    from unnest($1::int[]) as t(id)
    left join lateral (select max(followers) max_followers, max(avg_engagement) best_engagement, max(last_post_at) last_post_at,
        array_agg(distinct platform) platforms, string_agg(handle, ' ') handles from creator_profiles where creator_id = t.id) p on true
    left join lateral (select string_agg(concat_ws(' ', kw.term, cat.term), ' ') terms from creator_keywords ck
        join keywords kw on kw.id = ck.keyword_id left join keywords cat on cat.id = kw.parent_id where ck.creator_id = t.id) k on true
    where c.id = t.id`, [ids]);
}

/** Finds the creator who owns a profile, or adds them to the master list. */
export async function creatorForProfile(db: Db, ref: ProfileRef, name: string | null, source: string): Promise<{ creatorId: number; profileId: number; isNew: boolean }> {
  const find = () => db.query<{ id: number; creator_id: number }>('select id, creator_id from creator_profiles where platform = $1 and lower(handle) = lower($2)', [ref.platform, ref.handle]);
  const [hit] = await find();
  if (hit) return { creatorId: hit.creator_id, profileId: hit.id, isNew: false };
  return db.tx(async (t) => {
    const [c] = await t.query<{ id: number }>('insert into creators (name, source) values ($1, $2) returning id', [name || ref.handle.replace(/^(company|users|authors)\//, ''), source]);
    const [p] = await t.query<{ id: number }>(
      'insert into creator_profiles (creator_id, platform, handle, url, external_id) values ($1,$2,$3,$4,$5) on conflict (platform, lower(handle)) do nothing returning id',
      [c.id, ref.platform, ref.handle, ref.url, ref.externalId ?? null]);
    if (p) return { creatorId: c.id, profileId: p.id, isNew: true };
    // Another task added the same profile first.
    await t.query('delete from creators where id = $1', [c.id]);
    const [other] = await t.query<{ id: number; creator_id: number }>('select id, creator_id from creator_profiles where platform = $1 and lower(handle) = lower($2)', [ref.platform, ref.handle]);
    return { creatorId: other.creator_id, profileId: other.id, isNew: false };
  });
}

/** Master keyword row for a term, created when new. A category is only set on keywords that have none. */
export async function keywordId(db: Db, term: string, category?: string | null): Promise<number> {
  const get = async (t: string) => (await db.query<{ id: number; parent_id: number | null }>(
    `insert into keywords (term) values ($1) on conflict (lower(term)) do update set term = keywords.term returning id, parent_id`, [t.trim()]))[0];
  const kw = await get(term);
  if (category?.trim() && category.trim().toLowerCase() !== term.trim().toLowerCase() && !kw.parent_id) {
    const cat = await get(category);
    // Two levels only: a category cannot sit under another keyword, and a category cannot become a niche.
    await db.query(`update keywords set parent_id = $2 where id = $1 and parent_id is null
      and not exists (select 1 from keywords where parent_id = $1) and exists (select 1 from keywords where id = $2 and parent_id is null)`, [kw.id, cat.id]);
  }
  return kw.id;
}

export async function linkOrg(db: Db, orgId: number, ids: { creators?: number[]; keywords?: number[] }) {
  if (ids.creators?.length) await db.query('insert into org_creators (org_id, creator_id) select $1, unnest($2::int[]) on conflict do nothing', [orgId, ids.creators]);
  if (ids.keywords?.length) await db.query(`insert into org_keywords (org_id, keyword_id)
    select $1, x from (select unnest($2::int[]) x union select parent_id from keywords where id = any($2::int[]) and parent_id is not null) s on conflict do nothing`, [orgId, ids.keywords]);
}

export async function saveContacts(db: Db, vault: Vault, creatorId: number, items: { kind: 'email' | 'phone'; value: string; confidence?: string | null }[], source: string) {
  let added = 0;
  for (const i of items) {
    const value = i.kind === 'email' ? i.value.trim().toLowerCase() : i.value.trim();
    added += (await db.query(`insert into contacts (creator_id, kind, value_enc, value_hash, source, confidence) values ($1,$2,$3,$4,$5,$6)
      on conflict do nothing returning id`, [creatorId, i.kind, vault.seal(value, 'contact'), vault.fingerprint(value), source, i.confidence ?? null])).length;
  }
  return added;
}

export const emailsIn = (text?: string | null) => [...new Set((text ?? '').match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g) ?? [])].slice(0, 3);
