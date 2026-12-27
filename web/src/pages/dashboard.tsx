import { Link } from 'react-router';
import { useAct, useApi } from '../api.ts';
import { Composer } from '../composer.tsx';
import { ago, due, money, percent, plural } from '../format.ts';
import { useScope } from '../scope.tsx';
import { Empty, Loading, PlatformTag, Problem, Stat, Status } from '../ui.tsx';
import type { Platform } from '../../../shared/catalog.ts';

export function Dashboard() {
  const { orgId, org } = useScope();
  const { data, error } = useApi('dashboard.summary', { org_id: orgId });
  const sample = useAct('sample.load', { done: 'Sample data loaded. You can remove it in Settings.' });
  return (
    <>
      <div className="head"><h1>{org?.name ?? 'All organizations'}</h1></div>
      <Composer />
      {error ? <Problem error={error} /> : !data ? <Loading /> : (
        <>
          <div className="stats"><Stat label="Creators" value={data.counts.creators.toLocaleString('en')} /><Stat label="Keywords" value={data.counts.keywords.toLocaleString('en')} /><Stat label="Campaigns" value={data.counts.campaigns} />{!orgId && <Stat label="Organizations" value={data.counts.organizations} />}</div>
          {!data.campaigns.length && !data.counts.creators ? (
            <div className="panel"><Empty title="Nothing here yet" action={<div className="row"><Link className="btn primary" to="/organizations">Add an organization</Link><button className="btn" disabled={sample.isPending} onClick={() => sample.mutate({})}>Look around with sample data</button></div>}>Add the company you run campaigns for, then find creators and put them in a campaign.</Empty></div>
          ) : (
            <div className="cols">
              <section className="panel"><div className="row between"><h2>Campaigns</h2><Link to="/campaigns">See all</Link></div>
                {data.campaigns.length ? <div className="table"><table><thead><tr><th>Campaign</th>{!orgId && <th>Organization</th>}<th className="hide-s">Status</th><th className="num">Spend</th><th className="num">ROI</th></tr></thead>
                  <tbody>{data.campaigns.map((c) => <tr key={c.id}><td><Link to={`/campaigns/${c.id}`}>{c.name}</Link></td>{!orgId && <td className="soft">{c.org_name}</td>}<td className="hide-s"><Status s={c.status} /></td><td className="num">{money(Math.max(c.committed_cents, c.paid_cents), c.currency)}</td><td className={`num ${c.roi === null ? '' : c.roi >= 0 ? 'good' : 'bad'}`}>{percent(c.roi)}</td></tr>)}</tbody></table></div> : <p className="soft">No campaigns are planned or active.</p>}
              </section>
              <div className="stack" style={{ gap: 22 }}>
                <section className="panel"><h2>Due next</h2>
                  {data.due.length ? <div className="list">{data.due.map((d) => <Link key={d.id} to={`/campaigns/${d.campaign_id}?tab=deliverables`}><span><b style={{ fontWeight: 550 }}>{d.title}</b><br /><small><PlatformTag p={d.platform as Platform} /> {[d.creator, orgId ? d.campaign : d.org_name].filter(Boolean).join(', ')}</small></span><small className={due(d.due_on).includes('late') ? 'bad' : ''} style={{ flex: 'none' }}>{due(d.due_on)}</small></Link>)}</div> : <p className="soft">Nothing is due.</p>}
                </section>
                <section className="panel"><h2>Recent activity</h2>
                  {data.activity.length ? <div className="list">{data.activity.map((a) => <div key={a.id}><span>{a.text}{a.creator && <>: <Link to={`/creators/${a.creator_id}`}>{a.creator}</Link></>}</span><small style={{ flex: 'none' }}>{ago(a.created_at)}</small></div>)}</div> : <p className="soft">{plural(0, 'change')} so far.</p>}
                </section>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}
