import { useState } from 'react';
import { Star } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { CAMPAIGN_STATUSES, METRIC_LABELS, PLATFORM_IDS, PLATFORMS, SEARCH_PLATFORMS, type Criteria, type Platform } from '../../../shared/catalog.ts';
import { useAct, useApi, type In } from '../api.ts';
import { cents, day, money, percent } from '../format.ts';
import { useScope } from '../scope.tsx';
import { Dialog, Empty, Field, Form, Loading, Options, PlatformTag, Problem, Status } from '../ui.tsx';

export function Campaigns() {
  const { orgId, org, orgs } = useScope(), [open, setOpen] = useState(false), [status, setStatus] = useState(''), go = useNavigate();
  const { data, error } = useApi('campaigns.list', { org_id: orgId, status: (status || undefined) as 'active' | undefined });
  const star = useAct('campaigns.update'), create = useAct('campaigns.create', { done: 'Campaign created.', then: (r) => go(`/campaigns/${r.id}`) });
  return (
    <>
      <div className="head"><div><h1>Campaigns</h1><p className="soft">{org?.name ?? 'Every organization'}</p></div><div className="row"><select className="cell" style={{ minHeight: 38 }} aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option><Options of={CAMPAIGN_STATUSES} /></select><button className="btn primary" disabled={!orgs.length} onClick={() => setOpen(true)}>New campaign</button></div></div>
      {error ? <Problem error={error} /> : !data ? <Loading /> : data.length ? (
        <div className="table"><table><thead><tr><th><span className="sr">Star</span></th><th>Campaign</th>{!orgId && <th>Organization</th>}<th>Status</th><th className="hide-s">Dates</th><th className="hide-s">Platforms</th><th className="num">Creators</th><th className="num">Spend</th><th className="num">Value</th><th className="num">ROI</th></tr></thead>
          <tbody>{data.map((c) => <tr key={c.id}><td><button className={`icon ${c.starred ? 'on' : ''}`} aria-pressed={c.starred} aria-label={c.starred ? `Unstar ${c.name}` : `Star ${c.name}`} onClick={() => star.mutate({ id: c.id, starred: !c.starred })}><Star size={15} fill={c.starred ? 'currentColor' : 'none'} /></button></td><td><Link to={`/campaigns/${c.id}`} style={{ fontWeight: 550 }}>{c.name}</Link></td>{!orgId && <td className="soft">{c.org_name}</td>}<td><Status s={c.status} /></td><td className="soft hide-s" style={{ whiteSpace: 'nowrap' }}>{c.starts_on || c.ends_on ? `${day(c.starts_on)} to ${day(c.ends_on)}` : '–'}</td><td className="hide-s"><span className="row" style={{ gap: 4 }}>{(Object.keys(c.platforms) as Platform[]).map((p) => <PlatformTag key={p} p={p} />)}</span></td><td className="num">{c.creators}</td><td className="num">{money(Math.max(c.committed_cents, c.paid_cents), c.currency)}</td><td className="num">{money(c.value_cents, c.currency)}</td><td className={`num ${c.roi === null ? '' : c.roi >= 0 ? 'good' : 'bad'}`}>{percent(c.roi)}</td></tr>)}</tbody></table></div>
      ) : <div className="panel">{orgs.length ? <Empty title={status ? 'No campaigns with this status' : 'No campaigns yet'} action={!status && <button className="btn primary" onClick={() => setOpen(true)}>New campaign</button>}>A campaign sets the platforms, budget and minimums, then tracks every creator in it.</Empty> : <Empty title="Add an organization first" action={<Link className="btn primary" to="/organizations">Go to organizations</Link>}>Campaigns belong to a company.</Empty>}</div>}
      {open && <Dialog title="New campaign" wide onClose={() => setOpen(false)}><CampaignForm submit="Create campaign" busy={create.isPending} onCancel={() => setOpen(false)} orgs={orgs} orgId={orgId} onSave={(v) => create.mutate({ ...v, org_id: v.org_id! })} /></Dialog>}
    </>
  );
}

type Values = Omit<In<'campaigns.create'>, 'org_id'> & { org_id?: number };
const CRITERIA: [keyof Criteria, string][] = [['minFollowers', 'Followers'], ['minEngagement', 'Engagement per post'], ['minLikes', 'Likes per post'], ['minComments', 'Comments per post'], ['minPostsPerMonth', 'Posts a month'], ['activeWithinDays', 'Posted within (days)']];

