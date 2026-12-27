import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { STAGES, type Stage } from '../../../shared/catalog.ts';
import { useAct, useApi, type Out } from '../api.ts';
import { ago, plural, words } from '../format.ts';
import { useScope } from '../scope.tsx';
import { Confirm, Dialog, Empty, Field, Form, Loading, Problem, Status, Tabs, useSelection } from '../ui.tsx';

type Tab = 'write' | 'drafts' | 'sent' | 'templates';
export function Outreach() {
  const [q, setQ] = useSearchParams(), tab = (q.get('tab') ?? 'write') as Tab, setTab = (t: Tab) => setQ((p) => { const n = new URLSearchParams(p); n.set('tab', t); return n; }, { replace: true });
  const { data: messages, error } = useApi('messages.list', {});
  if (error) return <Problem error={error} />;
  if (!messages) return <Loading />;
  const drafts = messages.filter((m) => m.status !== 'sent'), sent = messages.filter((m) => m.status === 'sent');
  return (
    <>
      <div className="head"><h1>Outreach</h1></div>
      <Tabs label="Outreach" value={tab} onChange={setTab} tabs={[['write', 'Write'], ['drafts', 'Drafts', drafts.length], ['sent', 'Sent', sent.length], ['templates', 'Templates']]} />
      {tab === 'write' && <Write key={`${q.get('creator')}|${q.get('campaign')}`} creator={Number(q.get('creator')) || undefined} campaign={Number(q.get('campaign')) || undefined} onDone={() => setTab('drafts')} />}{tab === 'drafts' && <Drafts items={drafts} />}{tab === 'sent' && <List items={sent} empty="Nothing sent yet" />}{tab === 'templates' && <Templates />}
    </>
  );
}
const FIELDS = 'Fields: {{first_name}}, {{name}}, {{campaign}}, {{organization}}, {{sender}}.';

function Write({ creator, campaign, onDone }: { creator?: number; campaign?: number; onDone: () => void }) {
  const { orgId } = useScope();
  const { data: accounts } = useApi('email.accounts', {}), { data: templates = [] } = useApi('templates.list', {}), { data: campaigns = [] } = useApi('campaigns.list', { org_id: orgId }), { data: groups = [] } = useApi('groups.list', { org_id: orgId });
  const { data: one } = useApi('creators.get', { id: creator! }, { enabled: Boolean(creator) });
  const [to, setTo] = useState(creator ? 'one' : 'campaign'), [camp, setCamp] = useState(campaign ? String(campaign) : ''), [stages, setStages] = useState<Stage[]>(['shortlisted']), [subject, setSubject] = useState(''), [body, setBody] = useState('');
  const draft = useAct('messages.draft', { done: (r) => `${plural(r.drafts.length, 'draft')} ready to check.${r.skipped.length ? ` Skipped ${r.skipped.slice(0, 4).map((s) => `${s.name} (${s.reason})`).join(', ')}${r.skipped.length > 4 ? ` and ${r.skipped.length - 4} more` : ''}.` : ''}`, then: (r) => { if (r.drafts.length) onDone(); } });
  if (!accounts) return <Loading />;
  if (!accounts.length) return <div className="panel"><Empty title="Connect an email address first" action={<Link className="btn primary" to="/settings/email">Connect email</Link>}>Gmail, Outlook and any mailbox with SMTP work.</Empty></div>;
  return (
    <section className="panel" style={{ maxWidth: 780 }}><Form submit="Make drafts" busy={draft.isPending} onSubmit={(v) => draft.mutate({ account_id: Number(v.account), subject, body, campaign_id: Number(camp) || undefined, ...(to === 'one' ? { creator_ids: [creator!] } : to === 'group' ? { group_id: Number(v.group) } : { stages }) })}>
      <div className="grid2"><Field label="To"><select value={to} onChange={(e) => setTo(e.target.value)}>{creator && <option value="one">{one?.name ?? 'This creator'}</option>}<option value="campaign">Creators in a campaign</option>{groups.length > 0 && <option value="group">A group</option>}</select></Field>{to === 'group' && <Field label="Group"><select name="group" required>{groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.members})</option>)}</select></Field>}<Field label={to === 'campaign' ? 'Campaign' : 'About campaign (optional)'}><select value={camp} required={to === 'campaign'} onChange={(e) => setCamp(e.target.value)}><option value="">{to === 'campaign' ? 'Choose a campaign' : 'None'}</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.org_name})</option>)}</select></Field><Field label="From"><select name="account">{accounts.map((a) => <option key={a.id} value={a.id}>{a.address}</option>)}</select></Field></div>
      {to === 'campaign' && <div className="row"><small>Stages</small>{STAGES.filter((s) => s !== 'declined').map((s) => <button type="button" key={s} className="chip" aria-pressed={stages.includes(s)} onClick={() => setStages((l) => (l.includes(s) ? (l.length > 1 ? l.filter((x) => x !== s) : l) : [...l, s]))}>{words(s)}</button>)}</div>}
      {templates.length > 0 && <Field label="Start from a template"><select value="" onChange={(e) => { const t = templates.find((x) => x.id === Number(e.target.value)); if (t) { setSubject(t.subject); setBody(t.body); } }}><option value="">Choose a template</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>}
      <Field label="Subject"><input value={subject} onChange={(e) => setSubject(e.target.value)} required maxLength={300} /></Field><Field label="Message" hint={FIELDS}><textarea value={body} onChange={(e) => setBody(e.target.value)} required style={{ minHeight: 220 }} /></Field><small>Each creator gets their own email. Nothing is sent until you check the drafts.</small>
    </Form></section>
  );
}

