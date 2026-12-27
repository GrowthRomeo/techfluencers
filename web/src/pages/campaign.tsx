import { useState, type CSSProperties } from 'react';
import { Trash2 } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { CONTRACT_STATUSES, DELIVERABLE_STATUSES, METRIC_LABELS, PLATFORMS, PRICING_MODELS, STAGES, CAMPAIGN_STATUSES, type Platform } from '../../../shared/catalog.ts';
import { useAct, useApi, type Out } from '../api.ts';
import { ago, cents, compact, day, daysFrom, due, money, percent, plural, toDate } from '../format.ts';
import { Avatar, Confirm, Copy, Dialog, Empty, Field, Form, Loading, Options, PlatformTag, Problem, Stat, Status, Tabs } from '../ui.tsx';
import { CampaignForm } from './campaigns.tsx';

type M = Out<'campaigns.get'>;
type Tab = 'overview' | 'creators' | 'projects' | 'deliverables' | 'money' | 'results' | 'settings';

export function CampaignPage() {
  const id = Number(useParams().id), [q, setQ] = useSearchParams(), tab = (q.get('tab') ?? 'overview') as Tab;
  const { data: m, error } = useApi('campaigns.get', { id });
  if (error) return <Problem error={error} />;
  if (!m) return <Loading />;
  return (
    <>
      <div className="head"><div><p className="soft"><Link to={`/organizations/${m.org_id}`}>{m.org_name}</Link></p><h1>{m.name}</h1><p className="soft">{m.goal}</p></div><div className="row"><Status s={m.status} /><Link className="btn" to={`/outreach?campaign=${id}`}>Write to creators</Link></div></div>
      <Tabs label="Campaign" value={tab} onChange={(t) => setQ({ tab: t }, { replace: true })} tabs={[['overview', 'Overview'], ['creators', 'Creators', m.creators.length], ['projects', 'Projects', m.projects.length], ['deliverables', 'Deliverables', m.deliverables.length], ['money', 'Contracts and payments'], ['results', 'Results'], ['settings', 'Settings']]} />
      {tab === 'overview' && <Overview m={m} />}{tab === 'creators' && <CreatorsTab m={m} />}{tab === 'projects' && <Projects m={m} />}{tab === 'deliverables' && <Deliverables m={m} />}{tab === 'money' && <Money m={m} />}{tab === 'results' && <Results m={m} />}{tab === 'settings' && <Settings m={m} />}
    </>
  );
}

