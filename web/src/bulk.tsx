import { useState } from 'react';
import { api, client, showError, useAct, useApi } from './api.ts';
import { plural } from './format.ts';
import { useScope } from './scope.tsx';
import { toast } from './toast.tsx';
import { Dialog, Field, Form } from './ui.tsx';

/** What can be done with the creators that are ticked. */
export function BulkBar({ ids, clear, campaignId, names }: { ids: number[]; clear: () => void; campaignId?: number | null; names: Map<number, string> }) {
  const [open, setOpen] = useState<'campaign' | 'org' | 'group' | 'keywords' | 'merge'>(), [merging, setMerging] = useState(false);
  const { orgId, orgs } = useScope();
  const { data: campaigns = [] } = useApi('campaigns.list', { org_id: orgId });
  const { data: groups = [] } = useApi('groups.list', { org_id: orgId });
  const done = () => { setOpen(undefined); clear(); };
  const toCampaign = useAct('campaigns.add_creators', { done: (r) => `Added ${plural(r.added, 'creator')} to the campaign.${r.already_there ? ` ${r.already_there} already there.` : ''}`, then: done });
  const toOrg = useAct('creators.set_orgs', { done: 'Added to the organization.', then: done });
  const newGroup = useAct('groups.create', { done: 'Group created.', then: done });
  const toGroup = useAct('groups.set_members', { done: 'Added to the group.', then: done });
  const keywords = useAct('creators.set_keywords', { done: 'Keywords added.', then: done });
  // One at a time, so a problem with one record leaves the others as they were.
  const merge = async (keep: number) => {
    setMerging(true);
    try { for (const remove_id of ids.filter((i) => i !== keep)) await api('creators.merge', { keep_id: keep, remove_id }); toast({ text: `Merged into ${names.get(keep) ?? 'one creator'}.` }); done(); } catch (e) { showError(e); } finally { setMerging(false); void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'auth' }); }
  };
  if (!ids.length) return null;
  const cancel = () => setOpen(undefined);
  return (
    <>
      <div className="bulk" role="region" aria-label="Selected creators"><b>{plural(ids.length, 'creator')}</b><span className="grow" />
        <button className="btn small" onClick={() => (campaignId ? toCampaign.mutate({ campaign_id: campaignId, creator_ids: ids }) : setOpen('campaign'))}>{campaignId ? 'Shortlist for this campaign' : 'Add to campaign'}</button>
        <button className="btn small" onClick={() => setOpen('org')}>Add to organization</button><button className="btn small" onClick={() => setOpen('group')}>Add to group</button><button className="btn small" onClick={() => setOpen('keywords')}>Add keywords</button>{ids.length > 1 && ids.length <= 6 && <button className="btn small" onClick={() => setOpen('merge')}>Same person</button>}<button className="btn small quiet" onClick={clear}>Clear</button></div>
      {open === 'merge' && <Dialog title="Merge into one creator" onClose={cancel}><Form submit={`Merge ${ids.length} records`} danger busy={merging} onCancel={cancel} onSubmit={(v) => void merge(Number(v.id))}><p>Use this when one person was found on several platforms. Profiles, keywords, contacts and campaigns move to the record you keep. This cannot be undone.</p><Field label="Keep the record for"><select name="id">{ids.map((i) => <option key={i} value={i}>{names.get(i) ?? `Creator ${i}`}</option>)}</select></Field></Form></Dialog>}
      {open === 'campaign' && <Dialog title="Add to campaign" onClose={cancel}><Form submit="Add creators" busy={toCampaign.isPending} onCancel={cancel} onSubmit={(v) => toCampaign.mutate({ campaign_id: Number(v.id), creator_ids: ids })}>{campaigns.length ? <Field label="Campaign" hint="They also join the campaign’s organization."><select name="id">{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.org_name})</option>)}</select></Field> : <p>Create a campaign first.</p>}</Form></Dialog>}
      {open === 'org' && <Dialog title="Add to organization" onClose={cancel}><Form submit="Add creators" busy={toOrg.isPending} onCancel={cancel} onSubmit={(v) => toOrg.mutate({ org_id: Number(v.id), creator_ids: ids, member: true })}><Field label="Organization" hint="Their keywords are added to it too."><select name="id" defaultValue={orgId}>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field></Form></Dialog>}
      {open === 'group' && <Dialog title="Add to group" onClose={cancel}><Form submit="Add creators" busy={toGroup.isPending || newGroup.isPending} onCancel={cancel} onSubmit={(v) => (v.name.trim() ? newGroup.mutate({ name: v.name, org_id: orgId, creator_ids: ids }) : v.id && toGroup.mutate({ group_id: Number(v.id), creator_ids: ids, member: true }))}>{groups.length > 0 && <Field label="Group"><select name="id">{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>}<Field label={groups.length ? 'Or make a new group' : 'New group name'} hint="A group can be emailed together."><input name="name" maxLength={80} required={!groups.length} /></Field></Form></Dialog>}
      {open === 'keywords' && <Dialog title="Add keywords" onClose={cancel}><Form submit="Add keywords" busy={keywords.isPending} onCancel={cancel} onSubmit={(v) => keywords.mutate({ creator_ids: ids, add: v.terms.split(',').map((s) => s.trim()).filter(Boolean) })}><Field label="Keywords" hint="Separate with commas."><input name="terms" required /></Field></Form></Dialog>}
    </>
  );
}
