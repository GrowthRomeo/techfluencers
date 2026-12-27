import { useState } from 'react';
import { Check } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAct, useApi, type Out } from '../api.ts';
import { BulkBar } from '../bulk.tsx';
import { Composer } from '../composer.tsx';
import { ago, compact, plural } from '../format.ts';
import { useScope } from '../scope.tsx';
import { Avatar, Empty, Loading, PlatformTag, Problem, Status, Tabs, useSelection } from '../ui.tsx';

export function Searches() {
  const { orgId } = useScope();
  const { data, error } = useApi('searches.list', { org_id: orgId });
  return (
    <>
      <div className="head"><h1>Find creators</h1></div>
      <Composer />
      {error ? <Problem error={error} /> : !data ? <Loading /> : data.length > 0 && <section className="stack"><h2>Past searches</h2><div className="table"><table><thead><tr><th>Search</th><th className="hide-s">Platforms</th>{!orgId && <th className="hide-s">Organization</th>}<th>Status</th><th className="num">Creators</th><th className="num">When</th></tr></thead>
        <tbody>{data.map((s) => <tr key={s.id}><td><Link to={`/search/${s.id}`}>{s.input.length > 90 ? `${s.input.slice(0, 90)}…` : s.input}</Link></td><td className="hide-s"><span className="row" style={{ gap: 4 }}>{s.platforms.map((p) => <PlatformTag key={p} p={p} />)}</span></td>{!orgId && <td className="soft hide-s">{s.org_name ?? 'All'}</td>}<td><Status s={s.status} /></td><td className="num">{s.creators}</td><td className="num soft">{ago(s.created_at)}</td></tr>)}</tbody></table></div></section>}
    </>
  );
}

type Search = Out<'searches.get'>;
export function SearchPage() {
  const id = Number(useParams().id), go = useNavigate();
  const { data: s, error } = useApi('searches.get', { id }, { refetchInterval: (q) => (q.state.data?.status === 'running' ? 2000 : false) });
  const cancel = useAct('searches.cancel', { done: 'Search stopped. What it found is kept.' });
  const sel = useSelection();
  const [tab, setTab] = useState<'all' | 'match' | 'check' | 'below'>('all');
  const [kw, setKw] = useState<number>();
  if (error) return <Problem error={error} />;
  if (!s) return <Loading />;
  const { discover, enrich } = s.progress;
  const measuring = enrich.total > 0, step = measuring ? enrich : discover;
  const byKw = kw ? s.results.filter((r) => r.keyword_ids.includes(kw)) : s.results;
  const shown = tab === 'all' ? byKw : byKw.filter((r) => r.verdict === tab), n = (v: string) => byKw.filter((r) => r.verdict === v).length;
  return (
    <>
      <div className="head"><div><h1>{s.input}</h1><p className="soft">{[s.org_name, s.campaign, s.intent].filter(Boolean).join('. ')}</p></div><div className="row">{s.status === 'running' && <button className="btn" onClick={() => cancel.mutate({ id })}>Stop</button>}<button className="btn" onClick={() => go('/search')}>New search</button></div></div>
      {s.status === 'running' && <div className="panel" role="status"><div className="row between"><span>{measuring ? 'Reading followers and engagement' : 'Searching platforms'}</span><small>{step.done} of {step.total}</small></div><div className="bar"><i style={{ width: `${step.total ? Math.max(3, (step.done / step.total) * 100) : 3}%` }} /></div>{measuring && <small>LinkedIn, X and Instagram can take a few minutes. You can leave this page.</small>}</div>}
      {[...new Set(s.notices.map((x) => x.action?.to ?? x.text))].map((key) => { const same = s.notices.filter((x) => (x.action?.to ?? x.text) === key), a = same[0].action; return <div className="note" key={key}><span>{same.map((x) => <span key={x.text} style={{ display: 'block' }}>{x.text}</span>)}</span>{a && <Link className="btn small" to={a.to}>{a.label}</Link>}</div>; })}
      <div className="row" role="group" aria-label="Filter by keyword"><button className="chip" aria-pressed={!kw} onClick={() => setKw(undefined)}>All keywords</button>{s.keywords.map((k) => <button key={k.id} className="chip" aria-pressed={kw === k.id} title={`Priority ${k.priority}${k.category ? `, in ${k.category}` : ''}`} onClick={() => setKw(kw === k.id ? undefined : k.id)}>{k.term}<span className="n">{k.creators}</span></button>)}</div>
      {s.has_criteria && <Tabs label="Results" value={tab} onChange={setTab} tabs={[['all', 'All', byKw.length], ['match', 'Meets minimums', n('match')], ['check', 'Needs checking', n('check')], ['below', 'Below minimums', n('below')]]} />}
      {shown.length ? <><div className="row between"><label className="check"><input type="checkbox" checked={sel.size > 0 && shown.every((r) => sel.has(r.creator_id))} onChange={(e) => (e.target.checked ? sel.set(shown.map((r) => r.creator_id)) : sel.clear())} />Select all {shown.length}</label>{s.unresolved > 0 && <small>{plural(s.unresolved, 'post')} had no identifiable author.</small>}</div>
        <div className="table">{shown.map((r) => <Result key={r.creator_id} r={r} s={s} on={sel.has(r.creator_id)} toggle={() => sel.toggle(r.creator_id)} />)}</div></>
        : s.status === 'running' ? null : <div className="panel"><Empty title={s.results.length ? 'No creators in this view' : 'No creators found'}>{s.results.length ? 'Choose another tab or keyword.' : s.notices.length ? 'Fix the problems above, then search again.' : 'Try broader keywords or more platforms.'}</Empty></div>}
      <BulkBar ids={sel.ids} clear={sel.clear} campaignId={s.campaign_id} names={new Map(s.results.map((r) => [r.creator_id, r.name]))} />
    </>
  );
}