function Overview({ m }: { m: M }) {
  const t = m.totals, spend = Math.max(t.committed_cents, t.paid_cents), over = m.budget_cents > 0 && spend > m.budget_cents;
  const late = m.deliverables.filter((d) => d.status !== 'published' && d.due_on && daysFrom(d.due_on) < 0);
  const top = m.creators.filter((c) => c.value_cents !== null || c.agreed_price_cents).sort((a, b) => (b.value_cents ?? 0) - (a.value_cents ?? 0)).slice(0, 6), most = Math.max(1, ...top.flatMap((c) => [c.value_cents ?? 0, c.agreed_price_cents ?? 0]));
  return (
    <>
      {late.length > 0 && <div className="note"><span>{plural(late.length, 'deliverable')} past due: {late.slice(0, 3).map((d) => d.title).join(', ')}</span><Link className="btn small" to="?tab=deliverables">See deliverables</Link></div>}
      <div className="stats"><Stat label="Spend" value={money(spend, m.currency)} note={m.budget_cents ? <span className={over ? 'bad' : ''}>{over ? `${money(spend - m.budget_cents, m.currency)} over` : `of ${money(m.budget_cents, m.currency)}`} budget</span> : `${money(t.paid_cents, m.currency)} paid`} /><Stat label="Value" value={money(t.value_cents, m.currency)} note={t.value_cents === null ? <Link to="?tab=settings">Set what results are worth</Link> : 'From recorded results'} /><Stat label="ROI" value={<span className={t.roi === null ? '' : t.roi >= 0 ? 'good' : 'bad'}>{percent(t.roi)}</span>} /><Stat label="Creators" value={t.creators} note={`${m.creators.filter((c) => ['contracted', 'active', 'completed'].includes(c.stage)).length} signed on`} /></div>
      <Timeline m={m} />
      <div className="cols">
        <section className="panel"><h2>Results</h2>{m.results.length ? (Object.keys(PLATFORMS) as Platform[]).filter((p) => m.results.some((r) => r.platform === p)).map((p) => <div key={p} className="row" style={{ gap: '8px 26px', borderTop: '1px solid var(--line)', paddingTop: 12 }}><span style={{ width: 92, fontWeight: 550 }}>{PLATFORMS[p].label}</span>{m.results.filter((r) => r.platform === p).map((r) => <span key={r.metric}><b style={{ fontWeight: 550, fontSize: 18 }}>{compact(r.value)}</b> <small>{METRIC_LABELS[r.metric].toLowerCase()}</small></span>)}</div>) : <Empty title="No results yet" action={<Link className="btn" to="?tab=results">Add results</Link>}>Results can be fetched for YouTube, DEV and GitHub, and typed in for the rest.</Empty>}</section>
        <section className="panel"><h2>Value against price</h2>{top.length ? top.map((c) => <div key={c.creator_id} style={{ display: 'grid', gap: 5 }}><div className="row between"><Link to={`/creators/${c.creator_id}`}>{c.name}</Link><small>{percent(c.roi)}</small></div>
          <div className="bar" title={`Value ${money(c.value_cents, m.currency)}`}><i style={{ width: `${((c.value_cents ?? 0) / most) * 100}%` }} /></div><div className="bar" title={`Price ${money(c.agreed_price_cents, m.currency)}`}><i style={{ width: `${((c.agreed_price_cents ?? 0) / most) * 100}%`, background: 'var(--soft)' }} /></div><small>{money(c.value_cents, m.currency)} value, {money(c.agreed_price_cents, m.currency)} price</small></div>) : <p className="soft">Agree prices with creators to compare them here.</p>}</section>
      </div>
      {m.expectations && <section className="panel"><h2>What creators should deliver</h2><p style={{ whiteSpace: 'pre-wrap' }}>{m.expectations}</p></section>}
      <section className="panel"><h2>Activity</h2><div className="list">{m.activity.slice(0, 12).map((a) => <div key={a.id}><span>{a.text}{a.by && <small> by {a.by}</small>}</span><small style={{ flex: 'none' }}>{ago(a.created_at)}</small></div>)}</div></section>
    </>
  );
}

/** Projects and due dates on one scale, with today as the pointer. */
function Timeline({ m }: { m: M }) {
  const spans = m.projects.filter((p) => p.starts_on && p.ends_on), points = m.deliverables.filter((d) => d.due_on);
  const all = [m.starts_on, m.ends_on, ...spans.flatMap((p) => [p.starts_on, p.ends_on]), ...points.map((d) => d.due_on)].filter((x): x is string => Boolean(x)).map((x) => +toDate(x));
  if (all.length < 2) return null;
  const DAY = 86_400_000, lo = Math.min(...all) - 2 * DAY, hi = Math.max(...all) + 2 * DAY, at = (t: number) => ((t - lo) / (hi - lo)) * 100, days = (hi - lo) / DAY;
  const step = [7, 14, 30, 61, 122, 365].find((s) => days / s <= 8) ?? 730, ticks: number[] = [];
  for (let t = new Date(lo + 2 * DAY).setHours(0, 0, 0, 0); t < hi - (step * DAY) / 3; t += step * DAY) ticks.push(t);
  const now = Date.now(), pos = (l: number, w?: number): CSSProperties => ({ left: `${l}%`, ...(w === undefined ? {} : { width: `${w}%` }) });
  return (
    <section className="panel"><h2>Timeline</h2><div className="scroll"><div className="scale">
      {ticks.map((t) => <div className="tick" key={t} style={pos(at(t))}>{Math.abs(at(t) - at(now)) > 6 && new Date(t).toLocaleDateString('en', { month: 'short', day: 'numeric' })}</div>)}
      {now > lo && now < hi && <div className="now" style={pos(at(now))}><span>Today</span></div>}
      {spans.map((p) => <div className="lane" key={`p${p.id}`}><div className="span" style={pos(at(+toDate(p.starts_on!)), Math.max(2, at(+toDate(p.ends_on!) + DAY) - at(+toDate(p.starts_on!))))} title={`${day(p.starts_on)} to ${day(p.ends_on)}`}>{p.name}</div></div>)}
      {points.map((d) => { const x = at(+toDate(d.due_on!)), done = d.status === 'published'; return <div className="lane" key={`d${d.id}`}><div className={`point ${done ? 'done' : daysFrom(d.due_on!) < 0 ? 'late' : ''} ${x > 60 ? 'flip' : ''}`} style={pos(x)}><i /><span>{d.title}{d.creator_name && <span className="soft"> {d.creator_name}</span>}</span></div></div>; })}
    </div></div></section>
  );
}

