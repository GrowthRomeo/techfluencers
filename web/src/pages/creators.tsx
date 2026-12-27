import { useState } from 'react';
import { Star, Upload } from 'lucide-react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { PLATFORMS, PLATFORM_IDS, type Platform } from '../../../shared/catalog.ts';
import { api, showError, useAct, useApi, type In, type Out } from '../api.ts';
import { BulkBar } from '../bulk.tsx';
import { ago, compact, plural } from '../format.ts';
import { useScope } from '../scope.tsx';
import { Avatar, Dialog, Empty, Field, Form, Loading, PlatformTag, Problem, useDebounced, useSelection } from '../ui.tsx';

export function Creators() {
  const { orgId, org } = useScope();
  const [q, setQ] = useSearchParams();
  const get = (k: string) => q.get(k) ?? '';
  const put = (k: string, v: string) => setQ((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const [text, setText] = useState(get('q'));
  const search = useDebounced(text.trim());
  const num = (k: string) => (get(k) ? Number(get(k)) : undefined);
  const filters: In<'creators.export'> = { org_id: orgId, q: search || undefined, platform: (get('platform') || undefined) as Platform | undefined, keyword_id: num('keyword'), group_id: num('group'), min_followers: num('followers'), min_engagement: num('engagement'), active_within_days: num('active'), starred: get('starred') ? true : undefined };
  const sort = (get('sort') || 'followers') as 'followers';
  const list = useInfiniteQuery<Out<'creators.list'>, Error>({ queryKey: ['creators.list', filters, sort], queryFn: ({ pageParam }) => api('creators.list', { ...filters, sort, cursor: pageParam as string | undefined }), initialPageParam: undefined, getNextPageParam: (l) => l.next ?? undefined, placeholderData: (p) => p });
  const { data: keywords = [] } = useApi('keywords.list', { org_id: orgId });
  const { data: groups = [] } = useApi('groups.list', { org_id: orgId });
  const sel = useSelection();
  const [open, setOpen] = useState<'add' | 'import'>();
  const star = useAct('creators.update');
  const items = list.data?.pages.flatMap((p) => p.items) ?? [], total = list.data?.pages[0].total ?? 0;
  const filtered = Object.entries(filters).some(([k, v]) => k !== 'org_id' && v !== undefined);
  const save = async () => {
    try { const r = await api('creators.export', filters); const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob(['\ufeff', r.csv], { type: 'text/csv' })), download: 'creators.csv' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); } catch (e) { showError(e); }
  };
  return (
    <>
      <div className="head"><div><h1>Creators</h1><p className="soft">{org ? `In ${org.name}` : 'Master list across every organization'}</p></div><div className="row"><button className="btn" onClick={() => setOpen('import')}><Upload size={15} />Import</button><button className="btn" onClick={save} disabled={!total}>Export</button><button className="btn primary" onClick={() => setOpen('add')}>Add creator</button></div></div>
      <div className="grid2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <input type="search" aria-label="Search creators" placeholder="Name, handle or keyword" value={text} onChange={(e) => { setText(e.target.value); put('q', e.target.value.trim()); }} />
        <select aria-label="Platform" value={get('platform')} onChange={(e) => put('platform', e.target.value)}><option value="">Any platform</option>{PLATFORM_IDS.filter((p) => p !== 'website').map((p) => <option key={p} value={p}>{PLATFORMS[p].label}</option>)}</select>
        <select aria-label="Keyword" value={get('keyword')} onChange={(e) => put('keyword', e.target.value)}><option value="">Any keyword</option>{keywords.map((c) => [<option key={c.id} value={c.id}>{c.term}{c.niches.length ? ' (all)' : ''}</option>, ...c.niches.map((k) => <option key={k.id} value={k.id}>&nbsp;&nbsp;{k.term}</option>)])}</select>
        <select aria-label="Minimum followers" value={get('followers')} onChange={(e) => put('followers', e.target.value)}><option value="">Any followers</option>{[1000, 5000, 10_000, 25_000, 50_000, 100_000, 500_000].map((n) => <option key={n} value={n}>{compact(n)} or more</option>)}</select>
        <select aria-label="Last post" value={get('active')} onChange={(e) => put('active', e.target.value)}><option value="">Any activity</option>{[7, 30, 90].map((n) => <option key={n} value={n}>Posted in last {n} days</option>)}</select>
        {groups.length > 0 && <select aria-label="Group" value={get('group')} onChange={(e) => put('group', e.target.value)}><option value="">Any group</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>}
        <select aria-label="Sort" value={sort} onChange={(e) => put('sort', e.target.value)}><option value="followers">Most followers</option><option value="engagement">Most engagement</option><option value="newest">Newest</option><option value="name">Name</option></select>
      </div>
      <div className="row between"><span className="soft">{plural(total, 'creator')}</span><button className="chip" aria-pressed={Boolean(get('starred'))} onClick={() => put('starred', get('starred') ? '' : '1')}><Star size={14} />Starred</button></div>
      {list.error ? <Problem error={list.error} /> : !list.data ? <Loading /> : !items.length ? (
        <div className="panel">{filtered ? <Empty title="No creators match" action={<button className="btn" onClick={() => { setText(''); setQ({}); }}>Clear filters</button>}>Remove a filter, or search the web for new ones.</Empty> : <Empty title="No creators yet" action={<Link className="btn primary" to="/search">Find creators</Link>}>Search the web, import a spreadsheet, or add someone you already know.</Empty>}</div>
      ) : (
        <div className="table"><table><thead><tr><th><input type="checkbox" aria-label="Select all shown" checked={sel.size > 0 && items.every((c) => sel.has(c.id))} onChange={(e) => (e.target.checked ? sel.set(items.map((c) => c.id)) : sel.clear())} /></th><th>Creator</th><th>Platforms</th><th className="num">Followers</th><th className="num">Engagement</th><th className="num hide-s">Last post</th><th>Keywords</th>{!orgId && <th className="wide-only">Organizations</th>}<th><span className="sr">Star</span></th></tr></thead>
          <tbody>{items.map((c) => (
            <tr key={c.id} className={sel.has(c.id) ? 'on' : ''}><td><input type="checkbox" aria-label={`Select ${c.name}`} checked={sel.has(c.id)} onChange={() => sel.toggle(c.id)} /></td>
              <td><div className="person"><Avatar name={c.name} src={c.avatar_url} /><div><Link to={`/creators/${c.id}`}>{c.name}</Link><small className={c.do_not_contact ? 'bad' : ''}>{c.do_not_contact ? 'Do not contact' : c.headline}</small></div></div></td>
              <td><span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>{c.platforms.map((p) => <PlatformTag key={p} p={p} />)}</span></td>
              <td className="num">{compact(c.max_followers)}</td><td className="num">{compact(c.best_engagement)}</td><td className="num soft hide-s">{ago(c.last_post_at)}</td>
              <td><span className="row" style={{ gap: 4 }}>{c.keywords.slice(0, 3).map((k) => <button key={k.id} className="tag" style={{ border: 0, cursor: 'pointer' }} onClick={() => put('keyword', String(k.id))}>{k.term}</button>)}{c.keywords.length > 3 && <small>+{c.keywords.length - 3}</small>}</span></td>
              {!orgId && <td className="soft wide-only">{c.orgs.map((o) => o.name).join(', ') || '–'}</td>}
              <td><button className={`icon ${c.starred ? 'on' : ''}`} aria-label={c.starred ? `Unstar ${c.name}` : `Star ${c.name}`} aria-pressed={c.starred} onClick={() => star.mutate({ id: c.id, starred: !c.starred })}><Star size={16} fill={c.starred ? 'currentColor' : 'none'} /></button></td></tr>
          ))}</tbody></table></div>
      )}
      {list.hasNextPage && <button className="btn" style={{ justifySelf: 'center' }} disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>{list.isFetchingNextPage ? 'Loading…' : 'Show more'}</button>}
      <BulkBar ids={sel.ids} clear={sel.clear} names={new Map(items.map((c) => [c.id, c.name]))} />
      {open === 'add' && <AddCreator onClose={() => setOpen(undefined)} />}{open === 'import' && <Import onClose={() => setOpen(undefined)} />}
    </>
  );
}

