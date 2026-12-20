import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, ArrowDownToLine, CalendarDays, ChartBar, ClipboardList, HandCoins, LogOut, Milk, PanelLeftClose, PanelLeftOpen, Printer, RefreshCw, Settings2, Users, WalletCards, Wrench } from 'lucide-react';
import { loadDashboardMetrics } from '@dairyflow/database';
import { dairyLocalDate, formatInr } from '@dairyflow/utils';
import type { DairySession } from '@dairyflow/shared';
import { supabase } from './supabase.js';
import { useNetworkStatus } from './useNetworkStatus.js';
import { CollectionEntry } from './CollectionEntry.js';
import dairyLogo from './assets/dairyflow-logo.png';
import { LanguageToggle } from './localization.js';
import { CollectionRecords } from './CollectionRecords.js';
import { CustomersPage } from './CustomersPage.js';
import { RateChartsPage } from './RateChartsPage.js';
import { SettlementsPage } from './SettlementsPage.js';
import { LoansPage } from './LoansPage.js';
import { ReportsPage } from './ReportsPage.js';
import { SettingsPage } from './SettingsPage.js';
import { UsersProfilePage } from './UsersProfilePage.js';
import { PrintersPage } from './PrintersPage.js';

type DashboardPage = 'Dashboard' | 'Daily collection' | 'Collection records' | 'Customers' | 'Rate charts' | 'Payments / 10-Day Bills' | 'Loans' | 'Reports' | 'Settings' | 'Users / Profile' | 'Printers';

