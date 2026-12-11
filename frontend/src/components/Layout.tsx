import { initials } from '../lib/initials';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { pageFor } from '../features/alerts/inbox';
import { openRecord } from '../lib/find';
import { useAuth } from '../context/AuthContext';
import type { UserRole } from '../lib/types';
import { RoleBadge } from './RoleBadge';
import { AIChatPanel } from './AIChatPanel';
import { OnboardingWizard } from './OnboardingWizard';
import TransferOffer from '../features/transfer/TransferOffer';
import { PWAInstallPrompt } from './PWAInstallPrompt';
import { ErrorBoundary } from './ErrorBoundary';
import EmojiIcon from './EmojiIcon';
import LockedHub from './LockedHub';
import GetApps from './GetApps';
import { useHubAccess } from '../lib/useHubAccess';
import { isHub } from '../../convex/hubs';
import { SearchIcon, AssistantIcon, BellIcon, MoonIcon, SunIcon, MonitorIcon } from './HeaderIcons';
import { applyViewMode, getViewMode, type ViewMode } from '../lib/viewMode';
import ViewModeBar from './ViewModeBar';
import PlanBanner from './PlanBanner';

type Theme = 'dark' | 'light' | 'system';

interface SearchResult {
  id: string;
  type: string;
  title: string;
  subtitle: string;
  icon: string;
  page: string;
}

interface AppNotification {
  id: string;
  /** Set for a message saved for this person; dismissing it marks it read. */
  saved?: Id<'notifications'>;
  /** The record to open on that page. */
  record?: string;
  type: 'danger' | 'warning' | 'info' | 'success';
  icon: string;
  title: string;
  detail: string;
  action: string;
  page: string;
  ts: number;
}


interface NavItem {
  key: string;
  label: string;
  icon: string;
  minRole: UserRole;
  /** Hidden in Simple view; shown in Full view. */
  advanced?: boolean;
}

interface NavCategory {
  category: string;
  icon: string;
  color: string;
  description: string;
  items: NavItem[];
}

const NAV_CATEGORIES: NavCategory[] = [
  {
    category: 'Home',
    icon: '⬡',
    color: '#0071bc',
    description: 'Dashboard & overview',
    items: [
      { key: 'dashboard', label: 'Dashboard', icon: '⬡', minRole: 'trainee' },
      { key: 'tasks', label: 'My Tasks', icon: '✓', minRole: 'trainee' },
      { key: 'reports', label: 'Reports & Analytics', icon: '📈', minRole: 'trainee' },
    ]
  },
  {
    category: 'Lab Hub',
    icon: '🔬',
    color: '#2563eb',
    description: 'Protocols, instruments & scheduling',
    items: [
      { key: 'lab-hub', label: 'Lab Hub', icon: '🔬', minRole: 'trainee' },
      { key: 'core-billing', label: 'Instrument Billing', icon: '🧾', minRole: 'manager' },
    ]
  },
  {
    category: 'Sample Hub',
    icon: '🧪',
    color: '#16a34a',
    description: 'Full sample lifecycle & storage',
    items: [
      { key: 'samples', label: 'Samples', icon: '🧪', minRole: 'trainee' },
      { key: 'freezer-biobank', label: 'Freezer / Biobank', icon: '🧊', minRole: 'trainee' },
      { key: 'labels', label: 'Labels', icon: '🏷️', minRole: 'trainee' },
    ]
  },
  {
    category: 'Grant Hub',
    icon: '📝',
    color: '#7c3aed',
    description: 'NIH & NSF grant management',
    items: [
      { key: 'grants', label: 'Grants Overview', icon: '📝', minRole: 'trainee' },
      { key: 'version-history', label: 'Version History', icon: '📜', minRole: 'trainee' },
    ]
  },
  {
    category: 'Resources',
    icon: '📦',
    color: '#d97706',
    description: 'Inventory, sensors, video calls & procurement',
    items: [
      { key: 'shop', label: 'Shop & Vendors', icon: '🛒', minRole: 'trainee' },
      { key: 'requests', label: 'Requests', icon: '📋', minRole: 'trainee' },
      { key: 'chemical-search', label: 'Chemical Search', icon: '🧪', minRole: 'trainee' },
      { key: 'inventory', label: 'Inventory', icon: '📦', minRole: 'trainee' },
      { key: 'receiving', label: 'Receiving', icon: '📥', minRole: 'trainee' },
      { key: 'iot-dashboard', label: 'Sensors (IoT)', icon: '🌡️', minRole: 'trainee' },
      { key: 'lab-meetings', label: 'LabHuddle (Video)', icon: '🎥', minRole: 'trainee' },
      { key: 'reagent-cart', label: 'Reagent Cart', icon: '🛒', minRole: 'trainee' },
      { key: 'procurement-hub', label: 'Procurement', icon: '🏛', minRole: 'staff', advanced: true },
      { key: 'payment-methods', label: 'Payment Methods', icon: '💳', minRole: 'staff', advanced: true },
    ]
  },
  {
    category: 'Safety & Quality',
    icon: '🛡️',
    color: '#dc2626',
    description: 'GLP, compliance & training',
    items: [
      { key: 'incidents', label: 'Incidents', icon: '⚠️', minRole: 'trainee' },
      { key: 'capa', label: 'CAPA', icon: '🔧', minRole: 'staff', advanced: true },
      { key: 'training-cert', label: 'Training & Certs', icon: '🎓', minRole: 'trainee' },
    ]
  },
  {
    category: 'Admin',
    icon: '⚙️',
    color: '#64748b',
    description: 'Users, audit & settings',
    items: [
      { key: 'data-transfer', label: 'Move Data In', icon: '📥', minRole: 'manager' },
      { key: 'alert-rules', label: 'Alerts', icon: '🔔', minRole: 'manager' },
      { key: 'users', label: 'Users', icon: '👥', minRole: 'admin' },
      { key: 'subscriptions', label: 'Subscriptions', icon: '💳', minRole: 'superadmin' },
      { key: 'your-plan', label: 'Your Plan', icon: '🪪', minRole: 'admin' },
      { key: 'my-students', label: 'My Students (PI)', icon: '🎓', minRole: 'pi' },
      { key: 'lab-members', label: 'Lab Members (PI)', icon: '🔑', minRole: 'staff', advanced: true },
      { key: 'org-hierarchy', label: 'Org & Sites', icon: '🏢', minRole: 'admin', advanced: true },
      { key: 'audit', label: 'Audit Trail', icon: '🔍', minRole: 'admin', advanced: true },
      { key: 'email-settings', label: 'Settings', icon: '⚙️', minRole: 'admin' },
    ]
  },
];