function CreatorsTab({ m }: { m: M }) {
  const update = useAct('campaigns.update_creator'), remove = useAct('campaigns.remove_creator', { then: () => setGone(undefined) }), [gone, setGone] = useState<M['creators'][number]>(), [link, setLink] = useState<M['creators'][number]>();
  if (!m.creators.length) return <div className="panel"><Empty title="No creators yet" action={<div className="row"><Link className="btn primary" to="/search">Find creators</Link><Link className="btn" to="/creators">Choose from saved creators</Link></div>}>Search results are checked against this campaign’s minimums when you pick it in the search.</Empty></div>;
  return (
    <>
      <div className="table"><table><thead><tr><th>Creator</th><th>Stage</th><th>Agreed price ({m.currency})</th><th className="num">Value</th><th className="num">ROI</th><th>Pricing</th>{m.projects.length > 0 && <th>Project</th>}<th><span className="sr">Actions</span></th></tr></thead><tbody>{m.creators.map((c) => { const set = (f: object) => update.mutate({ campaign_id: m.id, creator_id: c.creator_id, ...f }); return (
        <tr key={c.creator_id}><td><div className="person"><Avatar name={c.name} src={c.avatar_url} /><div><Link to={`/creators/${c.creator_id}`}>{c.name}</Link><small>{[c.max_followers !== null && `${compact(c.max_followers)} followers`, !c.has_email && 'no email saved'].filter(Boolean).join(', ')}</small></div></div></td>
          <td><select className="cell" aria-label={`Stage for ${c.name}`} value={c.stage} onChange={(e) => set({ stage: e.target.value })}><Options of={STAGES} /></select></td>
          <td><Price key={c.agreed_price_cents} value={c.agreed_price_cents} label={`Agreed price for ${c.name}`} onSave={(v) => set({ agreed_price_cents: v })} /></td><td className="num">{money(c.value_cents, m.currency)}</td><td className="num">{percent(c.roi)}</td>
          <td><select className="cell" aria-label={`Pricing for ${c.name}`} value={c.pricing_model} onChange={(e) => set({ pricing_model: e.target.value })}><Options of={PRICING_MODELS} /></select></td>
          {m.projects.length > 0 && <td><select className="cell" aria-label={`Project for ${c.name}`} value={c.project_id ?? ''} onChange={(e) => set({ project_id: Number(e.target.value) || null })}><option value="">None</option>{m.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></td>}
          <td className="num" style={{ whiteSpace: 'nowrap' }}>{m.landing_url && <button className="btn small" onClick={() => setLink(c)}>Link</button>}<button className="icon" aria-label={`Remove ${c.name}`} onClick={() => setGone(c)}><Trash2 size={15} /></button></td></tr>); })}</tbody></table></div>
      <small>A price counts as spend once the stage is contracted, active or completed.</small>
      {gone && <Confirm title={`Remove ${gone.name}?`} action="Remove" busy={remove.isPending} onClose={() => setGone(undefined)} onYes={() => remove.mutate({ campaign_id: m.id, creator_id: gone.creator_id })} text="Their stage and agreed price in this campaign are deleted. Results and payments stay." />}
      {link && <Dialog title={`Tracking link for ${link.name}`} onClose={() => setLink(undefined)}><div className="body"><p className="soft">Your web analytics will show visits from this creator.</p><code className="code">{tracking(m, link.name)}</code><div className="row"><Copy text={tracking(m, link.name)} label="Copy link" /></div></div></Dialog>}
    </>
  );
}
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const tracking = (m: M, name: string) => { const u = new URL(m.landing_url!); u.searchParams.set('utm_source', slug(name) || 'creator'); u.searchParams.set('utm_medium', 'influencer'); u.searchParams.set('utm_campaign', slug(m.name)); return u.href; };

function Price({ value, onSave, label }: { value: number | null; onSave: (v: number | null) => void; label: string }) {
  const start = value === null ? '' : String(value / 100), [t, setT] = useState(start), v = t.trim() ? cents(t) : null;
  return <input className="cell" style={{ width: 110, borderColor: v === undefined ? 'var(--bad)' : undefined }} aria-label={label} aria-invalid={v === undefined} inputMode="decimal" placeholder="Not set" value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setT(start); }} onBlur={() => { if (v !== undefined && v !== value) onSave(v); }} />;
}

