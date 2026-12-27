import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, Gauge, Lock, Megaphone, Menu, Mail, Search, Settings as Cog, Tags, Users, X } from 'lucide-react';
import { NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { client, http, showError } from './api.ts';
import { Gate, Quit, type AuthState } from './pages/gate.tsx';
import { Campaigns } from './pages/campaigns.tsx';
import { CampaignPage } from './pages/campaign.tsx';
import { CreatorPage } from './pages/creator.tsx';
import { Creators } from './pages/creators.tsx';
import { Dashboard } from './pages/dashboard.tsx';
import { Keywords } from './pages/keywords.tsx';
import { OrgPage, Orgs } from './pages/orgs.tsx';
import { Outreach } from './pages/outreach.tsx';
import { Searches, SearchPage } from './pages/search.tsx';
import { SettingsPage } from './pages/settings.tsx';
import { ScopeProvider, useScope } from './scope.tsx';
import { Empty, Loading, Problem } from './ui.tsx';

export const useAuth = () => useQuery<AuthState>({ queryKey: ['auth'], queryFn: () => http('/api/auth/state'), staleTime: 60_000, refetchInterval: (q) => (q.state.status === 'error' ? 2000 : false) });

export function App() {
  const { data, error } = useAuth();
  // Setup stays on screen until the recovery key has been saved, even though the person is already signed in.
  const [holding, setHolding] = useState(false);
  if (error) return <div className="gate"><div className="panel"><Problem error={error} /></div></div>;
  if (!data) return <Loading />;
  if (!data.signedIn || data.pending || holding) return <Gate state={data} hold={setHolding} />;
  return <ScopeProvider><Shell state={data} /></ScopeProvider>;
}

const NAV = [['/', 'Dashboard', Gauge], ['/search', 'Find creators', Search], ['/creators', 'Creators', Users], ['/keywords', 'Keywords', Tags], ['/campaigns', 'Campaigns', Megaphone], ['/outreach', 'Outreach', Mail], ['/organizations', 'Organizations', Building2], ['/settings', 'Settings', Cog]] as const;

function Shell({ state }: { state: AuthState }) {
  const [open, setOpen] = useState(false);
  const { orgId, orgs, setOrg } = useScope();
  const at = useLocation(), go = useNavigate();
  useEffect(() => { setOpen(false); }, [at.pathname]);
  const signOut = async () => { try { await http('/api/auth/logout', {}); client.clear(); go('/'); } catch (e) { showError(e); } };
  const mark = <span className="brand"><img src="/icon.svg" width="24" height="24" alt="" />Techfluencers</span>;
  return (
    <div className="shell">
      <div className="top">{mark}<button className="icon" onClick={() => setOpen(true)} aria-label="Open menu"><Menu size={20} /></button></div>
      <aside className={`side ${open ? 'open' : ''}`}>
        <div className="row between">{mark}{open && <button className="icon" onClick={() => setOpen(false)} aria-label="Close menu"><X size={20} /></button>}</div>
        <select aria-label="Organization shown" value={orgId ?? ''} onChange={(e) => setOrg(Number(e.target.value) || undefined)}>
          <option value="">All organizations</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <nav aria-label="Main">{NAV.map(([to, label, Icon]) => <NavLink key={to} to={to} end={to === '/'}><Icon size={17} />{label}</NavLink>)}</nav>
        <div className="me"><small>{state.user!.name}</small><button className="btn small" onClick={signOut}><Lock size={14} />{state.mode === 'local' ? 'Lock and sign out' : 'Sign out'}</button>{state.desktop && <Quit />}</div>
      </aside>
      <main key={orgId ?? 0}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/search" element={<Searches />} /><Route path="/search/:id" element={<SearchPage />} />
          <Route path="/creators" element={<Creators />} /><Route path="/creators/:id" element={<CreatorPage />} />
          <Route path="/keywords" element={<Keywords />} />
          <Route path="/campaigns" element={<Campaigns />} /><Route path="/campaigns/:id" element={<CampaignPage />} />
          <Route path="/outreach" element={<Outreach />} />
          <Route path="/organizations" element={<Orgs />} /><Route path="/organizations/:id" element={<OrgPage />} />
          <Route path="/settings/:tab?" element={<SettingsPage state={state} />} />
          <Route path="*" element={<Empty title="There is no page here">Choose a page from the menu.</Empty>} />
        </Routes>
      </main>
    </div>
  );
}
