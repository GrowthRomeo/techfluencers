import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';
import { X } from 'lucide-react';

export interface Toast { id: number; text: string; kind?: 'error' | 'info'; action?: { label: string; to: string } }
const SECONDS = 15, RADIUS = 13, LENGTH = 2 * Math.PI * RADIUS;

let list: Toast[] = [], next = 1;
const subs = new Set<() => void>();
const set = (l: Toast[]) => { list = l; subs.forEach((f) => f()); };
/** Shows a notification that closes itself after 15 seconds. The same message is not stacked twice. */
export function toast(t: Omit<Toast, 'id'>) { set([...list.filter((x) => x.text !== t.text), { ...t, id: next++ }].slice(-4)); }
const close = (id: number) => set(list.filter((t) => t.id !== id));

export function Toasts() {
  const items = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => list);
  return <div className="toasts" role="region" aria-label="Notifications">{items.map((t) => <Item key={t.id} t={t} />)}</div>;
}

function Item({ t }: { t: Toast }) {
  const go = useNavigate();
  const [left, setLeft] = useState(SECONDS * 1000);
  const paused = useRef(false);
  useEffect(() => {
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      if (!paused.current) setLeft((l) => l - (now - last));
      last = now;
    }, 100);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => { if (left <= 0) close(t.id); }, [left, t.id]);
  const hold = (v: boolean) => () => { paused.current = v; };
  const secs = Math.max(1, Math.ceil(left / 1000));
  return (
    <div className={`toast ${t.kind ?? 'info'}`} role={t.kind === 'error' ? 'alert' : 'status'} onMouseEnter={hold(true)} onMouseLeave={hold(false)} onFocus={hold(true)} onBlur={hold(false)}>
      <div className="grow">
        <p>{t.text}</p>
        <div className="toast-foot">
          {t.action && <button className="btn small" onClick={() => { go(t.action!.to); close(t.id); }}>{t.action.label}</button>}
          <span aria-hidden>Closes in {secs}s</span>
        </div>
      </div>
      <button className="ring" onClick={() => close(t.id)} aria-label="Close notification">
        <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden><circle cx="16" cy="16" r={RADIUS} className="track" /><circle cx="16" cy="16" r={RADIUS} className="left" strokeDasharray={LENGTH} strokeDashoffset={LENGTH * (1 - Math.max(0, left) / (SECONDS * 1000))} transform="rotate(-90 16 16)" /></svg>
        <X size={14} />
      </button>
    </div>
  );
}