export function Dashboard({ session, onSessionUpdated, onSignOut, backgroundSyncError }: { session: DairySession; onSessionUpdated: (session: DairySession) => void; onSignOut: () => Promise<void>; backgroundSyncError: string | null }) {
  const queryClient = useQueryClient();
  const [activePage, setActivePage] = useState<DashboardPage>('Dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('dairyflow.sidebar-collapsed') === 'true');
  const timezone = session.dairyTimezone ?? 'Asia/Kolkata';
  const date = dairyLocalDate(new Date(), timezone);
  const online = useNetworkStatus();
  useEffect(() => {
    let active = true;
    void window.dairyFlow.local.getNavigationPage().then((page) => {
      if (active && page && ['Dashboard', 'Daily collection', 'Collection records', 'Customers', 'Rate charts', 'Payments / 10-Day Bills', 'Loans', 'Reports', 'Settings', 'Users / Profile', 'Printers'].includes(page)) {
        setActivePage(page as DashboardPage);
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [session.dairyId, session.userId]);
  const navigate = (page: DashboardPage) => {
    setActivePage(page);
    void window.dairyFlow.local.saveNavigationPage(page).catch(() => undefined);
  };
  const toggleSidebar = () => setSidebarCollapsed((current) => {
    const next = !current;
    localStorage.setItem('dairyflow.sidebar-collapsed', String(next));
    return next;
  });
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['dashboard', session.dairyId, date],
    queryFn: async () => {
      if (supabase && navigator.onLine) {
        try {
          return await loadDashboardMetrics(supabase, session.dairyId, date);
        } catch {
          // Local totals remain useful when the network is interrupted but Windows reports online.
        }
      }
      return window.dairyFlow.local.getDashboardMetrics(date);
    },
  });

  useEffect(() => {
    const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['dashboard', session.dairyId] }); };
    window.addEventListener('dairyflow:data-changed', refresh);
    return () => window.removeEventListener('dairyflow:data-changed', refresh);
  }, [queryClient, session.dairyId]);

  return (
    <div className={`app-shell${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
      <aside className="sidebar">
        <div className="brand-lockup"><span className="brand-mark"><img src={dairyLogo} alt="" /></span><span>DairyFlow</span></div>
        <button className="sidebar-toggle" type="button" onClick={toggleSidebar} aria-label={sidebarCollapsed ? 'Expand navigation' : 'Collapse navigation'} title={sidebarCollapsed ? 'Expand menu' : 'Collapse menu'}>{sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}<span>{sidebarCollapsed ? 'Expand menu' : 'Collapse menu'}</span></button>
        <div className="sidebar-section-label">WORKSPACE</div>
        <button className={activePage === 'Dashboard' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('Dashboard')}><Activity size={17} /><span>Dashboard</span>{activePage === 'Dashboard' && <span className="nav-active-dot" />}</button>
        <div className="sidebar-section-label section-spaced">COLLECTIONS</div>
        <button className={activePage === 'Daily collection' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('Daily collection')}><Milk size={17} /><span>Daily collection</span>{activePage === 'Daily collection' && <span className="nav-active-dot" />}</button>
        <button className={activePage === 'Collection records' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('Collection records')}><ClipboardList size={17} /><span>Records</span>{activePage === 'Collection records' && <span className="nav-active-dot" />}</button>
        <button className={activePage === 'Customers' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('Customers')}><Users size={17} /><span>Customers</span>{activePage === 'Customers' && <span className="nav-active-dot" />}</button>
        {(session.role === 'OWNER' || session.role === 'MANAGER') && <button className={activePage === 'Rate charts' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('Rate charts')}><Settings2 size={17} /><span>Rate charts</span>{activePage === 'Rate charts' && <span className="nav-active-dot" />}</button>}
        <div className="sidebar-section-label section-spaced">SETTLEMENTS</div>
        <button className={activePage === 'Payments / 10-Day Bills' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('Payments / 10-Day Bills')}><WalletCards size={17} /><span>Payments / 10-Day Bills</span>{activePage === 'Payments / 10-Day Bills' && <span className="nav-active-dot" />}</button>
        {(session.role === 'OWNER' || session.role === 'MANAGER') && <button className={activePage === 'Loans' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('Loans')}><HandCoins size={17} /><span>Reduction</span>{activePage === 'Loans' && <span className="nav-active-dot" />}</button>}
        {(session.role === 'OWNER' || session.role === 'MANAGER') && <button className={activePage === 'Reports' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('Reports')}><ChartBar size={17} /><span>Reports</span>{activePage === 'Reports' && <span className="nav-active-dot" />}</button>}
        <div className="sidebar-section-label section-spaced">ADMINISTRATION</div>
        <button className={activePage === 'Printers' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('Printers')}><Printer size={17} /><span>Printers</span>{activePage === 'Printers' && <span className="nav-active-dot" />}</button>
        <button className={activePage === 'Users / Profile' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('Users / Profile')}><Users size={17} /><span>Users / Profile</span>{activePage === 'Users / Profile' && <span className="nav-active-dot" />}</button>
        {session.role === 'OWNER' && <button className={activePage === 'Settings' ? 'nav-item active' : 'nav-item'} onClick={() => navigate('Settings')}><Wrench size={17} /><span>Settings</span>{activePage === 'Settings' && <span className="nav-active-dot" />}</button>}
        <div className="sidebar-bottom"><div className="connection-pill"><span className={online ? 'online-dot' : 'offline-dot'} /> {online ? 'Network online' : 'Offline'}</div><div className="sidebar-version">Desktop · v0.1.5</div></div>
      </aside>
      <main className="workspace">
        <header className="topbar">
          <div className="breadcrumb">Workspace <span>/</span> <strong>{activePage === 'Loans' ? 'Reduction' : activePage}</strong></div>
          <div className="topbar-right"><LanguageToggle /><div className="tenant-chip"><span className="tenant-avatar">{session.dairyName.slice(0, 1).toUpperCase()}</span><span>{session.dairyName}</span></div><button className="icon-button" onClick={() => void onSignOut()} title="Sign out" aria-label="Sign out"><LogOut size={17} /></button></div>
        </header>
        <div className="dashboard-content">
          {backgroundSyncError && <div className="inline-error reference-error" role="status">Data update: {backgroundSyncError}</div>}
          {activePage === 'Dashboard' ? <>
            <div className="page-heading-row"><div><div className="eyebrow">OVERVIEW</div><h1>Good day.</h1><p>Here’s what’s happening at {session.dairyName}.</p></div><div className="date-chip"><CalendarDays size={15} /> {new Intl.DateTimeFormat('en-IN', { timeZone: timezone, day: '2-digit', month: 'short', year: 'numeric' }).format(new Date())}</div></div>
            <section className="metric-grid" aria-label="Today's dairy metrics">
              <MetricCard label="Today's collection" value={isLoading ? '—' : `${data?.totalLiters ?? '0'} L`} caption={`${data?.collectionCount ?? 0} recorded entries`} icon={<Milk size={17} />} tone="blue" />
              <MetricCard label="Net payable" value={isLoading ? '—' : formatInr(data?.totalPayable ?? '0.00')} caption="Across today’s collections" icon={<ArrowDownToLine size={17} />} tone="green" />
              <MetricCard label="Active customers" value={isLoading ? '—' : String(data?.activeCustomers ?? 0)} caption={`${data?.totalCustomers ?? 0} total customers`} icon={<Users size={17} />} tone="violet" />
            </section>
            <section className="panel collection-panel">
              <div className="panel-heading"><div><h2>Collection split</h2><p>Recorded today by shift and milk type</p></div><button className="refresh-button" onClick={() => void refetch()} disabled={isFetching}><RefreshCw size={15} className={isFetching ? 'spin' : ''} /> Refresh</button></div>
              {isError ? <div className="inline-error" role="alert">Unable to load local and server dashboard totals.</div> : isLoading ? <div className="loading-lines"><i /><i /><i /></div> : data?.collectionCount ? (
                <div className="split-grid"><SplitItem label="Morning" value={`${data.morningLiters} L`} color="blue" /><SplitItem label="Evening" value={`${data.eveningLiters} L`} color="orange" /><SplitItem label="Cow milk" value={`${data.cowLiters} L`} color="green" /><SplitItem label="Buffalo milk" value={`${data.buffaloLiters} L`} color="violet" /></div>
              ) : <div className="empty-state"><span className="empty-icon"><Milk size={21} /></span><strong>No collections recorded yet</strong><p>Today’s collection totals will appear here after the first entry is saved.</p></div>}
            </section>
            <div className="dashboard-note"><span className="note-dot" /> Values come from this device’s encrypted cache, with server totals used when online.</div>
          </> : activePage === 'Daily collection' ? <CollectionEntry session={session} />
            : activePage === 'Collection records' ? <CollectionRecords session={session} />
              : activePage === 'Customers' ? <CustomersPage session={session} />
                : activePage === 'Rate charts' ? <RateChartsPage session={session} />
                  : activePage === 'Payments / 10-Day Bills' ? <SettlementsPage session={session} />
                    : activePage === 'Loans' ? <LoansPage session={session} />
                        : activePage === 'Reports' ? <ReportsPage session={session} />
                          : activePage === 'Settings' ? <SettingsPage session={session} onSessionUpdated={onSessionUpdated} onSignOut={onSignOut} />
                              : activePage === 'Users / Profile' ? <UsersProfilePage session={session} onSessionUpdated={onSessionUpdated} />
                                : <PrintersPage />}
        </div>
      </main>
    </div>
  );
}

function MetricCard({ label, value, caption, icon, tone }: { label: string; value: string; caption: string; icon: React.ReactNode; tone: string }) {
  return <article className="metric-card"><div className="metric-top"><span>{label}</span><span className={`metric-icon ${tone}`}>{icon}</span></div><strong className="metric-value">{value}</strong><span className="metric-caption">{caption}</span></article>;
}

function SplitItem({ label, value, color }: { label: string; value: string; color: string }) {
  return <div className="split-item"><span className={`split-indicator ${color}`} /><div><span>{label}</span><strong>{value}</strong></div></div>;
}
