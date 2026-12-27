import { createContext, useContext, useState, type ReactNode } from 'react';
import { useApi, type Out } from './api.ts';

/** Which level the app is showing: one organization, or everything. */
interface Scope { orgId: number | undefined; org: Out<'orgs.list'>[number] | undefined; orgs: Out<'orgs.list'>; setOrg: (id: number | undefined) => void }
const Ctx = createContext<Scope>(null!);
export const useScope = () => useContext(Ctx);

export function ScopeProvider({ children }: { children: ReactNode }) {
  const { data: orgs = [] } = useApi('orgs.list', {});
  const [id, setId] = useState<number | undefined>(() => Number(localStorage.getItem('tf-org')) || undefined);
  const org = orgs.find((o) => o.id === id);
  const setOrg = (v: number | undefined) => { setId(v); if (v) localStorage.setItem('tf-org', String(v)); else localStorage.removeItem('tf-org'); };
  return <Ctx.Provider value={{ orgId: org?.id, org, orgs, setOrg }}>{children}</Ctx.Provider>;
}
