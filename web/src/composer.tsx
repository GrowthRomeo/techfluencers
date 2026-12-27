import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useNavigate } from 'react-router';
import { DESCRIBE_MAX, KEYWORD_MAX, PLATFORMS, SEARCH_PLATFORMS } from '../../shared/catalog.ts';
import { api, showError, useAct, useApi, type Out } from './api.ts';
import { useScope } from './scope.tsx';
import { Segmented } from './ui.tsx';

type Mode = 'keyword' | 'describe';
type SearchPlatform = (typeof SEARCH_PLATFORMS)[number];
type Plan = Out<'searches.plan'>;

/** Start a creator search: type, review the keywords, then run. */
export function Composer({ campaignId }: { campaignId?: number }) {
  const { orgId } = useScope(), go = useNavigate();
  const [mode, setMode] = useState<Mode>('keyword');
  const [text, setText] = useState('');
  const [related, setRelated] = useState(true);
  const [platforms, setPlatforms] = useState<SearchPlatform[]>([...SEARCH_PLATFORMS]);
  const [campaign, setCampaign] = useState<number | undefined>(campaignId);
  const [plan, setPlan] = useState<Plan>();
  const [busy, setBusy] = useState(false);
  const { data: campaigns = [] } = useApi('campaigns.list', { org_id: orgId });
  const run = useAct('searches.run', { then: (r) => go(`/search/${r.id}`) });

  const max = mode === 'keyword' ? KEYWORD_MAX : DESCRIBE_MAX, over = text.length > max;
  const start = async () => {
    setBusy(true);
    try { setPlan(await api('searches.plan', { mode, text, related: mode === 'describe' || related })); } catch (e) { showError(e); } finally { setBusy(false); }
  };
  const edit = (i: number, patch: Partial<Plan['keywords'][number]>) => setPlan((p) => p && { ...p, keywords: p.keywords.map((k, n) => (n === i ? { ...k, ...patch } : k)) });
  const ready = plan?.keywords.filter((k) => k.term.trim()) ?? [];

  return (
    <section className="composer" aria-label="Find creators">
      <div className="row between"><Segmented label="Search type" value={mode} onChange={(m) => { setMode(m); setPlan(undefined); }} options={[['keyword', 'Keyword'], ['describe', 'Describe']]} /><span className={`count ${over ? 'over' : ''}`}>{text.length} / {max}</span></div>
      <form className="ask" onSubmit={(e) => { e.preventDefault(); if (text.trim().length > 1 && !over && !busy) void start(); }}>
        {mode === 'keyword'
          ? <input aria-label="Keyword" placeholder="langgraph tutorial" value={text} onChange={(e) => { setText(e.target.value); setPlan(undefined); }} />
          : <textarea aria-label="Describe who you are looking for" placeholder="Developers who teach building AI agents with TypeScript and show real code, not news recaps" value={text} onChange={(e) => { setText(e.target.value); setPlan(undefined); }} />}
        <button className="btn primary" disabled={busy || over || text.trim().length < 2}>{busy ? 'Finding keywords…' : 'Get keywords'}</button>
      </form>
      <div className="row" role="group" aria-label="Platforms">{SEARCH_PLATFORMS.map((p) => <button type="button" key={p} className="chip" aria-pressed={platforms.includes(p)} onClick={() => setPlatforms((l) => (l.includes(p) ? l.filter((x) => x !== p) : [...l, p]))}>{PLATFORMS[p].label}</button>)}</div>
      <div className="row between">
        {mode === 'keyword' ? <label className="check"><input type="checkbox" checked={related} onChange={(e) => { setRelated(e.target.checked); setPlan(undefined); }} />Include related keywords</label> : <small>AI turns this into 5 to 7 keywords for you to check.</small>}
        {!campaignId && campaigns.length > 0 && <label className="row"><small>Apply minimums from</small><select className="cell" value={campaign ?? ''} onChange={(e) => setCampaign(Number(e.target.value) || undefined)}><option value="">No campaign</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}{orgId ? '' : ` (${c.org_name})`}</option>)}</select></label>}
      </div>
      {plan && (
        <div className="stack" style={{ borderTop: '1px solid var(--line)', paddingTop: 16 }}>
          <div><h2>Check the keywords</h2>{plan.intent && <p className="soft">{plan.intent}</p>}</div>
          {plan.keywords.map((k, i) => (
            <div className="kw" key={i}>
              <input className="cell" aria-label="Keyword" maxLength={KEYWORD_MAX} value={k.term} onChange={(e) => edit(i, { term: e.target.value })} />
              <input className="cell" aria-label="Category" placeholder="Category" maxLength={KEYWORD_MAX} value={k.category} onChange={(e) => edit(i, { category: e.target.value })} />
              <input type="range" aria-label={`Priority of ${k.term}`} min={0} max={100} step={5} value={k.priority} onChange={(e) => edit(i, { priority: Number(e.target.value) })} />
              <span className="num">{k.priority}</span>
              <button className="icon" aria-label={`Remove ${k.term}`} onClick={() => setPlan({ ...plan, keywords: plan.keywords.filter((_, n) => n !== i) })}><X size={16} /></button>
            </div>
          ))}
          <div className="row between">
            <button className="btn small" disabled={plan.keywords.length >= 10} onClick={() => setPlan({ ...plan, keywords: [...plan.keywords, { term: '', category: '', priority: 50, source: 'user' }] })}><Plus size={14} />Add keyword</button>
            <div className="row"><small>{ready.length * platforms.length} searches on your connected services</small>
              <button className="btn primary" disabled={!ready.length || !platforms.length || run.isPending} onClick={() => run.mutate({ org_id: orgId, campaign_id: campaign, mode, input: text.trim(), intent: plan.intent, keywords: ready, platforms })}>{run.isPending ? 'Starting…' : 'Find creators'}</button></div>
          </div>
        </div>
      )}
    </section>
  );
}