function Result({ r, s, on, toggle }: { r: Search['results'][number]; s: Search; on: boolean; toggle: () => void }) {
  const terms = s.keywords.filter((k) => r.keyword_ids.includes(k.id));
  return (
    <div className="result">
      <input type="checkbox" checked={on} onChange={toggle} aria-label={`Select ${r.name}`} style={{ marginTop: 4 }} />
      <div className="stack" style={{ gap: 7 }}>
        <div className="person"><Avatar name={r.name} src={r.avatar_url} size={36} /><div><Link to={`/creators/${r.creator_id}`}>{r.name}</Link>{(r.in_campaign || r.in_org) && <small className="good" style={{ display: 'inline-flex', gap: 3, alignItems: 'center', marginLeft: 8 }}><Check size={13} />{r.in_campaign ? 'In campaign' : 'In organization'}</small>}<small>{r.headline || r.bio}</small></div></div>
        <div className="row" style={{ gap: 5 }}>{terms.map((k) => <span className="tag" key={k.id}>{k.term}</span>)}</div>
        {r.hits[0] && <small><a href={r.hits[0].url} target="_blank" rel="noreferrer">{r.hits[0].title || 'See the matching post'}</a></small>}
      </div>
      <div className="facts">{r.profiles.map((p) => <div key={p.platform + p.handle}><a href={p.url} target="_blank" rel="noreferrer"><PlatformTag p={p.platform} /></a><span>{p.followers === null ? <span className="soft">{p.enriched ? 'followers not public' : 'followers not checked'}</span> : `${compact(p.followers)} followers`}</span>{p.avg_engagement !== null && <span className="soft">{compact(p.avg_engagement)} avg engagement</span>}{p.posts_per_month !== null && <span className="soft">{p.posts_per_month}/month</span>}</div>)}
        {s.has_criteria && r.verdict !== 'match' && <small className={r.failing.length ? 'bad' : ''}>{r.failing.length ? `Below minimum: ${r.failing.join(', ')}` : `Not known: ${r.missing.join(', ')}`}</small>}</div>
      <div className="score" title="How well this creator matches, out of 100">{r.score}</div>
    </div>
  );
}