function Projects({ m }: { m: M }) {
  const [edit, setEdit] = useState<Partial<M['projects'][number]>>(), close = () => setEdit(undefined), add = useAct('projects.create', { then: close }), save = useAct('projects.update', { then: close }), remove = useAct('projects.delete');
  return (
    <>
      <div className="row between"><p className="soft">Optional. Split a large campaign into parts, each with its own dates.</p><button className="btn primary" onClick={() => setEdit({})}>Add project</button></div>
      {m.projects.length > 0 && <div className="table"><table><thead><tr><th>Project</th><th>Status</th><th>Dates</th><th className="num">Creators</th><th className="num">Deliverables</th><th><span className="sr">Actions</span></th></tr></thead><tbody>{m.projects.map((p) => <tr key={p.id}><td><button className="link" style={{ color: 'inherit' }} onClick={() => setEdit(p)}>{p.name}</button></td><td><Status s={p.status} /></td><td>{p.starts_on || p.ends_on ? `${day(p.starts_on)} to ${day(p.ends_on)}` : '–'}</td><td className="num">{m.creators.filter((c) => c.project_id === p.id).length}</td><td className="num">{m.deliverables.filter((d) => d.project_id === p.id).length}</td><td className="num"><button className="icon" aria-label={`Delete ${p.name}`} onClick={() => remove.mutate({ id: p.id })}><Trash2 size={15} /></button></td></tr>)}</tbody></table></div>}
      {edit && <Dialog title={edit.id ? 'Edit project' : 'Add project'} onClose={close}><Form submit="Save project" busy={add.isPending || save.isPending} onCancel={close} onSubmit={(v) => { const f = { name: v.name, status: v.status as 'active', starts_on: v.starts_on, ends_on: v.ends_on, notes: v.notes }; if (edit.id) save.mutate({ id: edit.id, ...f }); else add.mutate({ campaign_id: m.id, ...f }); }}><Field label="Name"><input name="name" required defaultValue={edit.name} /></Field><div className="grid2"><Field label="Starts"><input type="date" name="starts_on" defaultValue={edit.starts_on ?? ''} /></Field><Field label="Ends"><input type="date" name="ends_on" defaultValue={edit.ends_on ?? ''} /></Field></div><Field label="Status"><select name="status" defaultValue={edit.status ?? 'planning'}><Options of={CAMPAIGN_STATUSES} /></select></Field><Field label="Notes"><textarea name="notes" defaultValue={edit.notes} /></Field></Form></Dialog>}
    </>
  );
}

const Who = ({ m, value }: { m: M; value?: number | null }) => <Field label="Creator"><select name="creator" defaultValue={value ?? ''}><option value="">No one yet</option>{m.creators.map((c) => <option key={c.creator_id} value={c.creator_id}>{c.name}</option>)}</select></Field>;

