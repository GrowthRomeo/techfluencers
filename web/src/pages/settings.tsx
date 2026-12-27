import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { INTEGRATIONS, type Integration } from '../../../shared/integrations.ts';
import { api, showError, useAct, useApi } from '../api.ts';
import { ago } from '../format.ts';
import { toast } from '../toast.tsx';
import { Confirm, Copy, Dialog, Empty, Field, Form, Loading, Options, Problem, Segmented, Tabs } from '../ui.tsx';
import { ChangePassword, Enroll, SaveKey, usePost, type AuthState } from './gate.tsx';

type Tab = 'integrations' | 'email' | 'claude' | 'security' | 'people' | 'data';
export function SettingsPage({ state }: { state: AuthState }) {
  const tab = (useParams().tab ?? 'integrations') as Tab, go = useNavigate(), admin = state.user!.role === 'admin';
  const tabs: [Tab, string][] = admin ? [['integrations', 'Integrations'], ['email', 'Email'], ['claude', 'Claude and API'], ['security', 'Security'], ['people', 'People'], ['data', 'Sample data']] : [['security', 'Security']];
  const at = tabs.some(([t]) => t === tab) ? tab : tabs[0][0];
  return <><div className="head"><h1>Settings</h1></div><Tabs label="Settings" tabs={tabs} value={at} onChange={(t) => go(`/settings/${t}`)} />{at === 'integrations' && <Integrations groups={['ai', 'search', 'data', 'contacts']} />}{at === 'email' && <Email />}{at === 'claude' && <Claude />}{at === 'security' && <Security state={state} />}{at === 'people' && <People me={state.user!.id} />}{at === 'data' && <Sample />}</>;
}

const GROUPS: Record<Integration['group'], [string, string]> = { ai: ['AI', 'One is enough.'], search: ['Web search', 'One is enough. Exa covers every platform.'], data: ['Platform data', 'Followers, engagement and results.'], contacts: ['Contact details', 'Tried in this order until one finds an email.'], email: ['Sign-in apps', 'Needed once per install to connect Gmail or Outlook. SMTP does not need these.'] };

function Integrations({ groups }: { groups: Integration['group'][] }) {
  const { data, error } = useApi('integrations.list', {}), [q, setQ] = useSearchParams(), focus = q.get('focus');
  const [edit, setEdit] = useState<Integration>(), close = () => setEdit(undefined), opened = useRef<string>(undefined);
  useEffect(() => { if (focus && opened.current !== focus) { opened.current = focus; setEdit(INTEGRATIONS.find((i) => i.id === focus)); setQ({}, { replace: true }); } }, [focus, setQ]);
  const save = useAct('integrations.save', { done: (r) => (r.tested ? 'Key works and is saved.' : 'Key saved. It will be tried on first use.'), then: close }), remove = useAct('integrations.remove', { done: 'Key deleted.', then: close }), prefs = useAct('prefs.save', { done: 'Saved.' });
  if (error) return <Problem error={error} />;
  if (!data) return <Loading />;
  const on = (id: string) => data.items.find((i) => i.id === id)!, connected = (g: string) => INTEGRATIONS.filter((i) => (i.group === g || (g === 'search' && i.id === 'brightdata')) && on(i.id).connected);
  return (
    <>
      {groups.map((g) => <section className="panel" key={g}><div className="row between"><div><h2>{GROUPS[g][0]}</h2><p className="soft">{GROUPS[g][1]}</p></div>
        {(g === 'ai' || g === 'search') && connected(g).length > 1 && <label className="row"><small>Use first</small><select className="cell" value={(g === 'ai' ? data.prefs.aiProvider : data.prefs.searchProvider) ?? connected(g)[0].id} onChange={(e) => prefs.mutate(g === 'ai' ? { aiProvider: e.target.value as 'anthropic' } : { searchProvider: e.target.value })}>{connected(g).map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}</select></label>}</div>
        <div className="list">{INTEGRATIONS.filter((i) => i.group === g).map((i) => { const c = on(i.id); return <div key={i.id}><span><b style={{ fontWeight: 550 }}>{i.label}</b><br /><small>{i.use}</small>{g === 'ai' && c.connected && <><br /><Model id={i.id as 'anthropic'} value={data.prefs.models?.[i.id] ?? data.defaults[i.id as 'anthropic']} onPick={(m) => prefs.mutate({ models: { [i.id]: m } })} /></>}</span><span className="row" style={{ flex: 'none' }}>{c.connected && <small className="good">{c.connected === 'env' ? 'Set in .env' : `Connected${c.hint ? `, ends in ${c.hint}` : ''}`}</small>}<button className="btn small" onClick={() => setEdit(i)}>{c.connected ? 'Change' : 'Add key'}</button></span></div>; })}</div></section>)}
      <small>Keys are encrypted on {`this install`} and are only sent to the service they belong to. They are never shown again after saving.</small>
      {edit && <Dialog title={`Connect ${edit.label}`} onClose={close}><Form submit="Save" busy={save.isPending} onCancel={close} onSubmit={(v) => save.mutate({ id: edit.id, fields: v })}><p>{edit.use} <a href={edit.url} target="_blank" rel="noreferrer">Get it from {edit.label}</a>.</p>{edit.id.endsWith('_oauth') && <p>Add this redirect address there: <code>{location.origin}/api/oauth/callback</code></p>}{edit.id === 'anthropic' && <small>The default model, Claude Opus 5.6, needs 30-day data retention on your Anthropic account. If yours keeps no data, choose Claude Opus 5.5 after saving.</small>}{edit.fields.map((f, n) => <Field key={f.name} label={`${f.label}${f.optional && !f.label.includes('(') ? ' (optional)' : ''}`}><input name={f.name} type={f.plain ? 'text' : 'password'} required={!f.optional} autoComplete="off" autoFocus={n === 0} spellCheck={false} /></Field>)}{on(edit.id).connected === 'settings' && <button type="button" className="link" onClick={() => remove.mutate({ id: edit.id })}>Delete this key</button>}</Form></Dialog>}
    </>
  );
}