/** Used to create a campaign and to edit its settings, so platforms can be added at any point. */
export function CampaignForm({ c, onSave, submit, busy, onCancel, orgs, orgId }: { c?: Partial<Values>; onSave: (v: Values) => void; submit: string; busy?: boolean; onCancel?: () => void; orgs?: { id: number; name: string }[]; orgId?: number }) {
  const [platforms, setPlatforms] = useState<Partial<Record<Platform, string[]>>>(c?.platforms ?? { youtube: ['views', 'likes', 'comments'], website: ['clicks', 'signups'] });
  const [criteria, setCriteria] = useState<Partial<Record<Platform, Criteria>>>(c?.criteria ?? {});
  const [worth, setWorth] = useState<Record<string, number>>((c?.metric_values ?? {}) as Record<string, number>);
  const [budget, setBudget] = useState(c?.budget_cents ? String(c.budget_cents / 100) : ''), bad = budget.trim() !== '' && cents(budget) === undefined;
  const on = PLATFORM_IDS.filter((p) => platforms[p]), metrics = [...new Set(on.flatMap((p) => platforms[p]!))].filter((m) => m !== 'revenue');
  const toggle = (p: Platform) => setPlatforms(({ [p]: had, ...rest }) => (had ? rest : { ...rest, [p]: [...PLATFORMS[p].metrics].slice(0, 3) }));
  const metric = (p: Platform, m: string) => setPlatforms((s) => ({ ...s, [p]: s[p]!.includes(m) ? s[p]!.filter((x) => x !== m) : [...s[p]!, m] }));
  const limit = (p: Platform, k: keyof Criteria, v: string) => setCriteria((s) => { const { [k]: _, ...rest } = s[p] ?? {}; const n = Math.floor(Number(v)); return { ...s, [p]: v && n > 0 ? { ...rest, [k]: n } : rest }; });
  const pick = <T,>(o: Record<string, T>, keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k)));
  return (
    <Form submit={submit} busy={busy} onCancel={onCancel} onSubmit={(v) => { if (bad) return; onSave({ org_id: Number(v.org) || undefined, name: v.name, goal: v.goal, expectations: v.expectations, status: v.status as 'active', starts_on: v.starts_on, ends_on: v.ends_on, landing_url: v.landing_url, github_repo: v.github_repo, currency: v.currency.toUpperCase(), budget_cents: cents(budget) ?? 0, platforms: platforms as Values['platforms'], criteria: pick(criteria, on), metric_values: pick(worth, metrics) }); }}>
      <div className="grid2"><Field label="Name"><input name="name" required maxLength={120} defaultValue={c?.name} /></Field>{orgs && <Field label="Organization"><select name="org" defaultValue={orgId}>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>}<Field label="Status"><select name="status" defaultValue={c?.status ?? 'planning'}><Options of={CAMPAIGN_STATUSES} /></select></Field></div>
      <Field label="Goal"><input name="goal" defaultValue={c?.goal} placeholder="Get developers to try the new SDK" /></Field>
      <Field label="What creators should deliver"><textarea name="expectations" defaultValue={c?.expectations} style={{ minHeight: 70 }} /></Field>
      <div className="grid2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}><Field label="Starts"><input name="starts_on" type="date" defaultValue={c?.starts_on ?? ''} /></Field><Field label="Ends"><input name="ends_on" type="date" defaultValue={c?.ends_on ?? ''} /></Field><Field label="Budget" error={bad ? 'Enter an amount, such as 5000.' : undefined}><input value={budget} onChange={(e) => setBudget(e.target.value)} inputMode="decimal" /></Field><Field label="Currency"><input name="currency" defaultValue={c?.currency ?? 'USD'} maxLength={3} required /></Field></div>
      <div className="field"><span>Platforms</span><div className="row">{PLATFORM_IDS.map((p) => <button type="button" className="chip" key={p} aria-pressed={Boolean(platforms[p])} onClick={() => toggle(p)}>{PLATFORMS[p].label}</button>)}</div><small>You can add platforms later.</small></div>
      {on.map((p) => <details key={p} className="stack" open={!c && on.length < 3}><summary style={{ fontWeight: 550 }}>{PLATFORMS[p].label}</summary>
        <div className="stack" style={{ paddingTop: 12 }}><div className="row"><small>Track</small>{PLATFORMS[p].metrics.map((m) => <button type="button" className="chip" key={m} aria-pressed={platforms[p]!.includes(m)} onClick={() => metric(p, m)}>{METRIC_LABELS[m]}</button>)}</div>
          {(SEARCH_PLATFORMS as readonly string[]).includes(p) && <div className="grid2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>{CRITERIA.map(([k, label]) => <Field key={k} label={k === 'activeWithinDays' ? label : `Min. ${k === 'minFollowers' ? PLATFORMS[p].followers.toLowerCase() : label.toLowerCase()}`}><input className="cell" type="number" min={0} value={criteria[p]?.[k] ?? ''} onChange={(e) => limit(p, k, e.target.value)} /></Field>)}</div>}</div></details>)}
      {metrics.length > 0 && <div className="field"><span>What results are worth</span><small>Used for ROI. Leave empty if a result has no money value. Revenue counts as entered.</small><div className="grid2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))' }}>{metrics.map((m) => <Field key={m} label={`One of: ${METRIC_LABELS[m].toLowerCase()}`}><input className="cell" type="number" min={0} step="any" value={worth[m] ?? ''} onChange={(e) => setWorth(({ [m]: _, ...rest }) => (e.target.value ? { ...rest, [m]: Number(e.target.value) } : rest))} /></Field>)}</div></div>}
      <div className="grid2"><Field label="Landing page" hint="Tracking links for each creator point here."><input name="landing_url" type="url" placeholder="https://" defaultValue={c?.landing_url ?? ''} /></Field><Field label="GitHub repository" hint="Counts stars gained from the first update."><input name="github_repo" placeholder="acme/sdk" defaultValue={c?.github_repo ?? ''} /></Field></div>
    </Form>
  );
}
