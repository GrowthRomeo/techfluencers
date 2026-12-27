import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { PLATFORMS, type Platform } from '../../shared/catalog.ts';

const SHORT: Record<Platform, string> = { youtube: 'YT', x: 'X', linkedin: 'in', instagram: 'IG', dev: 'DEV', hackernoon: 'HN', dzone: 'DZ', github: 'GH', website: 'Web' };
export const PlatformTag = ({ p, full }: { p: Platform; full?: boolean }) => <span className={`plat ${full ? 'full' : ''}`} title={PLATFORMS[p]?.label}>{full ? PLATFORMS[p]?.label : SHORT[p] ?? p}</span>;

export function Avatar({ name, src, size = 32 }: { name: string; src?: string | null; size?: number }) {
  const [bad, setBad] = useState(false);
  const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return src && !bad ? <img className="avatar" src={src} width={size} height={size} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} /> : <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>{initials}</span>;
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current!; d.showModal(); d.querySelector<HTMLElement>('form :is(input, select, textarea):not([type=hidden])')?.focus(); return () => d.close(); }, []);
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header><h2 id={id}>{title}</h2><button className="icon" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
      {children}
    </dialog>
  );
}

/** A form that hands over its values as text and keeps the button busy while saving. */
export function Form({ onSubmit, submit, busy, children, onCancel, danger }: { onSubmit: (v: Record<string, string>) => void; submit: string; busy?: boolean; children?: ReactNode; onCancel?: () => void; danger?: boolean }) {
  const go = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); if (!busy) onSubmit(Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)]))); };
  return <form onSubmit={go}>{children}<footer>{onCancel && <button type="button" className="btn quiet" onClick={onCancel}>Cancel</button>}<button className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy}>{busy ? 'Working…' : submit}</button></footer></form>;
}

export function Field({ label, hint, children, error }: { label: string; hint?: ReactNode; children: ReactNode; error?: string }) {
  return <label className="field"><span>{label}</span>{children}{error ? <small className="bad">{error}</small> : hint && <small>{hint}</small>}</label>;
}

/** Asks before something that cannot be undone. */
export function Confirm({ title, text, action, onYes, onClose, busy }: { title: string; text: ReactNode; action: string; onYes: () => void; onClose: () => void; busy?: boolean }) {
  return <Dialog title={title} onClose={onClose}><Form submit={action} danger busy={busy} onCancel={onClose} onSubmit={onYes}><p>{text}</p></Form></Dialog>;
}

export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => <div className="empty"><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
export const Loading = () => <div className="loading" role="status"><span className="sr">Loading</span></div>;
export const Problem = ({ error }: { error: Error }) => <Empty title="This could not be loaded">{error.message}</Empty>;

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: [T, string, number?][]; value: T; onChange: (t: T) => void; label: string }) {
  return <div className="tabs scroll" role="tablist" aria-label={label}>{tabs.map(([id, text, n]) => <button key={id} role="tab" aria-selected={value === id} onClick={() => onChange(id)}>{text}{n !== undefined && <span className="n">{n.toLocaleString('en')}</span>}</button>)}</div>;
}
export function Segmented<T extends string>({ options, value, onChange, label }: { options: [T, string][]; value: T; onChange: (t: T) => void; label: string }) {
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map(([id, text]) => <button type="button" key={id} role="radio" aria-checked={value === id} onClick={() => onChange(id)}>{text}</button>)}</div>;
}
export const Stat = ({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) => <div className="stat"><span>{label}</span><b>{value}</b>{note && <small>{note}</small>}</div>;
export const Status = ({ s }: { s: string }) => <span className={`status ${s}`}>{s.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())}</span>;
export const Options = ({ of }: { of: readonly string[] }) => <>{of.map((o) => <option key={o} value={o}>{o.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())}</option>)}</>;

export function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [ok, setOk] = useState(false);
  return <button type="button" className="btn small" onClick={() => navigator.clipboard.writeText(text).then(() => { setOk(true); setTimeout(() => setOk(false), 2000); }, () => {})}>{ok ? 'Copied' : label}</button>;
}

export function useSelection() {
  const [ids, setIds] = useState<Set<number>>(new Set());
  return { ids: [...ids], has: (i: number) => ids.has(i), size: ids.size, toggle: (i: number) => setIds((s) => { const n = new Set(s); if (!n.delete(i)) n.add(i); return n; }), set: (l: number[]) => setIds(new Set(l)), clear: () => setIds(new Set()) };
}
export function useDebounced<T>(v: T, ms = 250) { const [d, set] = useState(v); useEffect(() => { const t = setTimeout(() => set(v), ms); return () => clearTimeout(t); }, [v, ms]); return d; }
