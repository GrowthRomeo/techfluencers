import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAct, useApi } from '../api.ts';
import { compact, money, percent, plural } from '../format.ts';
import { useScope } from '../scope.tsx';
import { Avatar, Confirm, Dialog, Empty, Field, Form, Loading, PlatformTag, Problem, Stat, Status } from '../ui.tsx';

function Fields({ o }: { o?: { name: string; website: string | null } }) { return <><Field label="Name"><input name="name" required maxLength={120} defaultValue={o?.name} autoFocus /></Field><Field label="Website"><input name="website" type="url" placeholder="https://" defaultValue={o?.website ?? ''} /></Field></>; }

export function Orgs() {
  const { orgs, setOrg } = useScope(), [open, setOpen] = useState(false);
  const add = useAct('orgs.create', { done: 'Organization added.', then: () => setOpen(false) });
  return (
    <>
      <div className="head"><div><h1>Organizations</h1><p className="soft">Each company has its own campaigns and projects. Creators and keywords are shared through the master lists.</p></div><button className="btn primary" onClick={() => setOpen(true)}>Add organization</button></div>
      {orgs.length ? <div className="table"><table><thead><tr><th>Organization</th><th className="num">Campaigns</th><th className="num">Creators</th><th className="num">Keywords</th><th><span className="sr">Actions</span></th></tr></thead><tbody>{orgs.map((o) => <tr key={o.id}><td><Link to={`/organizations/${o.id}`} style={{ fontWeight: 550 }}>{o.name}</Link></td><td className="num">{o.campaigns}{o.active_campaigns > 0 && <small> ({o.active_campaigns} active)</small>}</td><td className="num">{o.creators}</td><td className="num">{o.keywords}</td><td className="num"><button className="btn small" onClick={() => setOrg(o.id)}>Switch to</button></td></tr>)}</tbody></table></div> : <div className="panel"><Empty title="No organizations yet" action={<button className="btn primary" onClick={() => setOpen(true)}>Add organization</button>}>Start with the company you run campaigns for. Agencies can add one for each client.</Empty></div>}
      {open && <Dialog title="Add organization" onClose={() => setOpen(false)}><Form submit="Add organization" busy={add.isPending} onCancel={() => setOpen(false)} onSubmit={(v) => add.mutate({ name: v.name, website: v.website })}><Fields /></Form></Dialog>}
    </>
  );
}

export function OrgPage() {
  const id = Number(useParams().id), go = useNavigate(), { orgs, setOrg } = useScope(), o = orgs.find((x) => x.id === id);
  const { data: campaigns, error } = useApi('campaigns.list', { org_id: id });
  const { data: creators } = useApi('creators.list', { org_id: id, limit: 100 });
  const [open, setOpen] = useState<'edit' | 'delete'>(), close = () => setOpen(undefined);
  const save = useAct('orgs.update', { done: 'Saved.', then: close }), remove = useAct('orgs.delete', { done: 'Organization deleted.', then: () => { setOrg(undefined); go('/organizations'); } });
  if (error) return <Problem error={error} />;
  if (!o || !campaigns) return <Loading />;
  // Budgets in different currencies are not added together.
  const spend = [...new Set(campaigns.map((c) => c.currency))].map((cur) => money(campaigns.filter((c) => c.currency === cur).reduce((s, c) => s + Math.max(c.committed_cents, c.paid_cents), 0), cur)).join(' + ');
  return (
    <>
      <div className="head"><div><h1>{o.name}</h1>{o.website && <a href={o.website} target="_blank" rel="noreferrer">{o.website.replace(/^https?:\/\//, '')}</a>}</div><div className="row"><button className="btn" onClick={() => setOpen('delete')}>Delete</button><button className="btn" onClick={() => setOpen('edit')}>Edit</button><button className="btn primary" onClick={() => { setOrg(id); go('/campaigns'); }}>Open campaigns</button></div></div>
      <div className="stats"><Stat label="Campaigns" value={o.campaigns} note={`${o.active_campaigns} active`} /><Stat label="Creators" value={o.creators} /><Stat label="Keywords" value={o.keywords} /><Stat label="Spend" value={spend || '–'} note="Agreed or paid" /></div>
      <section className="stack"><h2>Campaigns</h2>{campaigns.length ? <div className="table"><table><thead><tr><th>Campaign</th><th>Status</th><th className="num">Creators</th><th className="num">Spend</th><th className="num">ROI</th></tr></thead><tbody>{campaigns.map((c) => <tr key={c.id}><td><Link to={`/campaigns/${c.id}`}>{c.name}</Link></td><td><Status s={c.status} /></td><td className="num">{c.creators}</td><td className="num">{money(Math.max(c.committed_cents, c.paid_cents), c.currency)}</td><td className="num">{percent(c.roi)}</td></tr>)}</tbody></table></div> : <p className="soft">No campaigns yet.</p>}</section>
      <section className="stack"><h2>Creators</h2><p className="soft">Open a creator to see every campaign they worked on and the price agreed.</p>{creators?.items.length ? <><div className="table"><table><thead><tr><th>Creator</th><th>Platforms</th><th>Keywords</th><th className="num">Followers</th></tr></thead><tbody>{creators.items.map((c) => <tr key={c.id}><td><div className="person"><Avatar name={c.name} src={c.avatar_url} /><div><Link to={`/creators/${c.id}`}>{c.name}</Link><small>{c.headline}</small></div></div></td><td><span className="row" style={{ gap: 4 }}>{c.platforms.map((p) => <PlatformTag key={p} p={p} />)}</span></td><td><span className="row" style={{ gap: 4 }}>{c.keywords.slice(0, 4).map((k) => <span className="tag" key={k.id}>{k.term}</span>)}</span></td><td className="num">{compact(c.max_followers)}</td></tr>)}</tbody></table></div>{creators.total > 100 && <button className="btn" onClick={() => { setOrg(id); go('/creators'); }}>See all {plural(creators.total, 'creator')}</button>}</> : <p className="soft">No creators yet.</p>}</section>
      {open === 'edit' && <Dialog title="Edit organization" onClose={close}><Form submit="Save" busy={save.isPending} onCancel={close} onSubmit={(v) => save.mutate({ id, name: v.name, website: v.website })}><Fields o={o} /></Form></Dialog>}
      {open === 'delete' && <Confirm title={`Delete ${o.name}?`} action="Delete organization" busy={remove.isPending} onClose={close} onYes={() => remove.mutate({ id })} text={`This deletes ${plural(o.campaigns, 'campaign')} with their projects, contracts, payments and results. Creators and keywords stay in the master lists. It cannot be undone.`} />}
    </>
  );
}