// Routed pages that aren't in the sidebar, mapped to the hub that owns them (for the student access check).
const EXTRA_PAGE_HUB: Record<string, string> = {
  instruments: 'Lab Hub', bookings: 'Lab Hub', sops: 'Lab Hub', maintenance: 'Lab Hub',
  'lab-notebook': 'Lab Hub', eln: 'Lab Hub', documents: 'Lab Hub', 'equipment-analytics': 'Lab Hub', 'video-call': 'Resources',
  'sample-events': 'Sample Hub', 'print-labels': 'Sample Hub', 'barcode-scanner': 'Sample Hub', 'barcode-labels': 'Sample Hub', 'label-designer': 'Sample Hub', 'label-printer': 'Sample Hub', 'batch-import': 'Sample Hub',
  'grant-hub': 'Grant Hub', 'grant-budget': 'Grant Hub', 'funding-opportunities': 'Grant Hub', 'reviewer-feedback': 'Grant Hub',
  'collaborator-network': 'Grant Hub', 'reference-manager': 'Grant Hub', 'biosketch-generator': 'Grant Hub', 'grant-calendar': 'Grant Hub',
  'budget-calculator': 'Grant Hub', 'progress-reports': 'Grant Hub', 'support-letters': 'Grant Hub', 'success-analytics': 'Grant Hub',
  'irb-tracker': 'Grant Hub', 'subcontract-manager': 'Grant Hub', 'era-commons': 'Grant Hub', 'writing-resources': 'Grant Hub',
  'version-history': 'Grant Hub', 'grant-compose': 'Grant Hub',
  compliance: 'Safety & Quality', training: 'Safety & Quality',
  templates: 'Resources', 'cost-tracking': 'Resources', suppliers: 'Resources', 'supplier-directory': 'Resources', 'vendor-intelligence': 'Resources',
};

const hubOfPage = (page: string): string | undefined =>
  NAV_CATEGORIES.find(c => c.items.some(i => i.key === page))?.category ?? EXTRA_PAGE_HUB[page];

interface LayoutProps {
  activePage: string;
  onNavigate: (page: string) => void;
  children: React.ReactNode;
}

