import { useState } from 'react';
import { RefreshCw, Star, Trash2, X } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import { PLATFORMS } from '../../../shared/catalog.ts';
import { INTEGRATIONS } from '../../../shared/integrations.ts';
import { api, client, showError, useAct, useApi, type Out } from '../api.ts';
import { ago, cents, compact, money, words } from '../format.ts';
import { useScope } from '../scope.tsx';
import { toast } from '../toast.tsx';
import { Avatar, Confirm, Dialog, Empty, Field, Form, Loading, PlatformTag, Problem, Status, useDebounced } from '../ui.tsx';

type C = Out<'creators.get'>;
export function CreatorPage() {
  const id = Number(useParams().id), go = useNavigate(), { orgId } = useScope();
  const { data: c, error } = useApi('creators.get', { id });
  const { data: messages = [] } = useApi('messages.list', { creator_id: id });
  const [open, setOpen] = useState<'edit' | 'merge' | 'delete' | 'org'>();
  const close = () => setOpen(undefined);
  const update = useAct('creators.update'), remove = useAct('creators.delete', { done: 'Creator deleted.', then: () => go('/creators') });
  const setOrg = useAct('creators.set_orgs', { then: close });
  const { orgs } = useScope();
  if (error) return <Problem error={error} />;
  if (!c) return <Loading />;
  const campaigns = [...c.campaigns].sort((a, b) => Number(b.org_id === orgId) - Number(a.org_id === orgId));
  const others = orgs.filter((o) => !c.orgs.some((x) => x.id === o.id));
  return (
    <>
      <div className="head"><div className="who"><Avatar name={c.name} src={c.avatar_url} size={60} /><div><h1>{c.name}</h1><p className="soft">{[c.headline, c.company, c.location].filter(Boolean).join(', ') || 'No headline yet'}</p>{c.website && <a href={c.website} target="_blank" rel="noreferrer">{c.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</a>}</div></div>
        <div className="row"><button className={`icon ${c.starred ? 'on' : ''}`} aria-pressed={c.starred} aria-label={c.starred ? 'Unstar' : 'Star'} onClick={() => update.mutate({ id, starred: !c.starred })}><Star size={18} fill={c.starred ? 'currentColor' : 'none'} /></button><button className="btn" onClick={() => setOpen('edit')}>Edit</button><button className="btn" onClick={() => setOpen('merge')}>Merge</button><Link className="btn primary" to={`/outreach?creator=${id}`}>Write email</Link></div></div>
      {c.do_not_contact && <div className="note"><span>{c.name} is marked do not contact. Emails to them are blocked.</span><button className="btn small" onClick={() => update.mutate({ id, do_not_contact: false })}>Allow contact</button></div>}
      <div className="cols">
        <div className="stack" style={{ gap: 22 }}>
          <Profiles c={c} />
          <section className="panel"><h2>Campaigns</h2>{campaigns.length ? <div className="table"><table><thead><tr><th>Campaign</th><th>Organization</th><th>Stage</th><th className="num">Agreed price</th><th className="num">Paid</th></tr></thead><tbody>{campaigns.map((m) => <tr key={m.id}><td><Link to={`/campaigns/${m.id}`}>{m.name}</Link>{m.project && <><br /><small>{m.project}</small></>}</td><td>{m.org_name}</td><td><Status s={m.stage} /></td><td className="num">{money(m.agreed_price_cents, m.currency)}<br /><small>{words(m.pricing_model)}</small></td><td className="num">{money(m.paid_cents, m.currency)}</td></tr>)}</tbody></table></div> : <p className="soft">Not in any campaign yet.</p>}</section>
          {c.bio && <section className="panel"><h2>Bio</h2><p style={{ whiteSpace: 'pre-wrap' }}>{c.bio}</p></section>}
          {messages.length > 0 && <section className="panel"><h2>Emails</h2><div className="list">{messages.map((m) => <details key={m.id} style={{ display: 'block' }}><summary><Status s={m.status} /> {m.subject} <small>{ago(m.sent_at ?? m.created_at)}</small></summary><p style={{ whiteSpace: 'pre-wrap', paddingTop: 10 }}>{m.body}</p></details>)}</div></section>}
          <section className="panel"><h2>Activity</h2>{c.activity.length ? <div className="list">{c.activity.map((a) => <div key={a.id}><span>{a.text}{a.by && <small> by {a.by}</small>}</span><small style={{ flex: 'none' }}>{ago(a.created_at)}</small></div>)}</div> : <p className="soft">Nothing recorded yet.</p>}</section>
        </div>
        <div className="stack" style={{ gap: 22 }}>
          <Contacts c={c} /><KeywordsPanel c={c} /><Rates c={c} />
          <section className="panel"><div className="row between"><h2>Organizations</h2>{others.length > 0 && <button className="btn small" onClick={() => setOpen('org')}>Add</button>}</div>{c.orgs.length ? <div className="list">{c.orgs.map((o) => <div key={o.id}><Link to={`/organizations/${o.id}`}>{o.name}</Link><button className="icon" aria-label={`Remove from ${o.name}`} onClick={() => setOrg.mutate({ creator_ids: [id], org_id: o.id, member: false })}><X size={15} /></button></div>)}</div> : <p className="soft">Only in the master list.</p>}</section>
          {c.notes && <section className="panel"><h2>Notes</h2><p style={{ whiteSpace: 'pre-wrap' }}>{c.notes}</p></section>}
          <div className="row">{!c.do_not_contact && <button className="btn quiet small" onClick={() => update.mutate({ id, do_not_contact: true })}>Mark do not contact</button>}<button className="btn quiet small" onClick={() => setOpen('delete')}>Delete creator</button></div>
        </div>
      </div>
      {open === 'edit' && <Edit c={c} onClose={close} />}{open === 'merge' && <Merge c={c} onClose={close} />}
      {open === 'delete' && <Confirm title={`Delete ${c.name}?`} action="Delete creator" busy={remove.isPending} onClose={close} onYes={() => remove.mutate({ ids: [id] })} text="This removes them from every organization and campaign, with their contacts and prices. It cannot be undone." />}
      {open === 'org' && <Dialog title="Add to organization" onClose={close}><Form submit="Add" busy={setOrg.isPending} onCancel={close} onSubmit={(v) => setOrg.mutate({ creator_ids: [id], org_id: Number(v.id), member: true })}><Field label="Organization"><select name="id">{others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field></Form></Dialog>}
    </>
  );
}

function Profiles({ c }: { c: C }) {
  const [busy, setBusy] = useState<number>(), [adding, setAdding] = useState(false);
  const add = useAct('creators.add_profile', { then: () => setAdding(false) }), remove = useAct('creators.remove_profile');
  const refresh = async (pid: number, name: string) => {
    setBusy(pid);
    try {
      let r = await api('creators.refresh', { profile_id: pid });
      if (!r.done) toast({ text: `Reading ${name}. This can take a few minutes, and you can keep working.` });
      while (!r.done) { await new Promise((ok) => setTimeout(ok, 8000)); r = await api('creators.refresh', { profile_id: pid, state: r.state }); }
      void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'auth' }); toast({ text: `${name} numbers updated.` });
    } catch (e) { showError(e); } finally { setBusy(undefined); }
  };
  return (
    <section className="panel"><div className="row between"><h2>Profiles</h2><button className="btn small" onClick={() => setAdding(true)}>Add profile</button></div>
      {c.profiles.length ? <div className="table"><table><thead><tr><th>Profile</th><th className="num">Followers</th><th className="num">Engagement</th><th className="num">Posts a month</th><th className="num">Last post</th><th><span className="sr">Actions</span></th></tr></thead><tbody>{c.profiles.map((p) => <tr key={p.id}><td><a href={p.url} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}><PlatformTag p={p.platform} full /> <span>{/^UC[\w-]{22}$/.test(p.handle) ? c.name : p.handle.replace(/^(company|authors)\//, '')}</span></a><br /><small>{p.enriched_at ? `Checked ${ago(p.enriched_at)}` : 'Not checked yet'}</small></td><td className="num">{compact(p.followers)}</td><td className="num" title={`${compact(p.avg_likes)} likes, ${compact(p.avg_comments)} comments per post`}>{compact(p.avg_engagement)}</td><td className="num">{p.posts_per_month ?? '–'}</td><td className="num">{ago(p.last_post_at)}</td><td className="num"><button className="icon" disabled={busy !== undefined} aria-label={`Update ${PLATFORMS[p.platform].label} numbers`} onClick={() => void refresh(p.id, PLATFORMS[p.platform].label)}><RefreshCw size={15} style={busy === p.id ? { opacity: 0.4 } : undefined} /></button><button className="icon" aria-label={`Remove ${PLATFORMS[p.platform].label} profile`} onClick={() => remove.mutate({ profile_id: p.id })}><Trash2 size={15} /></button></td></tr>)}</tbody></table></div> : <Empty title="No profiles">Add a profile link to track followers and engagement.</Empty>}
      {adding && <Dialog title="Add profile" onClose={() => setAdding(false)}><Form submit="Add profile" busy={add.isPending} onCancel={() => setAdding(false)} onSubmit={(v) => add.mutate({ creator_id: c.id, url: v.url })}><Field label="Profile link"><input name="url" type="url" required placeholder="https://dev.to/handle" /></Field></Form></Dialog>}
    </section>
  );
}

function Contacts({ c }: { c: C }) {
  const find = useAct('creators.find_contacts', { done: (r) => (r.added ? `Found ${r.added} contact detail${r.added > 1 ? 's' : ''}.` : r.found ? 'Nothing new. These details are already saved.' : `No contact details found. Tried ${r.tried.join(', ')}.`) });
  const add = useAct('creators.add_contact'), remove = useAct('creators.remove_contact'), [adding, setAdding] = useState(false);
  return (
    <section className="panel"><div className="row between"><h2>Contact</h2><div className="row"><button className="btn small" disabled={find.isPending} onClick={() => find.mutate({ creator_id: c.id })}>{find.isPending ? 'Looking…' : 'Find email'}</button><button className="btn small" onClick={() => setAdding(!adding)}>Add</button></div></div>
      {c.contacts.length ? <div className="list">{c.contacts.map((x) => <div key={x.id}><span><a href={`${x.kind === 'email' ? 'mailto' : 'tel'}:${x.value}`}>{x.value}</a><br /><small>{[INTEGRATIONS.find((i) => i.id === x.source)?.label ?? words(x.source), x.confidence].filter(Boolean).join(', ')}</small></span><button className="icon" aria-label={`Delete ${x.value}`} onClick={() => remove.mutate({ contact_id: x.id })}><Trash2 size={15} /></button></div>)}</div> : !adding && <p className="soft">No email or phone saved.</p>}
      {adding && <Form submit="Save" busy={add.isPending} onCancel={() => setAdding(false)} onSubmit={(v) => add.mutate({ creator_id: c.id, kind: v.value.includes('@') ? 'email' : 'phone', value: v.value }, { onSuccess: () => setAdding(false) })}><Field label="Email or phone"><input name="value" required autoFocus /></Field></Form>}
    </section>
  );
}

function KeywordsPanel({ c }: { c: C }) {
  const set = useAct('creators.set_keywords'), [term, setTerm] = useState('');
  const cats = [...new Set(c.keywords.map((k) => k.category ?? ''))].sort();
  return (
    <section className="panel"><h2>Keywords</h2>
      {cats.map((cat) => <div key={cat} className="row" style={{ gap: 6 }}>{cat && <small>{cat}</small>}{c.keywords.filter((k) => (k.category ?? '') === cat).map((k) => <span className="tag" key={k.id}>{k.evidence_url ? <a href={k.evidence_url} target="_blank" rel="noreferrer" title={k.evidence_title ?? ''}>{k.term}</a> : k.term}<button aria-label={`Remove ${k.term}`} onClick={() => set.mutate({ creator_ids: [c.id], remove_ids: [k.id] })}><X size={12} /></button></span>)}</div>)}
      <form className="row" style={{ flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); if (term.trim()) set.mutate({ creator_ids: [c.id], add: [term] }, { onSuccess: () => setTerm('') }); }}><input className="cell" aria-label="New keyword" placeholder="Add a keyword" maxLength={60} value={term} onChange={(e) => setTerm(e.target.value)} /><button className="btn small" disabled={!term.trim()}>Add</button></form>
    </section>
  );
}

function Rates({ c }: { c: C }) {
  const add = useAct('creators.set_rate'), remove = useAct('creators.remove_rate'), [open, setOpen] = useState(false), [bad, setBad] = useState('');
  return (
    <section className="panel"><div className="row between"><h2>Usual rates</h2><button className="btn small" onClick={() => setOpen(!open)}>Add</button></div>
      {c.rates.length ? <div className="list">{c.rates.map((r) => <div key={r.id}><span>{r.label}</span><span className="row"><b style={{ fontWeight: 550 }}>{money(r.amount_cents, r.currency)}</b><button className="icon" aria-label={`Delete ${r.label}`} onClick={() => remove.mutate({ id: r.id })}><Trash2 size={15} /></button></span></div>)}</div> : !open && <p className="soft">Save what they normally charge. Prices agreed for a campaign are kept on the campaign.</p>}
      {open && <Form submit="Save rate" busy={add.isPending} onCancel={() => setOpen(false)} onSubmit={(v) => { const a = cents(v.amount); if (a === undefined) return setBad('Enter an amount, such as 1500.'); setBad(''); add.mutate({ creator_id: c.id, label: v.label, amount_cents: a, currency: v.currency.toUpperCase() }, { onSuccess: () => setOpen(false) }); }}><Field label="For"><input name="label" required placeholder="Sponsored video" maxLength={80} /></Field><div className="grid2" style={{ gridTemplateColumns: '2fr 1fr' }}><Field label="Amount" error={bad || undefined}><input name="amount" required inputMode="decimal" /></Field><Field label="Currency"><input name="currency" defaultValue="USD" maxLength={3} required /></Field></div></Form>}
    </section>
  );
}

function Edit({ c, onClose }: { c: C; onClose: () => void }) {
  const save = useAct('creators.update', { done: 'Saved.', then: onClose });
  return (
    <Dialog title={`Edit ${c.name}`} onClose={onClose}><Form submit="Save" busy={save.isPending} onCancel={onClose} onSubmit={(v) => save.mutate({ id: c.id, ...v })}>
      <Field label="Name"><input name="name" defaultValue={c.name} required /></Field><Field label="Headline"><input name="headline" defaultValue={c.headline} maxLength={200} /></Field>
      <div className="grid2"><Field label="Company"><input name="company" defaultValue={c.company} /></Field><Field label="Location"><input name="location" defaultValue={c.location} /></Field></div>
      <Field label="Website"><input name="website" type="url" defaultValue={c.website ?? ''} /></Field><Field label="Notes"><textarea name="notes" defaultValue={c.notes} /></Field>
    </Form></Dialog>
  );
}

function Merge({ c, onClose }: { c: C; onClose: () => void }) {
  const [q, setQ] = useState(''), [pick, setPick] = useState<{ id: number; name: string }>(), text = useDebounced(q.trim());
  const { data } = useApi('creators.list', { q: text, limit: 8 }, { enabled: text.length > 1 });
  const merge = useAct('creators.merge', { done: 'Records merged.', then: onClose });
  if (pick) return <Confirm title={`Merge ${pick.name} into ${c.name}?`} action="Merge" busy={merge.isPending} onClose={onClose} onYes={() => merge.mutate({ keep_id: c.id, remove_id: pick.id })} text={`Profiles, keywords, contacts and campaigns move to ${c.name}, and the other record is removed. This cannot be undone.`} />;
  return <Dialog title="Merge a duplicate" onClose={onClose}><div className="body"><Field label="Find the other record of this person"><input type="search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></Field><div className="list">{data?.items.filter((x) => x.id !== c.id).map((x) => <div key={x.id}><span>{x.name} <small>{x.platforms.map((p) => PLATFORMS[p].label).join(', ')}</small></span><button className="btn small" onClick={() => setPick(x)}>Choose</button></div>)}</div></div></Dialog>;
}
