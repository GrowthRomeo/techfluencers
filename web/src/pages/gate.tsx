import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { client, http } from '../api.ts';
import { Copy, Field, Form } from '../ui.tsx';

export interface AuthState { mode: 'local' | 'cloud'; desktop: boolean; setupNeeded: boolean; setupTokenNeeded: boolean; signedIn: boolean; pending: 'totp' | 'password' | 'enroll' | null; user: { id: number; email: string; name: string; role: string; totpEnabled: boolean } | null }

export const refreshAuth = () => client.invalidateQueries({ queryKey: ['auth'] });
export function usePost(path: string, then?: (r: any) => void) { return useMutation<any, Error, unknown>({ mutationFn: (b) => http(path, b), onSuccess: (r) => { if (then) then(r); else void refreshAuth(); } }); }
const Bad = ({ e }: { e: Error | null }) => (e ? <p className="bad" role="alert">{e.message}</p> : null);

export function Gate({ state, hold }: { state: AuthState; hold: (v: boolean) => void }) {
  const [recovering, setRecovering] = useState(false);
  const [key, setKey] = useState<string>();
  let body;
  if (key) body = <SaveKey value={key} onDone={() => { hold(false); void refreshAuth(); }} />;
  else if (state.setupNeeded) body = <Setup state={state} onKey={(k) => { hold(true); setKey(k); }} />;
  else if (!state.signedIn) body = recovering ? <Recover onBack={() => setRecovering(false)} /> : <Login state={state} onRecover={() => setRecovering(true)} />;
  else if (state.pending === 'totp') body = <Code />;
  else if (state.pending === 'password') body = <><h1>Choose your password</h1><p className="soft">You signed in with a temporary password.</p><ChangePassword /></>;
  else body = <><h1>Set up two-factor sign-in</h1><p className="soft">Hosted installs need a second step because anyone can reach the sign-in page.</p><Enroll /></>;
  return <div className="gate"><div className="panel"><span className="brand" style={{ padding: 0 }}><img src="/icon.svg" width="26" height="26" alt="" />Techfluencers</span>{body}{state.desktop && <Quit />}</div></div>;
}

/** The desktop app has no window of its own, so it is closed from here. */
export function Quit() {
  const [gone, setGone] = useState(false), post = usePost('/api/quit', () => setGone(true));
  if (gone) return <div className="gone" role="status"><div className="panel"><h1>Techfluencers is closed</h1><p className="soft">You can close this tab. Open the app again to come back.</p></div></div>;
  return <button className="link" onClick={() => post.mutate({})}>Quit the app</button>;
}

function Setup({ state, onKey }: { state: AuthState; onKey: (k: string) => void }) {
  const post = usePost('/api/auth/setup', (r) => onKey(r.recoveryKey));
  return (
    <><h1>Create your account</h1>
      <p className="soft">{state.mode === 'local' ? 'This account stays on this computer. Your password encrypts your API keys and contacts.' : 'This is the first admin account for this install.'}</p>
      <Form submit="Create account" busy={post.isPending} onSubmit={(v) => post.mutate(v)}>
        <Field label="Your name"><input name="name" required autoComplete="name" autoFocus /></Field>
        <Field label="Email"><input name="email" type="email" required autoComplete="username" /></Field>
        <Field label="Password" hint="At least 12 characters."><input name="password" type="password" required minLength={12} autoComplete="new-password" /></Field>
        {state.setupTokenNeeded && <Field label="Setup code" hint="The SETUP_TOKEN on your server, or the code in its log."><input name="setupToken" required /></Field>}
        <Bad e={post.error} />
      </Form></>
  );
}

export function SaveKey({ value, onDone }: { value: string; onDone: () => void }) {
  const [ok, setOk] = useState(false);
  return (
    <><h1>Save your recovery key</h1>
      <p className="soft">If you forget your password, this key is the only way back to your saved keys and contacts. It is shown once.</p>
      <code className="code">{value}</code><div className="row"><Copy text={value} label="Copy key" /></div>
      <label className="check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />I saved it somewhere safe</label>
      <button className="btn primary" disabled={!ok} onClick={onDone}>Continue</button></>
  );
}

function Login({ state, onRecover }: { state: AuthState; onRecover: () => void }) {
  const post = usePost('/api/auth/login');
  return (
    <><h1>Sign in</h1>{state.mode === 'local' && <p className="soft">Your API keys stay encrypted until you do.</p>}
      <Form submit="Sign in" busy={post.isPending} onSubmit={(v) => post.mutate(v)}>
        <Field label="Email"><input name="email" type="email" required autoComplete="username" autoFocus /></Field>
        <Field label="Password"><input name="password" type="password" required autoComplete="current-password" /></Field>
        <Bad e={post.error} />
      </Form>
      <button className="link" onClick={onRecover}>Forgot your password?</button></>
  );
}

function Recover({ onBack }: { onBack: () => void }) {
  const post = usePost('/api/auth/recover');
  return (
    <><h1>Reset your password</h1><p className="soft">You need the recovery key from when this install was set up. Two-factor sign-in is turned off, and you can turn it on again after.</p>
      <Form submit="Reset password" busy={post.isPending} onSubmit={(v) => post.mutate(v)}>
        <Field label="Email"><input name="email" type="email" required /></Field>
        <Field label="Recovery key"><input name="recoveryKey" required autoComplete="off" /></Field>
        <Field label="New password" hint="At least 12 characters."><input name="password" type="password" minLength={12} required autoComplete="new-password" /></Field>
        <Bad e={post.error} />
      </Form>
      <button className="link" onClick={onBack}>Back to sign in</button></>
  );
}

const CodeInput = () => <Field label="Six-digit code"><input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required autoFocus /></Field>;
function Code() {
  const post = usePost('/api/auth/totp/verify');
  const out = usePost('/api/auth/logout');
  return <><h1>Enter your code</h1><p className="soft">Open your authenticator app for the current code.</p><Form submit="Continue" busy={post.isPending} onSubmit={(v) => post.mutate(v)}><CodeInput /><Bad e={post.error} /></Form><button className="link" onClick={() => out.mutate({})}>Use another account</button></>;
}

export function Enroll({ onDone }: { onDone?: () => void }) {
  const start = usePost('/api/auth/totp/start', () => {});
  const enable = usePost('/api/auth/totp/enable', () => { void refreshAuth(); onDone?.(); });
  const { mutate } = start;
  useEffect(() => { mutate({}); }, [mutate]);
  if (!start.data) return start.error ? <Bad e={start.error} /> : <p className="soft">Preparing your code…</p>;
  return (
    <Form submit="Turn on" busy={enable.isPending} onSubmit={(v) => enable.mutate(v)}>
      <p>Scan this with an authenticator app such as 1Password, Google Authenticator or Authy.</p>
      <img src={start.data.qr} width="190" height="190" alt="QR code for your authenticator app" style={{ borderRadius: 8 }} />
      <small>Cannot scan? Enter this key: <code>{start.data.secret}</code></small>
      <CodeInput /><Bad e={enable.error} />
    </Form>
  );
}

export function ChangePassword({ onDone }: { onDone?: () => void }) {
  const post = usePost('/api/auth/password', () => { void refreshAuth(); onDone?.(); });
  return (
    <Form submit="Save password" busy={post.isPending} onSubmit={(v) => post.mutate(v)}>
      <Field label="Current password"><input name="current" type="password" required autoComplete="current-password" /></Field>
      <Field label="New password" hint="At least 12 characters. Other devices are signed out."><input name="next" type="password" minLength={12} required autoComplete="new-password" /></Field>
      <Bad e={post.error} />
    </Form>
  );
}