export function Layout({ activePage, onNavigate, children }: LayoutProps) {
  const { user, token, logout, hasRole } = useAuth();
  // The lab's own name and logo, shown under the LabOS brand (set by its PI on Your plan).
  const myLab = useQuery(api.labsAdmin.current, token ? { token } : 'skip');
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('labos_theme') as Theme) || 'light');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem('labos_dismissed_notifs') || '[]')); }
    catch { return new Set(); }
  });
  const [fabOpen, setFabOpen] = useState(false);
  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(() => !localStorage.getItem('labos_onboarding_done'));
  const [moreDrawerOpen, setMoreDrawerOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const fabRef = useRef<HTMLDivElement>(null);

  // ── Convex: live summary for notifications ────────────────────────────
  const summary = useQuery(api.dashboard.summary, token ? { token } : 'skip');
  const inbox = useQuery(api.notifications.mine, token ? { token } : 'skip');
  const markRead = useMutation(api.notifications.markRead);

  // ── Convex: search (debounced) ────────────────────────────────────────
  const searchResults = useQuery(
    api.search.globalSearch,
    token && debouncedQ.length >= 2 ? { token, q: debouncedQ } : 'skip'
  ) ?? [];

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(searchQuery), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // ── Derive notifications from live summary ─────────────────────────────
  const notifications = useMemo<AppNotification[]>(() => {
    if (!summary) return [];
    const now = Date.now();
    // Messages written for this person come first: bookings, alerts, samples due back, approvals.
    const built: AppNotification[] = (inbox ?? []).map(n => {
      const page = pageFor(n);
      return { id: n._id, saved: n._id, type: /^(Act now|Booking released)/.test(n.title) ? 'danger' : 'info', icon: '🔔', title: n.title, detail: n.message, action: page ? 'Open →' : '', page, record: n.entity_type === 'request' ? n.entity_id : undefined, ts: n.created_at };
    });
    const overdue = (summary as any).overdue_reminders ?? 0;
    const pending = (summary as any).reminders_pending ?? 0;
    const quarantine = (summary as any).quarantine_samples ?? 0;
    const lowStock = (summary as any).low_stock_items ?? 0;

    if (overdue > 0) built.push({ id: 'reminders-overdue', type: 'danger', icon: '⏰', title: `${overdue} overdue reminder${overdue > 1 ? 's' : ''}`, detail: 'Past due — action needed', action: 'View Reminders →', page: 'reminders', ts: now });
    if (pending > overdue) built.push({ id: 'reminders-pending', type: 'warning', icon: '🔔', title: `${pending - overdue} pending reminder${pending - overdue > 1 ? 's' : ''}`, detail: 'Scheduled — review soon', action: 'View Reminders →', page: 'reminders', ts: now });
    if (summary.overdue_tasks > 0) built.push({ id: 'tasks-overdue', type: 'danger', icon: '📋', title: `${summary.overdue_tasks} overdue task${summary.overdue_tasks > 1 ? 's' : ''}`, detail: 'Past due — action needed', action: 'Go to Tasks →', page: 'tasks', ts: now });
    if (quarantine > 0) built.push({ id: 'samples-quarantine', type: 'danger', icon: '🧪', title: `${quarantine} sample${quarantine > 1 ? 's' : ''} in quarantine`, detail: 'Requires immediate review', action: 'View Samples →', page: 'samples', ts: now });
    if (lowStock > 0) built.push({ id: 'inventory-low', type: 'warning', icon: '📦', title: `${lowStock} item${lowStock > 1 ? 's' : ''} low on stock`, detail: 'Reorder recommended', action: 'View Resources →', page: 'inventory', ts: now });

    const grantDeadlines: any[] = (summary as any).grant_deadlines ?? [];
    if (grantDeadlines.length > 0) {
      const soonest = grantDeadlines[0];
      const daysLeft = soonest.deadline_date ? Math.ceil((new Date(soonest.deadline_date).getTime() - now) / 86400000) : 99;
      built.push({ id: 'grants-deadline', type: daysLeft <= 7 ? 'danger' : 'warning', icon: '📝', title: `Grant deadline in ${daysLeft}d: ${soonest.title?.slice(0, 30) || 'Untitled'}`, detail: `${grantDeadlines.length} grant${grantDeadlines.length > 1 ? 's' : ''} due within 30 days`, action: 'Grant Hub →', page: 'grants', ts: now });
    }

    if (built.length === 0) built.push({ id: 'all-clear', type: 'success', icon: '✅', title: 'All clear', detail: 'No pending issues', action: '', page: '', ts: now });
    return built;
  }, [summary, inbox]);

  const FAB_ACTIONS = [
    { icon: '🧪', label: 'New Sample', page: 'samples', color: '#6366f1' },
    { icon: '✓', label: 'Create Task', page: 'tasks', color: '#22c55e' },
    { icon: '📋', label: 'New Protocol', page: 'protocols', color: '#f59e0b' },
    { icon: '⚠', label: 'Report Incident', page: 'incidents', color: '#ef4444' },
  ];


  const unreadCount = notifications.filter(n => n.id !== 'all-clear' && !dismissedIds.has(n.id)).length;
  const visibleNotifications = notifications.filter(n => !dismissedIds.has(n.id));

  const dismissNotification = (id: string) => {
    const saved = notifications.find(n => n.id === id)?.saved;
    if (saved) { markRead({ token: token ?? undefined, id: saved }).catch(() => undefined); return; } // stays in the list if it could not be saved
    setDismissedIds(prev => {
      const next = new Set(prev);
      next.add(id);
      localStorage.setItem('labos_dismissed_notifs', JSON.stringify([...next]));
      return next;
    });
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotificationsOpen(false);
      }
      if (fabRef.current && !fabRef.current.contains(e.target as Node)) {
        setFabOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setNotificationsOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('labos_theme', theme);
  }, [theme]);

  const THEME_OPTIONS: { value: Theme; icon: React.ReactNode; label: string }[] = [
    { value: 'dark', icon: <MoonIcon />, label: 'Dark' },
    { value: 'light', icon: <SunIcon />, label: 'Light' },
    { value: 'system', icon: <MonitorIcon />, label: 'System' },
  ];

  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(() => {
    const saved = localStorage.getItem('labos_collapsed_categories');
    if (saved) return new Set(JSON.parse(saved));
    return new Set(NAV_CATEGORIES.map(c => c.category));
  });

  const toggleCategory = (category: string) => {
    setCollapsedCategories(prev => {
      const next = new Set(prev);
      if (next.has(category)) {
        next.delete(category);
      } else {
        next.add(category);
      }
      localStorage.setItem('labos_collapsed_categories', JSON.stringify([...next]));
      return next;
    });
  };

  // Simple view hides advanced pages; Full view shows everything.
  const [navMode, setNavMode] = useState<'simple' | 'full'>(() =>
    localStorage.getItem('labos_nav_mode') === 'full' ? 'full' : 'simple');
  useEffect(() => { localStorage.setItem('labos_nav_mode', navMode); }, [navMode]);

  // Menu / theme / account controls: shown in the header on desktop, in the sidebar footer on phones.
  const menuToggle = (
    <div className="hdr-group" role="group" aria-label="Menu size">
      <span className="hdr-label">Menu</span>
      {(['simple', 'full'] as const).map(mode => (
        <button key={mode} type="button" onClick={() => setNavMode(mode)} aria-pressed={navMode === mode}
          title={mode === 'simple' ? 'Show the main pages only' : 'Show every page'}
          className={`hdr-seg ${navMode === mode ? 'on' : ''}`}>
          {mode === 'simple' ? 'Simple' : 'Full'}
        </button>
      ))}
    </div>
  );
  // View: Auto follows the screen size; Mobile and Desktop force one layout (see lib/viewMode).
  const [viewMode, setViewMode] = useState<ViewMode>(getViewMode);
  const pickView = (m: ViewMode) => { applyViewMode(m); setViewMode(m); };
  const viewToggle = (
    <div className="hdr-group" role="group" aria-label="Screen layout">
      <span className="hdr-label">View</span>
      {([['auto', 'Auto', 'Follow the screen size'], ['mobile', 'Mobile', 'Always use the phone layout'], ['desktop', 'Desktop', 'Always use the full desktop layout']] as const).map(([m, label, tip]) => (
        <button key={m} type="button" onClick={() => pickView(m)} aria-pressed={viewMode === m} title={tip}
          className={`hdr-seg ${viewMode === m ? 'on' : ''}`}>{label}</button>
      ))}
    </div>
  );
  const themeToggle = (
    <div className="hdr-group" role="group" aria-label="Theme">
      {THEME_OPTIONS.map(opt => (
        <button key={opt.value} type="button" onClick={() => setTheme(opt.value)} title={opt.label} aria-label={`${opt.label} theme`}
          aria-pressed={theme === opt.value} className={`hdr-seg icon ${theme === opt.value ? 'on' : ''}`}>
          {opt.icon}
        </button>
      ))}
    </div>
  );
  const accountBlock = user ? (
    <div className="hdr-account">
      <div className="user-avatar hdr-avatar" aria-hidden="true">{initials(user.full_name ?? user.email)}</div>
      <div className="hdr-who">
        <span className="hdr-name">{user.full_name ?? user.email}</span>
        <RoleBadge role={user.role} />
      </div>
      <button type="button" className="hdr-logout" onClick={logout}>Log out</button>
    </div>
  ) : null;

  // Students only see the hubs their PI allows (Home and Admin are never hubs).
  const access = useHubAccess(token);
  const hubAllowed = (hub?: string) => !access.restricted || !hub || !isHub(hub) || access.hubs.includes(hub);
  const pageBlocked = !hubAllowed(hubOfPage(activePage));

  // Every hub stays visible; a locked one shows a padlock and asks for access when opened.
  const visibleCategories = NAV_CATEGORIES.map(cat => ({
    ...cat,
    locked: !hubAllowed(cat.category),
    items: cat.items.filter(item =>
      hasRole(item.minRole) && (navMode === 'full' || !item.advanced || item.key === activePage))
  })).filter(cat => cat.items.length > 0);

  const pageTitle = NAV_CATEGORIES.flatMap(c => c.items).find(i => i.key === activePage)?.label || (activePage === 'ai-manager' ? 'AI Lab Manager' : 'Dashboard');
  const activeCategory = NAV_CATEGORIES.find(c => c.items.some(i => i.key === activePage));
  const canGoBack = activePage !== 'dashboard';

  const PAGE_PARENT: Record<string, string> = {
    'protocols': 'lab-hub', 'eln': 'lab-hub', 'experiments': 'lab-hub',
    'equipment': 'lab-hub', 'lab-meetings': 'inventory',
    'freezer-biobank': 'samples', 'labels': 'samples', 'label-printer': 'samples',
    'incidents': 'dashboard', 'reagent-hub': 'incidents', 'capa': 'incidents', 'training-cert': 'incidents',
    'iot-dashboard': 'inventory', 'reagent-cart': 'inventory', 'requests': 'inventory', 'shop': 'inventory', 'chemical-search': 'inventory', 'receiving': 'inventory', 'procurement-hub': 'inventory', 'payment-methods': 'inventory',
    'audit': 'users', 'subscriptions': 'users', 'your-plan': 'users', 'org-hierarchy': 'users', 'email-settings': 'users', 'lab-members': 'users',
  };

  const handleBack = () => {
    const parent = PAGE_PARENT[activePage];
    onNavigate(parent ?? 'dashboard');
  };

  return (
    <div className="app-shell">
      <ViewModeBar />
      <ErrorBoundary fallback={() => null}><PWAInstallPrompt /></ErrorBoundary>
      {/* Sidebar Overlay for mobile */}
      {sidebarOpen && (
        <div
          className="sidebar-overlay"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <button
          type="button"
          className="sidebar-brand sidebar-brand-button"
          onClick={() => { onNavigate('dashboard'); setSidebarOpen(false); }}
          title="Go to Dashboard"
          aria-label="Go to Dashboard"
        >
          <span className="brand-icon"><EmojiIcon glyph="⬡" size={18} /></span>
          <span className="brand-name">LabOS <span className="brand-version">v3</span></span>
          <span className="brand-home-hint" aria-hidden="true"><EmojiIcon glyph="🏠" size={14} /></span>
        </button>
        {myLab?.lab && (myLab.lab.logo_url || myLab.lab.name) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 16px 10px', fontSize: 13, fontWeight: 600, color: 'var(--text-muted)' }}>
            {myLab.lab.logo_url && <img src={myLab.lab.logo_url} alt="" referrerPolicy="no-referrer" style={{ height: 24, maxWidth: 80, objectFit: 'contain' }} />}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{myLab.lab.name}</span>
          </div>
        )}
        <nav className="sidebar-nav">
          {visibleCategories.map((cat) => {
            const isHubActive = cat.items.some(item => item.key === activePage);
            const isCollapsed = collapsedCategories.has(cat.category);
            return (
              <div
                key={cat.category}
                className={`nav-category ${isHubActive ? 'hub-active' : ''}`}
                style={{ '--hub-color': cat.color } as React.CSSProperties}
              >
                <button
                  className={`nav-category-header ${isHubActive ? 'hub-header-active' : ''}`}
                  onClick={() => (cat.items.length === 1 ? (onNavigate(cat.items[0].key), setSidebarOpen(false)) : toggleCategory(cat.category))}
                >
                  <div className="hub-icon-box" style={{ background: `${cat.color}22`, color: cat.color }}>
                    <EmojiIcon glyph={cat.icon} size={18} />
                  </div>
                  <div className="hub-header-text">
                    <span className="hub-name">{cat.category}{cat.locked ? ' 🔒' : ''}</span>
                    <span className="hub-desc">{cat.description}</span>
                  </div>
                  {cat.items.length > 1 && <span className={`nav-category-chevron ${isCollapsed ? 'collapsed' : ''}`}>▼</span>}
                </button>
                {!isCollapsed && cat.items.length > 1 && (
                  <div className="nav-category-items">
                    {cat.items.map((item) => (
                      <button
                        key={item.key}
                        className={`nav-item ${activePage === item.key ? 'active' : ''}`}
                        onClick={() => { onNavigate(item.key); setSidebarOpen(false); }}
                      >
                        <span className="nav-icon"><EmojiIcon glyph={item.icon} size={17} /></span>
                        <span className="nav-label">{item.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
        <GetApps />
        <div className="sidebar-footer sidebar-footer-mobile">
          {menuToggle}
          {viewToggle}
          {themeToggle}
          {accountBlock}
        </div>
      </aside>
      <main className="main-content">
        {/* Global Header with Search and Notifications */}
        <header className="global-header">
          {/* Hamburger Menu Button */}
          <button
            className="hamburger-menu"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            aria-label="Toggle menu"
          >
            <span></span>
            <span></span>
            <span></span>
          </button>

          {/* Back Arrow and Page Title */}
          <div className="header-title">
            {canGoBack && (
              <button className="back-arrow" onClick={handleBack} aria-label="Go back" title="Go back">
                ←
              </button>
            )}
            <div className="header-title-stack">
              {activeCategory && activePage !== 'dashboard' && (
                <span className="header-breadcrumb" style={{ color: activeCategory.color }}>
                  <EmojiIcon glyph={activeCategory.icon} size={13} /> {activeCategory.category}
                </span>
              )}
              <h1>{pageTitle}</h1>
            </div>
          </div>

          {/* Header Actions */}
          <div className="header-actions">
            {/* Global Search */}
            <div ref={searchRef} className="global-search-wrapper">
              <button
                type="button"
                className="global-search-trigger"
                onClick={() => setSearchOpen(true)}
                aria-label="Search (Command K)"
              >
                <span className="search-icon"><SearchIcon /></span>
                <span className="search-placeholder">Search</span>
                <kbd>⌘K</kbd>
              </button>

              {searchOpen && (
                <div className="global-search-modal">
                  <div className="search-input-wrapper">
                    <span className="search-icon"><SearchIcon /></span>
                    <input
                      type="text"
                      className="search-input"
                      placeholder="Search samples, protocols, instruments..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      autoFocus
                    />
                    {searchQuery && (
                      <button className="search-clear" onClick={() => setSearchQuery('')}>×</button>
                    )}
                  </div>
                  {searchQuery.length >= 2 && (
                    <div className="search-results">
                      {searchResults === undefined ? (
                        <div className="search-no-results">Searching...</div>
                      ) : searchResults.length === 0 ? (
                        <div className="search-no-results">No results found for "{searchQuery}"</div>
                      ) : (
                        searchResults.map(result => (
                          <div
                            key={result.id}
                            className="search-result-item"
                            onClick={() => { onNavigate(result.page); setSearchOpen(false); setSearchQuery(''); }}
                          >
                            <span className="result-icon"><EmojiIcon glyph={result.icon} size={16} /></span>
                            <div className="result-content">
                              <div className="result-title">{result.title}</div>
                              <div className="result-subtitle">{result.type} • {result.subtitle}</div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* AI Chat Toggle */}
            <button
              type="button"
              onClick={() => setAiChatOpen(v => !v)}
              title="AI Lab Assistant"
              aria-label="AI Lab Assistant"
              aria-pressed={aiChatOpen}
              className={`hdr-icon-btn ${aiChatOpen ? 'on' : ''}`}
            ><AssistantIcon /></button>

            {/* Notifications */}
            <div ref={notifRef} className="notifications-wrapper">
              <button
                type="button"
                className="notifications-trigger hdr-icon-btn"
                onClick={() => setNotificationsOpen(!notificationsOpen)}
                aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
                title="Notifications"
              >
                <BellIcon />
                {unreadCount > 0 && <span className="notification-badge">{unreadCount}</span>}
              </button>

              {notificationsOpen && (
                <div className="notifications-dropdown notifications-panel">
                  <div className="notifications-header">
                    <span className="notifications-title">
                      Notifications
                      {unreadCount > 0 && <span style={{ marginLeft: 6, background: '#ef4444', color: 'white', borderRadius: 'var(--r-lg)', padding: '1px 7px', fontSize: 11, fontWeight: 700 }}>{unreadCount}</span>}
                    </span>
                    <button className="mark-all-read" onClick={() => {
                      notifications.forEach(n => { if (n.id !== 'all-clear') dismissNotification(n.id); });
                    }}>Dismiss all</button>
                  </div>
                  <div className="notifications-list" style={{ maxHeight: 360, overflowY: 'auto' }}>
                    {visibleNotifications.map(notif => (
                      <div key={notif.id} className={`notification-item ${notif.id === 'all-clear' ? 'read' : 'unread'}`}
                        style={{ position: 'relative', paddingRight: 28 }}>
                        <div className={`notification-dot ${notif.type === 'danger' ? 'danger' : notif.type === 'warning' ? 'warning' : notif.type === 'success' ? 'success' : ''}`} />
                        <div className="notification-content" style={{ flex: 1 }}>
                          <div className="notification-message">
                            <span style={{ marginRight: 6 }}><EmojiIcon glyph={notif.icon} /></span>
                            {notif.title}
                          </div>
                          <div className="notification-time">{notif.detail}</div>
                          {notif.action && notif.page && (
                            <button
                              onClick={() => { if (notif.saved) dismissNotification(notif.id); if (notif.record) openRecord(onNavigate, notif.page, notif.record); else onNavigate(notif.page); setNotificationsOpen(false); }}
                              style={{
                                marginTop: 6, padding: '3px 10px', fontSize: 11, fontWeight: 600,
                                border: 'none', borderRadius: 'var(--r-sm)', cursor: 'pointer',
                                background: notif.type === 'danger' ? 'rgba(239,68,68,0.15)' : notif.type === 'warning' ? 'rgba(245,158,11,0.15)' : 'color-mix(in srgb, var(--accent) 15%, transparent)',
                                color: notif.type === 'danger' ? '#f87171' : notif.type === 'warning' ? '#fbbf24' : '#818cf8',
                              }}
                            >
                              {notif.action}
                            </button>
                          )}
                        </div>
                        {notif.id !== 'all-clear' && (
                          <button
                            onClick={() => dismissNotification(notif.id)}
                            style={{ position: 'absolute', top: 8, right: 8, background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: 2 }}
                            title="Dismiss"
                          >×</button>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="notifications-footer">
                    <button onClick={() => { setDismissedIds(new Set()); localStorage.removeItem('labos_dismissed_notifs'); }}>↻ Refresh</button>
                    <button onClick={() => { onNavigate('reminders'); setNotificationsOpen(false); }}>All reminders →</button>
                  </div>
                </div>
              )}
            </div>

            <div className="header-controls">
              {menuToggle}
              {viewToggle}
              {themeToggle}
              {accountBlock}
            </div>
          </div>
        </header>

        <div className="page-container">
          <PlanBanner />
          {pageBlocked ? (
            <LockedHub hub={hubOfPage(activePage) ?? 'this hub'} piName={access.piName} onHome={() => onNavigate('dashboard')}
              notInPlan={!(access.planHubs ?? []).includes(hubOfPage(activePage) ?? '')} planName={access.planName} />
          ) : children}
        </div>

        {/* Floating Quick-Add Button */}
        <div ref={fabRef} className="floating-action-button" style={{ position: 'fixed', bottom: 28, right: 28, zIndex: 1000 }}>
          {fabOpen && (
            <div style={{
              position: 'absolute', bottom: 64, right: 0,
              display: 'flex', flexDirection: 'column', gap: 8,
              alignItems: 'flex-end',
            }}>
              {FAB_ACTIONS.map(action => (
                <button
                  key={action.label}
                  onClick={() => { onNavigate(action.page); setFabOpen(false); }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    background: 'var(--surface)',
                    border: `1px solid ${action.color}50`,
                    borderRadius: 'var(--r-lg)',
                    padding: '9px 14px',
                    cursor: 'pointer',
                    boxShadow: '0 4px 16px rgba(0,0,0,0.25)',
                    color: 'var(--text)',
                    fontSize: 13,
                    fontWeight: 500,
                    whiteSpace: 'nowrap',
                    transition: 'transform 0.1s',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.transform = 'translateX(-4px)')}
                  onMouseLeave={e => (e.currentTarget.style.transform = 'none')}
                >
                  <span style={{
                    width: 30, height: 30, borderRadius: 'var(--r-md)',
                    background: `${action.color}20`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 16, flexShrink: 0,
                  }}><EmojiIcon glyph={action.icon} /></span>
                  {action.label}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => setFabOpen(v => !v)}
            style={{
              width: 52, height: 52,
              borderRadius: '50%',
              background: fabOpen ? '#ef4444' : 'var(--accent-fill)',
              border: 'none',
              color: '#fff',
              fontSize: fabOpen ? 22 : 28,
              cursor: 'pointer',
              boxShadow: '0 4px 20px rgba(0,0,0,0.35)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              transition: 'background 0.2s, transform 0.2s',
              transform: fabOpen ? 'rotate(45deg)' : 'none',
            }}
            title="Quick actions"
            aria-label="Quick actions"
          >
            {fabOpen ? '×' : '+'}
          </button>
        </div>

        {/* AI Chat Panel */}
        {aiChatOpen && <AIChatPanel onClose={() => setAiChatOpen(false)} onOpenManager={() => { setAiChatOpen(false); onNavigate('ai-manager'); }} />}

        {/* Onboarding Wizard */}
        {showOnboarding && (
          <OnboardingWizard onClose={() => {
            localStorage.setItem('labos_onboarding_done', '1');
            setShowOnboarding(false);
          }} />
        )}

        {!showOnboarding && <TransferOffer />}

        {/* Professional NIH-Style Footer */}
        <footer className="app-footer">
          <div className="footer-accent-stripe" />
          <div className="footer-main">
            {/* Brand column */}
            <div className="footer-column footer-brand-col">
              <div className="footer-logo-area">
                <div className="footer-logo">⬡</div>
                <div>
                  <h3 className="footer-product-name">LabOS <span>v3</span></h3>
                  <p className="footer-tagline">Laboratory Operations System</p>
                </div>
              </div>
              <p className="footer-description">
                Professional lab management platform for research institutions — protocols, samples, compliance, and operations in one system.
              </p>
              <div className="footer-status">
                <span className="footer-status-dot" />
                All systems operational
              </div>
            </div>

            {/* Navigation column */}
            <div className="footer-column">
              <h4 className="footer-col-title">Navigation</h4>
              <div className="footer-links">
                <span className="footer-link" onClick={() => onNavigate('dashboard')}>Dashboard</span>
                <span className="footer-link" onClick={() => onNavigate('protocols')}>Lab Hub</span>
                <span className="footer-link" onClick={() => onNavigate('samples')}>Sample Hub</span>
                <span className="footer-link" onClick={() => onNavigate('grants')}>Grant Hub</span>
                <span className="footer-link" onClick={() => onNavigate('reports')}>Reports & Analytics</span>
              </div>
            </div>

            {/* Compliance column */}
            <div className="footer-column">
              <h4 className="footer-col-title">Compliance</h4>
              <div className="footer-links">
                <span className="footer-link" onClick={() => onNavigate('incidents')}>Safety Hub</span>
                <span className="footer-link" onClick={() => onNavigate('compliance')}>Compliance</span>
                <span className="footer-link" onClick={() => onNavigate('audit')}>Audit Trail</span>
                <span className="footer-link" onClick={() => onNavigate('training')}>Training Records</span>
                <span className="footer-link" onClick={() => onNavigate('feedback')}>Support</span>
              </div>
            </div>

            {/* Standards column */}
            <div className="footer-column">
              <h4 className="footer-col-title">Standards Supported</h4>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8, lineHeight: 1.5 }}>
                Designed to support these workflows — compliance achieved through your institutional practices.
              </div>
              <div className="footer-badges-grid">
                <span className="footer-badge">GLP Workflows</span>
                <span className="footer-badge">21 CFR Part 11</span>
                <span className="footer-badge">HIPAA-Ready</span>
                <span className="footer-badge">GDPR Tools</span>
                <span className="footer-badge">Audit Trail</span>
                <span className="footer-badge">Two-Factor Sign-in</span>
              </div>
            </div>
          </div>

          {/* Bottom bar */}
          <div className="footer-bottom">
            <span className="footer-copyright"><EmojiIcon glyph="©" /> {new Date().getFullYear()} LabOS. All rights reserved. v3.0.0</span>
            <span className="footer-divider">|</span>
            <span className="footer-legal" style={{ cursor: 'pointer' }} onClick={() => onNavigate('privacy-center')}>Privacy Center</span>
            <span className="footer-divider">|</span>
            <span className="footer-legal" style={{ cursor: 'pointer' }} onClick={() => onNavigate('privacy-center')}>Terms of Use</span>
            <span className="footer-divider">|</span>
            <span className="footer-legal" style={{ cursor: 'pointer' }} onClick={() => onNavigate('privacy-center')}>Security</span>
          </div>
        </footer>
      </main>

      {/* Mobile bottom navigation */}
      {moreDrawerOpen && (
        <>
          {/* Backdrop */}
          <div
            style={{
              position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)',
              zIndex: 1099,
            }}
            onClick={() => setMoreDrawerOpen(false)}
          />
          {/* Slide-up drawer */}
          <div
            style={{
              position: 'fixed', bottom: 60, left: 0, right: 0,
              background: 'var(--surface)',
              borderRadius: '16px 16px 0 0',
              boxShadow: '0 -4px 32px rgba(0,0,0,0.25)',
              zIndex: 1100,
              maxHeight: '70vh',
              overflowY: 'auto',
              padding: '12px 0 8px',
            }}
          >
            {/* Drag handle */}
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
              <div style={{ width: 36, height: 4, borderRadius: 2, background: 'var(--border)' }} />
            </div>
            <div style={{ paddingBottom: 8 }}>
              {visibleCategories.map(cat => (
                <div key={cat.category}>
                  <div style={{
                    fontSize: 11, fontWeight: 700, color: 'var(--text-muted)',
                    textTransform: 'uppercase', letterSpacing: '0.06em',
                    padding: '8px 20px 4px',
                  }}>
                    <EmojiIcon glyph={cat.icon} /> {cat.category}{cat.locked ? ' 🔒' : ''}
                  </div>
                  {cat.items.map(item => (
                    <button
                      key={item.key}
                      onClick={() => { onNavigate(item.key); setMoreDrawerOpen(false); }}
                      style={{
                        width: '100%', textAlign: 'left',
                        display: 'flex', alignItems: 'center', gap: 12,
                        padding: '10px 20px',
                        background: activePage === item.key ? 'color-mix(in srgb, var(--accent) 12%, transparent)' : 'transparent',
                        color: activePage === item.key ? 'var(--accent)' : 'var(--text)',
                        border: 'none', cursor: 'pointer', fontSize: 14, fontWeight: activePage === item.key ? 700 : 400,
                      }}
                    >
                      <span style={{ fontSize: 18, width: 28, textAlign: 'center' }}><EmojiIcon glyph={item.icon} /></span>
                      <span>{item.label}</span>
                      {activePage === item.key && (
                        <span style={{ marginLeft: 'auto', width: 6, height: 6, borderRadius: '50%', background: 'var(--accent-fill)', display: 'inline-block' }} />
                      )}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      <nav className="mobile-nav">
        {[
          { key: 'dashboard', icon: '⬡',  label: 'Home' },
          { key: 'tasks',     icon: '✓',  label: 'Tasks' },
          { key: 'samples',   icon: '🧪', label: 'Samples' },
          { key: 'incidents', icon: '⚠️', label: 'Safety' },
        ].map(item => (
          <button
            key={item.key}
            className={`mobile-nav-item ${activePage === item.key ? 'active' : ''}`}
            onClick={() => { onNavigate(item.key); setMoreDrawerOpen(false); }}
          >
            <span className="nav-icon"><EmojiIcon glyph={item.icon} size={17} /></span>
            <span>{item.label}</span>
          </button>
        ))}
        <button
          className={`mobile-nav-item ${moreDrawerOpen ? 'active' : ''}`}
          onClick={() => setMoreDrawerOpen(v => !v)}
        >
          <span className="nav-icon"><EmojiIcon glyph="☰" size={17} /></span>
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