type Msg = Out<'messages.list'>[number];
function Drafts({ items }: { items: Msg[] }) {
  const sel = useSelection(), [ask, setAsk] = useState(false), [edit, setEdit] = useState<Msg>();
  const send = useAct('messages.send', { done: (r) => `Sent ${plural(r.sent, 'email')}.${r.failed.length ? ` ${r.failed.length} failed: ${r.failed[0].reason}` : ''}`, then: () => { setAsk(false); sel.clear(); } }), remove = useAct('messages.delete', { then: sel.clear }), save = useAct('messages.edit', { then: () => setEdit(undefined) });
  const chosen = items.filter((m) => sel.has(m.id) && m.status !== 'sending');
  return (
    <>
      {items.length > 0 && <div className="row between"><label className="check"><input type="checkbox" checked={items.every((m) => sel.has(m.id))} onChange={(e) => (e.target.checked ? sel.set(items.map((m) => m.id)) : sel.clear())} />Select all</label><div className="row"><button className="btn" disabled={!chosen.length} onClick={() => remove.mutate({ ids: chosen.map((m) => m.id) })}>Delete</button><button className="btn primary" disabled={!chosen.length || chosen.length > 50} onClick={() => setAsk(true)}>Send {chosen.length || ''}</button></div></div>}
      <List items={items} empty="No drafts" sel={sel} onEdit={setEdit} />
      {ask && <Confirm title={`Send ${plural(chosen.length, 'email')}?`} action="Send now" busy={send.isPending} onClose={() => setAsk(false)} onYes={() => send.mutate({ ids: chosen.map((m) => m.id) })} text={<>To {chosen.slice(0, 6).map((m) => `${m.creator} (${m.to})`).join(', ')}{chosen.length > 6 && ` and ${chosen.length - 6} more`}. Sent emails cannot be taken back.</>} />}
      {edit && <Dialog title={`Email to ${edit.creator}`} onClose={() => setEdit(undefined)}><Form submit="Save draft" busy={save.isPending} onCancel={() => setEdit(undefined)} onSubmit={(v) => save.mutate({ id: edit.id, subject: v.subject, body: v.body })}><Field label="Subject"><input name="subject" defaultValue={edit.subject} required /></Field><Field label="Message"><textarea name="body" defaultValue={edit.body} required style={{ minHeight: 240 }} /></Field></Form></Dialog>}
    </>
  );
}

function List({ items, empty, sel, onEdit }: { items: Msg[]; empty: string; sel?: ReturnType<typeof useSelection>; onEdit?: (m: Msg) => void }) {
  if (!items.length) return <div className="panel"><Empty title={empty} /></div>;
  return <div className="table"><table><thead><tr>{sel && <th><span className="sr">Select</span></th>}<th>To</th><th>Email</th><th className="hide-s">Campaign</th><th>Status</th><th className="num">When</th></tr></thead><tbody>{items.map((m) => <tr key={m.id}>{sel && <td><input type="checkbox" aria-label={`Select email to ${m.creator}`} checked={sel.has(m.id)} onChange={() => sel.toggle(m.id)} /></td>}<td><Link to={`/creators/${m.creator_id}`}>{m.creator}</Link><br /><small>{m.to}</small></td><td>{onEdit ? <button className="link" style={{ color: 'inherit' }} onClick={() => onEdit(m)}>{m.subject}</button> : m.subject}<br /><small>{m.body.slice(0, 90)}{m.body.length > 90 && '…'}</small>{m.error && <><br /><small className="bad">{m.error}</small></>}</td><td className="hide-s">{m.campaign ?? '–'}</td><td><Status s={m.status} /></td><td className="num soft">{ago(m.sent_at ?? m.created_at)}</td></tr>)}</tbody></table></div>;
}

function Templates() {
  const { data = [] } = useApi('templates.list', {}), [edit, setEdit] = useState<Partial<(typeof data)[number]>>(), save = useAct('templates.save', { done: 'Template saved.', then: () => setEdit(undefined) }), remove = useAct('templates.delete', { then: () => setEdit(undefined) });
  return (
    <>
      <div className="row between"><p className="soft">Reusable messages.</p><button className="btn primary" onClick={() => setEdit({ subject: 'Working together on {{campaign}}', body: 'Hi {{first_name}},\n\n\n\n{{sender}}\n{{organization}}' })}>New template</button></div>
      <div className="panel">{data.length ? <div className="list">{data.map((t) => <div key={t.id}><span>{t.name}<br /><small>{t.subject}</small></span><button className="btn small" onClick={() => setEdit(t)}>Edit</button></div>)}</div> : <Empty title="No templates yet" />}</div>
      {edit && <Dialog title={edit.id ? 'Edit template' : 'New template'} onClose={() => setEdit(undefined)}><Form submit="Save template" busy={save.isPending} onCancel={() => setEdit(undefined)} onSubmit={(v) => save.mutate({ id: edit.id, name: v.name, subject: v.subject, body: v.body })}><Field label="Name"><input name="name" defaultValue={edit.name} required maxLength={100} /></Field><Field label="Subject"><input name="subject" defaultValue={edit.subject} required /></Field><Field label="Message" hint={FIELDS}><textarea name="body" defaultValue={edit.body} required style={{ minHeight: 220 }} /></Field>{edit.id && <button type="button" className="link" onClick={() => remove.mutate({ id: edit.id! })}>Delete template</button>}</Form></Dialog>}
    </>
  );
}