function Deliverables({ m }: { m: M }) {
  const [edit, setEdit] = useState<Partial<M['deliverables'][number]>>(), close = () => setEdit(undefined), add = useAct('deliverables.create', { then: close }), save = useAct('deliverables.update', { then: close }), quick = useAct('deliverables.update'), remove = useAct('deliverables.delete');
  const platforms = Object.keys(m.platforms) as Platform[];
  return (
    <>
      <div className="row between"><p className="soft">What each creator will publish, and when.</p><button className="btn primary" onClick={() => setEdit({})}>Add deliverable</button></div>
      {m.deliverables.length ? <div className="table"><table><thead><tr><th>Deliverable</th><th>Creator</th><th>Status</th><th>Due</th><th>Sponsorship shown</th><th><span className="sr">Actions</span></th></tr></thead><tbody>{m.deliverables.map((d) => <tr key={d.id}><td><PlatformTag p={d.platform} /> <button className="link" style={{ color: 'inherit' }} onClick={() => setEdit(d)}>{d.title}</button>{d.url && <> <a href={d.url} target="_blank" rel="noreferrer"><small>Open post</small></a></>}</td><td>{d.creator_name ?? '–'}</td><td><select className="cell" aria-label={`Status of ${d.title}`} value={d.status} onChange={(e) => quick.mutate({ id: d.id, status: e.target.value as 'published' })}><Options of={DELIVERABLE_STATUSES} /></select></td><td style={{ whiteSpace: 'nowrap' }}>{d.status === 'published' ? `Published ${day(d.published_on)}` : d.due_on ? <>{day(d.due_on)} <small className={daysFrom(d.due_on) < 0 ? 'bad' : ''}>{due(d.due_on)}</small></> : '–'}</td><td><input type="checkbox" aria-label={`${d.title} says it is sponsored`} checked={d.disclosure_ok} onChange={(e) => quick.mutate({ id: d.id, disclosure_ok: e.target.checked })} /></td><td className="num"><button className="icon" aria-label={`Delete ${d.title}`} onClick={() => remove.mutate({ id: d.id })}><Trash2 size={15} /></button></td></tr>)}</tbody></table></div> : <div className="panel"><Empty title="No deliverables yet">Add the videos, posts and articles you have agreed on.</Empty></div>}
      {edit && <Dialog title={edit.id ? 'Edit deliverable' : 'Add deliverable'} onClose={close}><Form submit="Save deliverable" busy={add.isPending || save.isPending} onCancel={close} onSubmit={(v) => { const f = { title: v.title, platform: v.platform as Platform, creator_id: Number(v.creator) || null, project_id: Number(v.project) || null, due_on: v.due_on, url: v.url }; if (edit.id) save.mutate({ id: edit.id, ...f }); else add.mutate({ campaign_id: m.id, ...f }); }}><Field label="Title"><input name="title" required defaultValue={edit.title} placeholder="20 minute tutorial" /></Field><div className="grid2"><Field label="Platform"><select name="platform" defaultValue={edit.platform}>{(platforms.length ? platforms : (Object.keys(PLATFORMS) as Platform[])).map((p) => <option key={p} value={p}>{PLATFORMS[p].label}</option>)}</select></Field><Who m={m} value={edit.creator_id} /><Field label="Due"><input type="date" name="due_on" defaultValue={edit.due_on ?? ''} /></Field>{m.projects.length > 0 && <Field label="Project"><select name="project" defaultValue={edit.project_id ?? ''}><option value="">None</option>{m.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}</div><Field label="Link to the published post" hint="YouTube and DEV links update their own results."><input name="url" type="url" defaultValue={edit.url ?? ''} /></Field></Form></Dialog>}
    </>
  );
}

function Money({ m }: { m: M }) {
  const [k, setK] = useState<Partial<M['contracts'][number]>>(), [pay, setPay] = useState(false), [bad, setBad] = useState('');
  const close = () => { setK(undefined); setPay(false); setBad(''); };
  const addK = useAct('contracts.create', { then: close }), saveK = useAct('contracts.update', { then: close }), delK = useAct('contracts.delete'), addP = useAct('payments.create', { then: close }), saveP = useAct('payments.update'), delP = useAct('payments.delete');
  const amount = (s: string) => { const a = cents(s); if (a === undefined) setBad('Enter an amount, such as 1500.'); return a; };
  return (
    <>
      <section className="stack"><div className="row between"><h2>Contracts</h2><button className="btn" disabled={!m.creators.length} onClick={() => setK({})}>Add contract</button></div>{m.contracts.length ? <div className="table"><table><thead><tr><th>Contract</th><th>Creator</th><th>Status</th><th>Dates</th><th className="num">Amount</th><th><span className="sr">Actions</span></th></tr></thead><tbody>{m.contracts.map((x) => <tr key={x.id}><td><button className="link" style={{ color: 'inherit' }} onClick={() => setK(x)}>{x.title}</button>{x.document_url && <> <a href={x.document_url} target="_blank" rel="noreferrer"><small>Open document</small></a></>}</td><td><Link to={`/creators/${x.creator_id}`}>{x.creator_name}</Link></td><td><Status s={x.status} /></td><td>{x.starts_on || x.ends_on ? `${day(x.starts_on)} to ${day(x.ends_on)}` : '–'}</td><td className="num">{money(x.amount_cents, m.currency)}</td><td className="num"><button className="icon" aria-label={`Delete ${x.title}`} onClick={() => delK.mutate({ id: x.id })}><Trash2 size={15} /></button></td></tr>)}</tbody></table></div> : <p className="soft">{m.creators.length ? 'No contracts yet.' : 'Add creators to this campaign first.'}</p>}</section>
      <section className="stack"><div className="row between"><div><h2>Payments</h2><p className="soft">A record of what is due and paid. No money moves from here.</p></div><button className="btn" onClick={() => setPay(true)}>Add payment</button></div>{m.payments.length > 0 && <div className="table"><table><thead><tr><th>Creator</th><th>Note</th><th>Status</th><th>Date</th><th className="num">Amount</th><th><span className="sr">Actions</span></th></tr></thead><tbody>{m.payments.map((p) => <tr key={p.id}><td>{p.creator_name ?? '–'}</td><td>{p.note}</td><td><Status s={p.status} /></td><td>{p.status === 'paid' ? day(p.paid_on) : p.due_on ? <>{day(p.due_on)} <small className={daysFrom(p.due_on) < 0 ? 'bad' : ''}>{due(p.due_on)}</small></> : '–'}</td><td className="num">{money(p.amount_cents, m.currency)}</td><td className="num" style={{ whiteSpace: 'nowrap' }}><button className="btn small" onClick={() => saveP.mutate({ id: p.id, status: p.status === 'paid' ? 'due' : 'paid' })}>{p.status === 'paid' ? 'Mark due' : 'Mark paid'}</button><button className="icon" aria-label="Delete payment" onClick={() => delP.mutate({ id: p.id })}><Trash2 size={15} /></button></td></tr>)}</tbody></table></div>}</section>
      {k && <Dialog title={k.id ? 'Edit contract' : 'Add contract'} onClose={close}><Form submit="Save contract" busy={addK.isPending || saveK.isPending} onCancel={close} onSubmit={(v) => { const a = amount(v.amount || '0'); if (a === undefined) return; const f = { title: v.title, status: v.status as 'draft', amount_cents: a, starts_on: v.starts_on, ends_on: v.ends_on, document_url: v.document_url, terms: v.terms }; if (k.id) saveK.mutate({ id: k.id, ...f }); else addK.mutate({ campaign_id: m.id, creator_id: Number(v.creator), ...f }); }}>{!k.id && <Field label="Creator"><select name="creator">{m.creators.map((c) => <option key={c.creator_id} value={c.creator_id}>{c.name}</option>)}</select></Field>}<Field label="Title"><input name="title" required defaultValue={k.title} /></Field><div className="grid2"><Field label={`Amount (${m.currency})`} error={bad || undefined}><input name="amount" inputMode="decimal" defaultValue={k.amount_cents ? k.amount_cents / 100 : ''} /></Field><Field label="Status"><select name="status" defaultValue={k.status ?? 'draft'}><Options of={CONTRACT_STATUSES} /></select></Field><Field label="Starts"><input type="date" name="starts_on" defaultValue={k.starts_on ?? ''} /></Field><Field label="Ends"><input type="date" name="ends_on" defaultValue={k.ends_on ?? ''} /></Field></div><Field label="Link to the document"><input type="url" name="document_url" defaultValue={k.document_url ?? ''} /></Field><Field label="Terms" hint="Stored encrypted."><textarea name="terms" defaultValue={k.terms} /></Field></Form></Dialog>}
      {pay && <Dialog title="Add payment" onClose={close}><Form submit="Save payment" busy={addP.isPending} onCancel={close} onSubmit={(v) => { const a = amount(v.amount); if (a !== undefined) addP.mutate({ campaign_id: m.id, creator_id: Number(v.creator) || null, amount_cents: a, status: v.status as 'due', due_on: v.due_on, note: v.note }); }}><Who m={m} /><div className="grid2"><Field label={`Amount (${m.currency})`} error={bad || undefined}><input name="amount" required inputMode="decimal" /></Field><Field label="Status"><select name="status"><Options of={['due', 'paid']} /></select></Field><Field label="Due"><input type="date" name="due_on" /></Field></div><Field label="Note"><input name="note" maxLength={500} /></Field></Form></Dialog>}
    </>
  );
}

function Results({ m }: { m: M }) {
  const { data: history = [] } = useApi('metrics.history', { campaign_id: m.id }), [open, setOpen] = useState(false), [target, setTarget] = useState('');
  const sync = useAct('metrics.sync', { done: (r) => [r.updated ? `Updated ${plural(r.updated, 'item')}.` : 'Nothing was updated.', ...r.skipped.map((s) => `${s}.`)].join(' ') }), rec = useAct('metrics.record', { done: 'Results saved.', then: () => setOpen(false) }), remove = useAct('metrics.delete');
  const picked = m.deliverables.find((d) => target === `d${d.id}`), platforms = (Object.keys(m.platforms) as Platform[]).filter((p) => !picked || p === picked.platform || p === 'website');
  return (
    <>
      <div className="row between"><p className="soft">Enter running totals, such as views so far. The latest number counts.</p><div className="row"><button className="btn" disabled={sync.isPending} onClick={() => sync.mutate({ campaign_id: m.id })}>{sync.isPending ? 'Fetching…' : 'Fetch results'}</button><button className="btn primary" onClick={() => setOpen(true)}>Add results</button></div></div>
      {history.length ? <div className="table"><table><thead><tr><th>Date</th><th>From</th><th>Platform</th><th>Metric</th><th className="num">Total so far</th><th><span className="sr">Actions</span></th></tr></thead><tbody>{history.map((h) => <tr key={h.id}><td>{day(h.recorded_on)}</td><td>{h.title ?? h.creator_name ?? 'Whole campaign'}</td><td><PlatformTag p={h.platform} full /></td><td>{METRIC_LABELS[h.metric]}</td><td className="num">{h.metric === 'revenue' ? money(Math.round(h.value * 100), m.currency) : h.value.toLocaleString('en')}</td><td className="num"><button className="icon" aria-label="Delete result" onClick={() => remove.mutate({ id: h.id })}><Trash2 size={15} /></button></td></tr>)}</tbody></table></div> : <div className="panel"><Empty title="No results yet">Publish a deliverable with its link, then fetch results. Numbers from other platforms can be typed in.</Empty></div>}
      {open && <Dialog title="Add results" onClose={() => setOpen(false)}><Form submit="Save results" busy={rec.isPending} onCancel={() => setOpen(false)} onSubmit={(v) => { const entries = Object.entries(v).filter(([k, x]) => k.includes('|') && x !== '').map(([k, x]) => { const [platform, metric] = k.split('|'); return { platform: platform as Platform, metric, value: Number(x) }; }); if (entries.length) rec.mutate({ campaign_id: m.id, creator_id: target.startsWith('c') ? Number(target.slice(1)) : null, deliverable_id: picked?.id, recorded_on: v.on, entries }); }}>
        <Field label="Results for"><select value={target} onChange={(e) => setTarget(e.target.value)}><option value="">The whole campaign</option>{m.deliverables.length > 0 && <optgroup label="Deliverables">{m.deliverables.map((d) => <option key={d.id} value={`d${d.id}`}>{d.title}{d.creator_name && ` (${d.creator_name})`}</option>)}</optgroup>}{m.creators.length > 0 && <optgroup label="Creators">{m.creators.map((c) => <option key={c.creator_id} value={`c${c.creator_id}`}>{c.name}</option>)}</optgroup>}</select></Field>
        <Field label="Date"><input name="on" type="date" required defaultValue={new Date().toLocaleDateString('sv')} /></Field>
        {platforms.length ? platforms.map((p) => <div key={p} className="field"><span>{PLATFORMS[p].label}</span><div className="grid2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))' }}>{m.platforms[p]!.map((x) => <Field key={x} label={METRIC_LABELS[x]}><input className="cell" type="number" min={0} step="any" name={`${p}|${x}`} /></Field>)}</div></div>) : <p className="soft">Choose platforms and metrics in this campaign’s settings first.</p>}</Form></Dialog>}
    </>
  );
}

function Settings({ m }: { m: M }) {
  const go = useNavigate(), save = useAct('campaigns.update', { done: 'Campaign saved.' }), remove = useAct('campaigns.delete', { done: 'Campaign deleted.', then: () => go('/campaigns') }), [gone, setGone] = useState(false);
  return <><section className="panel"><CampaignForm c={{ ...m, platforms: m.platforms as never, metric_values: m.metric_values as never, status: m.status as 'active' }} submit="Save changes" busy={save.isPending} onSave={({ org_id: _, ...v }) => save.mutate({ id: m.id, ...v })} /></section><button className="btn quiet" style={{ justifySelf: 'start' }} onClick={() => setGone(true)}>Delete campaign</button>{gone && <Confirm title={`Delete ${m.name}?`} action="Delete campaign" busy={remove.isPending} onClose={() => setGone(false)} onYes={() => remove.mutate({ id: m.id })} text="Its projects, deliverables, contracts, payments and results are deleted. Creators are kept. It cannot be undone." />}</>;
}
