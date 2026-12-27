export const compact = (n: number | null | undefined) => (n === null || n === undefined ? '–' : new Intl.NumberFormat('en', { notation: n >= 10_000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(n));
export const money = (cents: number | null | undefined, currency = 'USD') => {
  if (cents === null || cents === undefined) return '–';
  try { return new Intl.NumberFormat('en', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100); } catch { return `${cents / 100} ${currency}`; }
};
export const percent = (r: number | null | undefined) => (r === null || r === undefined ? '–' : `${r > 0 ? '+' : ''}${Math.round(r * 100).toLocaleString('en')}%`);
/** Dates without a time are calendar days, so read them in local time. */
export const toDate = (s: string) => (s.length === 10 ? new Date(`${s}T00:00:00`) : new Date(s));
export const day = (s: string | null | undefined, year = false) => (s ? toDate(s).toLocaleDateString('en', { month: 'short', day: 'numeric', year: year || toDate(s).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined }) : '–');
export const daysFrom = (s: string) => { const t = new Date(); t.setHours(0, 0, 0, 0); const d = toDate(s); d.setHours(0, 0, 0, 0); return Math.round((+d - +t) / 86_400_000); };
export const ago = (s: string | null | undefined) => {
  if (!s) return '–';
  const m = (Date.now() - +new Date(s)) / 60_000;
  if (m < 1) return 'just now';
  const f = new Intl.RelativeTimeFormat('en', { numeric: 'auto', style: 'short' });
  return m < 60 ? f.format(-Math.round(m), 'minute') : m < 1440 ? f.format(-Math.round(m / 60), 'hour') : m < 43_200 ? f.format(-Math.round(m / 1440), 'day') : f.format(-Math.round(m / 43_800), 'month');
};
export const due = (s: string) => { const d = daysFrom(s); return d < -1 ? `${-d} days late` : d === -1 ? '1 day late' : d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`; };
export const words = (s: string) => { const t = s.replaceAll('_', ' '); return t[0].toUpperCase() + t.slice(1); };
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
/** Reads "1,500.50" as cents. Returns undefined when it is not an amount. */
export const cents = (s: string) => { const t = s.replace(/[,\s$€£]/g, ''); return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : undefined; };
