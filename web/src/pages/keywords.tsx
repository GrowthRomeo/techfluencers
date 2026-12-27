import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { Link } from 'react-router';
import { useAct, useApi } from '../api.ts';
import { useScope } from '../scope.tsx';
import { Confirm, Dialog, Empty, Field, Form, Loading, Problem } from '../ui.tsx';

export function Keywords() {
  const { orgId, org } = useScope();
  const { data, error } = useApi('keywords.list', { org_id: orgId });
  const [adding, setAdding] = useState<string>(), [edit, setEdit] = useState<{ id: number; term: string; parent_id: number | null; niches?: unknown[] }>(), [gone, setGone] = useState<typeof edit>();
  const add = useAct('keywords.create', { done: 'Keyword added.', then: () => setAdding(undefined) }), save = useAct('keywords.update', { done: 'Saved.', then: () => setEdit(undefined) }), remove = useAct('keywords.remove', { then: () => { setGone(undefined); setEdit(undefined); } });
  if (error) return <Problem error={error} />;
  if (!data) return <Loading />;
  const cats = data.filter((c) => c.niches.length || !c.parent_id);
  return (
    <>
      <div className="head"><div><h1>Keywords</h1><p className="soft">{org ? `Used by ${org.name}` : 'Master list across every organization'}. Categories hold niche keywords.</p></div><button className="btn primary" onClick={() => setAdding('')}>Add keyword</button></div>
      {data.length ? <div className="tree">{data.map((c) => (
        <section className="panel" key={c.id}>
          <div className="row between"><h2><Link to={`/creators?keyword=${c.id}`}>{c.term}</Link></h2><span className="row" style={{ gap: 2 }}>{c.creators > 0 && <small>{c.creators}</small>}<button className="icon" aria-label={`Edit ${c.term}`} onClick={() => setEdit(c)}><Pencil size={14} /></button></span></div>
          {c.niches.length > 0 && <div className="list">{c.niches.map((k) => <div key={k.id} style={{ padding: '4px 0' }}><Link to={`/creators?keyword=${k.id}`}>{k.term}</Link><span className="row" style={{ gap: 2 }}><small>{k.creators}</small><button className="icon" aria-label={`Edit ${k.term}`} onClick={() => setEdit(k)}><Pencil size={14} /></button></span></div>)}</div>}
          {!c.parent_id && <button className="btn quiet small" style={{ justifySelf: 'start', paddingInline: 0 }} onClick={() => setAdding(c.term)}>Add niche keyword</button>}
        </section>))}</div> : <div className="panel"><Empty title="No keywords yet">They appear here when you search for creators. You can also add your own.</Empty></div>}
      {adding !== undefined && <Dialog title="Add keyword" onClose={() => setAdding(undefined)}><Form submit="Add keyword" busy={add.isPending} onCancel={() => setAdding(undefined)} onSubmit={(v) => add.mutate({ term: v.term, category: v.category.trim() || undefined, org_id: orgId })}><Field label="Keyword"><input name="term" required maxLength={60} autoFocus /></Field><Field label="Category" hint="Leave empty to make this a category."><input name="category" list="cats" defaultValue={adding} maxLength={60} /><datalist id="cats">{cats.map((c) => <option key={c.id} value={c.term} />)}</datalist></Field></Form></Dialog>}
      {edit && !gone && <Dialog title={`Edit “${edit.term}”`} onClose={() => setEdit(undefined)}><Form submit="Save" busy={save.isPending} onCancel={() => setEdit(undefined)} onSubmit={(v) => save.mutate({ id: edit.id, term: v.term, ...(edit.niches?.length ? {} : { parent_id: Number(v.parent) || null }) })}><Field label="Keyword"><input name="term" defaultValue={edit.term} required maxLength={60} /></Field>{edit.niches?.length ? <small>This category has niche keywords, so it cannot move under another one.</small> : <Field label="Category"><select name="parent" defaultValue={edit.parent_id ?? ''}><option value="">None (this is a category)</option>{cats.filter((c) => c.id !== edit.id).map((c) => <option key={c.id} value={c.id}>{c.term}</option>)}</select></Field>}<button type="button" className="link" onClick={() => setGone(edit)}>{org ? `Remove from ${org.name}` : 'Delete keyword'}</button></Form></Dialog>}
      {gone && <Confirm title={org ? `Remove “${gone.term}” from ${org.name}?` : `Delete “${gone.term}”?`} action={org ? 'Remove' : 'Delete keyword'} busy={remove.isPending} onClose={() => setGone(undefined)} onYes={() => remove.mutate({ id: gone.id, org_id: orgId })} text={org ? 'It stays in the master list and on creators.' : 'It is removed from every organization and creator. This cannot be undone.'} />}
    </>
  );
}