function Model({ id, value, onPick }: { id: 'anthropic' | 'openai' | 'gemini'; value: string; onPick: (m: string) => void }) {
  const [list, setList] = useState<string[]>();
  if (!list) return <small>Model: {value} <button className="link" onClick={() => api('integrations.models', { id }).then(setList, showError)}>Change</button></small>;
  return <select className="cell" aria-label="Model" value={value} onChange={(e) => { onPick(e.target.value); setList(undefined); }}>{!list.includes(value) && <option>{value}</option>}{list.map((m) => <option key={m}>{m}</option>)}</select>;
}

const PRESETS: Record<string, [string, number]> = { Gmail: ['smtp.gmail.com', 465], 'Zoho Mail': ['smtp.zoho.com', 465], Other: ['', 587] };
function Email() {
  const { data = [] } = useApi('email.accounts', {}), [q, setQ] = useSearchParams(), [open, setOpen] = useState(false), [preset, setPreset] = useState('Gmail');
  const smtp = useAct('email.connect_smtp', { done: 'Email connected.', then: () => setOpen(false) }), oauth = useAct('email.connect_oauth', { then: (r) => location.assign(r.url) }), remove = useAct('email.disconnect');
  const problem = q.get('problem'), ok = q.get('connected');
  useEffect(() => { if (problem) toast({ kind: 'error', text: problem }); if (ok) toast({ text: `${ok} is connected.` }); if (problem || ok) setQ({}, { replace: true }); }, [problem, ok, setQ]);
  return (
    <>
      <section className="panel"><h2>Sending addresses</h2>{data.length ? <div className="list">{data.map((a) => <div key={a.id}><span>{a.address}<br /><small>{{ google: 'Google', microsoft: 'Microsoft', smtp: 'SMTP' }[a.kind]}</small></span><button className="btn small" onClick={() => remove.mutate({ id: a.id })}>Disconnect</button></div>)}</div> : <Empty title="No address connected">The quickest way is SMTP with an app password. Google and Microsoft sign-in need a one-time setup below.</Empty>}
        <div className="row"><button className="btn primary" onClick={() => setOpen(true)}>Connect with SMTP</button><button className="btn" onClick={() => oauth.mutate({ kind: 'google' })}>Connect Google</button><button className="btn" onClick={() => oauth.mutate({ kind: 'microsoft' })}>Connect Microsoft</button></div></section>
      <Integrations groups={['email']} />
      {open && <Dialog title="Connect with SMTP" onClose={() => setOpen(false)}><Form submit="Test and save" busy={smtp.isPending} onCancel={() => setOpen(false)} onSubmit={(v) => smtp.mutate({ address: v.address, from_name: v.from_name, host: v.host, port: Number(v.port), user: v.user || v.address, pass: v.pass })}><Segmented label="Provider" value={preset} onChange={setPreset} options={Object.keys(PRESETS).map((p) => [p, p])} />{preset === 'Gmail' && <small>Use an <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">app password</a>, not your normal password.</small>}<div className="grid2"><Field label="Email address"><input name="address" type="email" required /></Field><Field label="Your name"><input name="from_name" /></Field></div><div className="grid2" key={preset}><Field label="Server"><input name="host" required defaultValue={PRESETS[preset][0]} /></Field><Field label="Port"><input name="port" type="number" required defaultValue={PRESETS[preset][1]} /></Field></div><div className="grid2"><Field label="Username" hint="Leave empty to use the address."><input name="user" autoComplete="off" /></Field><Field label="Password"><input name="pass" type="password" required autoComplete="off" /></Field></div></Form></Dialog>}
    </>
  );
}

function Claude() {
  const { data = [] } = useApi('tokens.list', {}), [open, setOpen] = useState(false), [token, setToken] = useState<string>();
  const add = useAct('tokens.create', { then: (r) => { setToken(r.token); setOpen(false); } }), revoke = useAct('tokens.revoke', { done: 'Token revoked.' });
  const url = `${location.origin}/mcp`, cmd = `claude mcp add --transport http techfluencers ${url} --header "Authorization: Bearer ${token ?? 'YOUR_TOKEN'}"`;
  return (
    <>
      <section className="panel"><h2>Use it from Claude Code</h2><p className="soft">Claude can search for creators, manage campaigns and write drafts. Create a token, then run this in a terminal. The app must be open and signed in.</p><code className="code">{cmd}</code><div className="row"><Copy text={cmd} label="Copy command" /></div>{token && <div className="note"><span>This token is shown once. It is already in the command above.</span><Copy text={token} label="Copy token" /></div>}</section>
      <section className="panel"><div className="row between"><div><h2>Access tokens</h2><p className="soft">For Claude Code and your own scripts. Every action is listed at <a href="/api/actions" target="_blank" rel="noreferrer">/api/actions</a>.</p></div><button className="btn primary" onClick={() => setOpen(true)}>Create token</button></div>{data.length > 0 && <div className="list">{data.map((t) => <div key={t.id}><span>{t.name}<br /><small>{{ read: 'Can read', write: 'Can read and change', send: 'Can read, change and send email' }[t.scope]}. {t.last_used_at ? `Used ${ago(t.last_used_at)}` : 'Not used yet'}</small></span><button className="btn small" onClick={() => revoke.mutate({ id: t.id })}>Revoke</button></div>)}</div>}</section>
      {open && <Dialog title="Create token" onClose={() => setOpen(false)}><Form submit="Create token" busy={add.isPending} onCancel={() => setOpen(false)} onSubmit={(v) => add.mutate({ name: v.name, scope: v.scope as 'read' })}><Field label="Name"><input name="name" required defaultValue="Claude Code" /></Field><Field label="Access"><select name="scope" defaultValue="write"><option value="read">Read only</option><option value="write">Read and change</option><option value="send">Read, change and send email</option></select></Field></Form></Dialog>}
    </>
  );
}

function Security({ state }: { state: AuthState }) {
  const u = state.user!, [open, setOpen] = useState<'enroll' | 'off' | 'password' | 'key'>(), [key, setKey] = useState<string>(), close = () => { setOpen(undefined); setKey(undefined); };
  const off = usePost('/api/auth/totp/disable', () => { close(); location.reload(); }), rekey = usePost('/api/auth/recovery-key', (r) => setKey(r.recoveryKey));
  return (
    <>
      <section className="panel"><div className="list">
        <div><span><b style={{ fontWeight: 550 }}>Two-factor sign-in</b><br /><small>{u.totpEnabled ? 'On. You enter a code each time you sign in.' : 'Off. Turn it on to need a code from your phone as well as your password.'}</small></span>{u.totpEnabled ? state.mode === 'local' && <button className="btn small" onClick={() => setOpen('off')}>Turn off</button> : <button className="btn primary small" onClick={() => setOpen('enroll')}>Turn on</button>}</div>
        <div><span><b style={{ fontWeight: 550 }}>Password</b><br /><small>Also encrypts your keys.</small></span><button className="btn small" onClick={() => setOpen('password')}>Change</button></div>
        {u.role === 'admin' && <div><span><b style={{ fontWeight: 550 }}>Recovery key</b><br /><small>Making a new one stops the old one working.</small></span><button className="btn small" onClick={() => setOpen('key')}>Make a new key</button></div>}</div></section>
      <section className="panel"><h2>What is protected</h2><p>API keys, creators’ emails and phone numbers, email text and contract terms are encrypted.{state.mode === 'local' ? ' Without your password they cannot be read, even by someone who copies your files.' : ' The server holds the key in MASTER_KEY.'}</p><p>Names, public profile numbers, prices and notes are not encrypted, so they stay searchable. {state.mode === 'local' ? 'Turn on FileVault or BitLocker to protect those too.' : 'Turn on encryption at your database provider to protect those too.'}</p></section>
      {open === 'enroll' && <Dialog title="Turn on two-factor sign-in" onClose={close}><div className="body" style={{ padding: 0 }}><Enroll onDone={() => { close(); toast({ text: 'Two-factor sign-in is on.' }); }} /></div></Dialog>}
      {open === 'off' && <Dialog title="Turn off two-factor sign-in?" onClose={close}><Form submit="Turn off" danger busy={off.isPending} onCancel={close} onSubmit={(v) => off.mutate(v)}><p>Your password alone will unlock your keys.</p><Field label="Current six-digit code" error={off.error?.message}><input name="code" inputMode="numeric" required /></Field></Form></Dialog>}
      {open === 'password' && <Dialog title="Change password" onClose={close}><ChangePassword onDone={() => { close(); toast({ text: 'Password changed.' }); }} /></Dialog>}
      {open === 'key' && <Dialog title={key ? 'New recovery key' : 'Make a new recovery key'} onClose={close}>{key ? <div className="body"><SaveKey value={key} onDone={close} /></div> : <Form submit="Make a new key" busy={rekey.isPending} onCancel={close} onSubmit={(v) => rekey.mutate(v)}><Field label="Your password" error={rekey.error?.message}><input type="password" name="current" required autoComplete="current-password" /></Field></Form>}</Dialog>}
    </>
  );
}

function People({ me }: { me: number }) {
  const { data = [] } = useApi('users.list', {}), [open, setOpen] = useState(false), [gone, setGone] = useState<{ id: number; name: string }>();
  const add = useAct('users.create', { done: 'Added. Give them the temporary password yourself.', then: () => setOpen(false) }), remove = useAct('users.remove', { done: 'Access removed.', then: () => setGone(undefined) });
  return (
    <>
      <section className="panel"><div className="row between"><div><h2>People</h2><p className="soft">Everyone here can see every organization. Only admins can change settings.</p></div><button className="btn primary" onClick={() => setOpen(true)}>Add person</button></div><div className="list">{data.map((u) => <div key={u.id}><span>{u.name}<br /><small>{u.email}, {u.role}{u.must_change_password ? ', has not signed in yet' : u.totp_enabled ? ', two-factor on' : ''}</small></span>{u.id !== me && <button className="btn small" onClick={() => setGone(u)}>Remove</button>}</div>)}</div></section>
      {open && <Dialog title="Add person" onClose={() => setOpen(false)}><Form submit="Add person" busy={add.isPending} onCancel={() => setOpen(false)} onSubmit={(v) => add.mutate({ name: v.name, email: v.email, role: v.role as 'member', password: v.password })}><Field label="Name"><input name="name" required /></Field><Field label="Email"><input name="email" type="email" required /></Field><Field label="Role"><select name="role" defaultValue="member"><Options of={['member', 'admin']} /></select></Field><Field label="Temporary password" hint="At least 12 characters. They choose their own when they sign in."><input name="password" required minLength={12} autoComplete="off" /></Field></Form></Dialog>}
      {gone && <Confirm title={`Remove ${gone.name}?`} action="Remove access" busy={remove.isPending} onClose={() => setGone(undefined)} onYes={() => remove.mutate({ id: gone.id })} text="They are signed out and their access tokens stop working." />}
    </>
  );
}

function Sample() {
  const load = useAct('sample.load', { done: 'Sample data loaded.' }), remove = useAct('sample.remove', { done: 'Sample data removed.' });
  return <section className="panel"><h2>Sample data</h2><p>Two invented organizations with creators, campaigns and results, for looking around. Removing it leaves your own data alone.</p><div className="row"><button className="btn" disabled={load.isPending} onClick={() => load.mutate({})}>Load sample data</button><button className="btn" disabled={remove.isPending} onClick={() => remove.mutate({})}>Remove sample data</button></div></section>;
}