const lines = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
function AddCreator({ onClose }: { onClose: () => void }) {
  const { orgId, org } = useScope(), go = useNavigate();
  const add = useAct('creators.create', { done: 'Creator added.', then: (r) => go(`/creators/${r.id}`) });
  return (
    <Dialog title="Add creator" onClose={onClose}><Form submit="Add creator" busy={add.isPending} onCancel={onClose} onSubmit={(v) => add.mutate({ name: v.name, company: v.company, email: v.email || undefined, profile_urls: lines(v.urls), keywords: lines(v.keywords), org_id: orgId })}>
      <Field label="Name"><input name="name" required maxLength={120} /></Field>
      <Field label="Profile links" hint="One per line. YouTube, X, LinkedIn, Instagram, DEV, HackerNoon, DZone or GitHub."><textarea name="urls" placeholder="https://www.youtube.com/@handle" /></Field>
      <div className="grid2"><Field label="Email"><input name="email" type="email" /></Field><Field label="Company"><input name="company" maxLength={120} /></Field></div>
      <Field label="Keywords" hint="Separate with commas."><input name="keywords" /></Field>
      {org && <small>They will also be added to {org.name}.</small>}
    </Form></Dialog>
  );
}

/** Reads CSV with quoted cells. */
export function parseCsv(s: string): string[][] {
  const rows: string[][] = [[]]; let cell = '', quoted = false;
  const end = () => { rows[rows.length - 1].push(cell.trim()); cell = ''; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true; else if (c === ',') end(); else if (c === '\n') { end(); rows.push([]); } else if (c !== '\r' && c !== '\ufeff') cell += c;
  }
  end();
  return rows.filter((r) => r.some(Boolean));
}
function Import({ onClose }: { onClose: () => void }) {
  const { orgId, org } = useScope();
  const [rows, setRows] = useState<In<'creators.import'>['rows']>([]); const [bad, setBad] = useState('');
  const run = useAct('creators.import', { done: (r) => `Imported ${plural(r.added, 'new creator')}. ${r.matched} already saved.${r.problems.length ? ` ${plural(r.problems.length, 'row')} had problems.` : ''}` });
  const read = async (f?: File) => {
    if (!f) return;
    const [head, ...body] = parseCsv(await f.text()), h = (head ?? []).map((x) => x.toLowerCase());
    const col = (...names: string[]) => h.findIndex((x) => names.includes(x)), name = col('name', 'creator', 'full name');
    const urls = h.flatMap((x, i) => (/profile|url|link|youtube|twitter|^x$|instagram|github|dev\.to/.test(x) ? [i] : []));
    if (name < 0 && !urls.length) { setBad('This file needs a “name” or “profiles” column.'); setRows([]); return; }
    const at = (r: string[], i: number) => (i >= 0 ? r[i] ?? '' : '');
    setBad(body.length > 2000 ? 'Only the first 2,000 rows will be imported.' : '');
    setRows(body.slice(0, 2000).map((r) => ({ name: at(r, name).slice(0, 120), profile_urls: urls.flatMap((i) => (r[i] ?? '').split(/[\s;]+/)).filter(Boolean).slice(0, 12), email: at(r, col('email', 'e-mail')).split(/\s+/)[0] || undefined, company: at(r, col('company')).slice(0, 120) || undefined, keywords: at(r, col('keywords', 'tags', 'topics')).split(/[;|]/).map((k) => k.trim().slice(0, 60)).filter(Boolean).slice(0, 30) })));
  };
  return (
    <Dialog title="Import creators" onClose={onClose}><Form submit={run.data ? 'Done' : rows.length ? `Import ${plural(rows.length, 'row')}` : 'Import'} busy={run.isPending} onCancel={run.data ? undefined : onClose} onSubmit={() => (run.data ? onClose() : rows.length && run.mutate({ rows, org_id: orgId }))}>
      {run.data ? <><p>{run.data.added} added, {run.data.matched} already saved.</p>{run.data.problems.map((p) => <small key={p} className="bad">{p}</small>)}</> : <><Field label="CSV file" hint="Columns: name, profiles, email, company, keywords. Separate several links or keywords in one cell with a semicolon." error={bad || undefined}><input type="file" accept=".csv,text/csv" onChange={(e) => void read(e.target.files?.[0])} /></Field>{org && <small>They will also be added to {org.name}.</small>}</>}
    </Form></Dialog>
  );
}
