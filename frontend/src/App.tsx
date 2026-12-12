import { useState, lazy, Suspense, useEffect, useCallback } from 'react';
import { useScannerWedge } from './features/labels/useScannerWedge';
import { takeInstrumentScan } from './features/instruments/instrumentQr';
import { Toaster } from 'react-hot-toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { TwoFactorGate } from './components/TwoFactorGate';
import { NavigationContext } from './context/NavigationContext';
import { Layout } from './components/Layout';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CookieConsent } from './components/CookieConsent';
import { setupSkipToContent } from './lib/a11y';
import { trackPageView } from './lib/analytics';

// Always-eager: login + dashboard shown immediately on load
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import DashboardPage from './pages/DashboardPage';

// All other pages — lazy loaded on first navigation (splits main bundle)
const LabHubPage             = lazy(() => import('./pages/LabHubPage'));
const SampleHubPage          = lazy(() => import('./pages/SampleHubPage'));
const DataTransferPage       = lazy(() => import('./pages/DataTransferPage'));
const AlertRulesPage         = lazy(() => import('./pages/AlertRulesPage'));
const ResourcesHubPage       = lazy(() => import('./pages/ResourcesHubPage'));
const GrantHubPage           = lazy(() => import('./pages/GrantHubPage'));
const SafetyHubPage          = lazy(() => import('./pages/SafetyHubPage'));
const CollaborationHubPage   = lazy(() => import('./pages/CollaborationHubPage'));
const AdminHubPage           = lazy(() => import('./pages/AdminHubPage'));
const SubscriptionsPage      = lazy(() => import('./pages/SubscriptionsPage'));
const YourPlanPage           = lazy(() => import('./pages/YourPlanPage'));
const ExperimentsHubPage     = lazy(() => import('./pages/ExperimentsHubPage'));
const ProcurementHubPage     = lazy(() => import('./pages/ProcurementHubPage'));
const ClinicalResearchHubPage= lazy(() => import('./pages/ClinicalResearchHubPage'));

const TasksPage              = lazy(() => import('./pages/TasksPage'));
const CalendarPage           = lazy(() => import('./pages/CalendarPage'));
const AuditPage              = lazy(() => import('./pages/AuditPage'));
const LabMeetingsPage        = lazy(() => import('./pages/LabMeetingsPage'));
const ReportsPage            = lazy(() => import('./pages/ReportsPage'));
const SuppliersPage          = lazy(() => import('./pages/SuppliersPage'));
const IoTDashboardPage       = lazy(() => import('./pages/IoTDashboardPage'));
const LabelsPage              = lazy(() => import('./pages/LabelsPage'));
const AILabManagerPage       = lazy(() => import('./pages/AILabManagerPage'));
const ReagentCartPage        = lazy(() => import('./pages/ReagentCartPage'));
const RequestsPage           = lazy(() => import('./pages/RequestsPage'));
const ChemicalSearchPage     = lazy(() => import('./pages/ChemicalSearchPage'));
const ShopPage               = lazy(() => import('./pages/ShopPage'));
const ReceivingPage          = lazy(() => import('./pages/ReceivingPage'));
const PaymentMethodsPage     = lazy(() => import('./pages/PaymentMethodsPage'));
const LabMembersPage         = lazy(() => import('./pages/LabMembersPage'));
const MyStudentsPage         = lazy(() => import('./pages/MyStudentsPage'));
const AcceptInvitePage       = lazy(() => import('./pages/AcceptInvitePage'));
const GuestJoinPage          = lazy(() => import('./pages/GuestJoinPage'));
const OutsideBookingPage     = lazy(() => import('./pages/OutsideBookingPage'));
const VendorQuotePage        = lazy(() => import('./pages/VendorQuotePage'));
const CoreBillingPage        = lazy(() => import('./pages/CoreBillingPage'));
const FreezerBiobankPage     = lazy(() => import('./pages/FreezerBiobankPage'));
const VendorIntelligencePage = lazy(() => import('./pages/VendorIntelligencePage'));
const SecurityCenterPage      = lazy(() => import('./pages/SecurityCenterPage'));
const SecurityDashboardPage  = lazy(() => import('./pages/SecurityDashboardPage'));
const CapaPage               = lazy(() => import('./pages/CapaPage'));
const EmailSettingsPage      = lazy(() => import('./pages/EmailSettingsPage'));
const CustomReportBuilderPage= lazy(() => import('./pages/CustomReportBuilderPage'));
const EquipmentAnalyticsPage = lazy(() => import('./pages/EquipmentAnalyticsPage'));
const OrgHierarchyPage       = lazy(() => import('./pages/OrgHierarchyPage'));
const GrantComposePage       = lazy(() => import('./pages/GrantComposePage'));
const GrantBudgetPage        = lazy(() => import('./pages/GrantBudgetPage'));
const FundingOpportunitiesPage   = lazy(() => import('./pages/FundingOpportunitiesPage'));
const ReviewerFeedbackPage       = lazy(() => import('./pages/ReviewerFeedbackPage'));
const CollaboratorNetworkPage    = lazy(() => import('./pages/CollaboratorNetworkPage'));
const ReferenceManagerPage       = lazy(() => import('./pages/ReferenceManagerPage'));
const BiosketchGeneratorPage     = lazy(() => import('./pages/BiosketchGeneratorPage'));
const GrantCalendarPage          = lazy(() => import('./pages/GrantCalendarPage'));
const BudgetCalculatorPage       = lazy(() => import('./pages/BudgetCalculatorPage'));
const ProgressReportsPage        = lazy(() => import('./pages/ProgressReportsPage'));
const SupportLettersPage         = lazy(() => import('./pages/SupportLettersPage'));
const SuccessAnalyticsPage       = lazy(() => import('./pages/SuccessAnalyticsPage'));
const IRBTrackerPage             = lazy(() => import('./pages/IRBTrackerPage'));
const SubcontractManagerPage     = lazy(() => import('./pages/SubcontractManagerPage'));
const ERACommonsPage             = lazy(() => import('./pages/ERACommonsPage'));
const WritingResourcesPage       = lazy(() => import('./pages/WritingResourcesPage'));
const VersionHistoryPage         = lazy(() => import('./pages/VersionHistoryPage'));

// Page-level loading fallback
function PageLoader() {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      height: '60vh', flexDirection: 'column', gap: 12,
      color: 'var(--text-muted)',
    }}>
      <div style={{
        width: 36, height: 36, border: '3px solid var(--border)',
        borderTopColor: 'var(--accent)', borderRadius: '50%',
        animation: 'spin 0.7s linear infinite',
      }} />
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      <span style={{ fontSize: 13 }}>Loading…</span>
    </div>
  );
}

function AppInner() {
  const { user, loading } = useAuth();
  const [page, setPage] = useState('dashboard');
  const [authView, setAuthView] = useState<'login' | 'register'>('login');
  // Invite links look like /?invite=<token>
  const [invite, setInvite] = useState(() => new URLSearchParams(window.location.search).get('invite'));
  const [guestCode] = useState(() => new URLSearchParams(window.location.search).get('guest'));
  const [bookLink] = useState(() => new URLSearchParams(window.location.search).get('book'));
  const [quoteLink] = useState(() => new URLSearchParams(window.location.search).get('quote'));
  // Someone scanned a label QR code with their phone camera: open the Freezer page on it once signed in
  useEffect(() => { if (user && new URLSearchParams(window.location.search).get('label')) setPage('freezer-biobank'); }, [user]);
  // The browser extension opens /?page=reagent-cart (or shop): go to that page once signed in.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('page');
    if (user && p && ['reagent-cart', 'shop', 'requests'].includes(p)) setPage(p);
  }, [user]);
  // A call invite link (?room=…) lands on LabHuddle, which joins that room.
  useEffect(() => { if (user && new URLSearchParams(window.location.search).get('room')) setPage('lab-meetings'); }, [user]);
  // A phone scanned an instrument QR (/?instrument=<id>): open that instrument's booking once signed in
  useEffect(() => {
    if (!user || !takeInstrumentScan(window.location.href)) return;
    window.history.replaceState(null, '', window.location.pathname);
    setPage('instruments');
  }, [user]);

  // A USB scanner (keyboard-style) scanned a label from any page:
  // an instrument label opens it on the booking page; anything else opens the Freezer page to store it.
  const [scan, setScan] = useState<{ code: string; n: number } | null>(null);
  const onScan = useCallback((text: string) => {
    setScan(s => ({ code: text, n: (s?.n ?? 0) + 1 }));
    setPage(takeInstrumentScan(text.trim()) ? 'instruments' : 'freezer-biobank');
  }, []);
  useScannerWedge(!!user, onScan);

  // A11y: skip-to-content link
  useEffect(() => { setupSkipToContent(); }, []);

  // Analytics: track page views
  useEffect(() => { trackPageView(page); }, [page]);

  // Guest links look like /?guest=<code>: for people with no LabOS account, so this page works without signing in.
  if (guestCode) {
    return (
      <Suspense fallback={null}>
        <GuestJoinPage code={guestCode} />
      </Suspense>
    );
  }

  // Booking links for people outside the lab look like /?book=<secret>: no account needed either.
  if (bookLink) return <Suspense fallback={null}><OutsideBookingPage link={bookLink} /></Suspense>;
  // A vendor's quote-request link looks like /?quote=<secret>: no account needed.
  if (quoteLink) return <Suspense fallback={null}><VendorQuotePage link={quoteLink} /></Suspense>;

  if (invite) {
    const leaveInvite = () => {
      window.history.replaceState(null, '', window.location.pathname);
      setInvite(null);
    };
    return (
      <Suspense fallback={null}>
        <AcceptInvitePage invite={invite} onDone={leaveInvite} />
      </Suspense>
    );
  }

  if (loading) {
    return (
      // Quiet, centered spinner on light gray — minimal distraction while the session loads.
      <div role="status" aria-live="polite" className="app-loading">
        <span className="app-loading-spinner" aria-hidden="true" />
        <span className="app-loading-text">Loading LabOS…</span>
      </div>
    );
  }

  if (!user) {
    return authView === 'register'
      ? <RegisterPage onBackToLogin={() => setAuthView('login')} />
      : <LoginPage onCreateAccount={() => setAuthView('register')} />;
  }


  const renderPage = () => {
    switch (page) {
      case 'dashboard': return <DashboardPage />;
      case 'protocols': return <LabHubPage initialTab="protocols" />; // Protocols live in Lab Hub
      case 'lab-hub': return <LabHubPage />;
      case 'instruments': return <LabHubPage key={scan?.n} initialTab="instruments" />;
      case 'bookings': return <LabHubPage initialTab="instruments" />;
      case 'tasks': return <TasksPage />;
      case 'calendar': return <CalendarPage />;
      // Sample Hub
      case 'samples': return <SampleHubPage />;
      case 'sample-events': return <SampleHubPage />;
      case 'print-labels': return <LabelsPage />;
      case 'batch-import': return <SampleHubPage />;
      // Resources Hub
      case 'inventory': return <ResourcesHubPage />;
      case 'templates': return <ResourcesHubPage />;
      case 'cost-tracking': return <ResourcesHubPage />;
      // Suppliers & Procurement
      case 'suppliers': return <SuppliersPage />;
      // Safety Hub
      case 'incidents': return <SafetyHubPage />;
      case 'compliance': return <SafetyHubPage initialTab="compliance" />;
      case 'training': return <SafetyHubPage initialTab="training" />;
      // Collaboration Hub
      case 'workspaces': return <CollaborationHubPage />;
      case 'lab-meetings': return <LabMeetingsPage />;
      case 'video-call': return <LabMeetingsPage />;
      case 'feedback': return <CollaborationHubPage />;
      case 'activity': return <CollaborationHubPage />;
      // Admin Hub
      case 'data-transfer': return <DataTransferPage />;
      case 'alert-rules': return <AlertRulesPage />;
      case 'core-billing': return <CoreBillingPage />;
      case 'users': return <AdminHubPage />;
      case 'subscriptions': return <SubscriptionsPage />;
      case 'your-plan': return <YourPlanPage />;
      case 'reminders': return <AdminHubPage />;
      case 'notifications': return <AdminHubPage />;
      case 'files': return <AdminHubPage />;
      case 'audit': return <AuditPage />;
      case 'integrations': return <AdminHubPage />;
      case 'settings': return <AdminHubPage />;
      // Lab Hub
      case 'sops': return <LabHubPage initialTab="sops" />;
      case 'maintenance': return <LabHubPage initialTab="equipment" />;
      // Equipment Hub
      case 'equipment': return <LabHubPage initialTab="equipment" />; // Equipment & Maintenance is a Lab Hub tab
      // Experiments Hub
      case 'experiments': return <LabHubPage initialTab="experiments" />; // Experiments lives inside Lab Hub
      // Reports & Analytics
      case 'reports': return <ReportsPage />;
      // Document Management
      case 'documents': return <ExperimentsHubPage initialTab="files" />; // Document Management merged into Experiments & Documents
      // Grant Hub - Unified Grant Module
      case 'grants': return <GrantHubPage />;
      case 'grant-hub': return <GrantHubPage />;
      case 'grant-budget': return <GrantBudgetPage />;
      // Grant Module - Additional Features
      case 'funding-opportunities': return <FundingOpportunitiesPage />;
      case 'reviewer-feedback': return <ReviewerFeedbackPage />;
      case 'collaborator-network': return <CollaboratorNetworkPage />;
      case 'reference-manager': return <ReferenceManagerPage />;
      case 'biosketch-generator': return <BiosketchGeneratorPage />;
      case 'grant-calendar': return <GrantCalendarPage />;
      case 'budget-calculator': return <BudgetCalculatorPage />;
      case 'progress-reports': return <ProgressReportsPage />;
      case 'support-letters': return <SupportLettersPage />;
      case 'success-analytics': return <SuccessAnalyticsPage />;
      case 'irb-tracker': return <IRBTrackerPage />;
      case 'subcontract-manager': return <SubcontractManagerPage />;
      case 'era-commons': return <ERACommonsPage />;
      case 'writing-resources': return <WritingResourcesPage />;
      case 'version-history': return <VersionHistoryPage />;
      // New v2 pages
      case 'lab-notebook': return <LabHubPage initialTab="notebook" />;
      case 'storage-map': return <FreezerBiobankPage />; // old Storage Map merged into Freezer / Biobank
      case 'supplier-directory': return <ShopPage />; // Vendor Directory merged into Shop
      // Tier 1 — AI Research Intelligence
      case 'eln': return <LabHubPage initialTab="notebook" />;
      case 'iot-dashboard': return <IoTDashboardPage />;
      case 'label-printer': return <LabelsPage />;
      case 'labels': return <LabelsPage />;
      case 'barcode-scanner': case 'barcode-labels': case 'label-designer': return <LabelsPage />; // all merged into Sample Hub > Labels
      case 'ai-manager': return <AILabManagerPage />;
      case 'reagent-cart': return <ReagentCartPage />;
      case 'requests': return <RequestsPage />;
      case 'chemical-search': return <ChemicalSearchPage />;
      case 'shop': return <ShopPage />;
      case 'receiving': return <ReceivingPage />;
      case 'payment-methods': return <PaymentMethodsPage />;
      case 'procurement-hub': return <ProcurementHubPage />;
      case 'lab-members': return <LabMembersPage />;
      case 'my-students': return <MyStudentsPage />;
      // Tier 2 — Clinical & Translational Research
      case 'clinical-research': return <ClinicalResearchHubPage />;
      // Tier 4 — Operational Excellence
      case 'freezer-biobank': return <FreezerBiobankPage key={scan?.n} scanCode={scan?.code} />;
      case 'vendor-intelligence': return <VendorIntelligencePage />;
      case 'training-cert': return <SafetyHubPage initialTab="training" />; // old mock Training page merged into Safety Hub
      case 'privacy-center': return <SecurityCenterPage />;
      case 'security-dashboard': return <SecurityDashboardPage />;
      case 'reagent-hub': return <ResourcesHubPage />; // old Reagents page (dead REST API) merged into Inventory
      case 'capa': return <CapaPage />;
      case 'email-settings': return <EmailSettingsPage />;
      case 'report-builder': return <CustomReportBuilderPage />;
      case 'equipment-analytics': return <EquipmentAnalyticsPage />;
      case 'org-hierarchy': return <OrgHierarchyPage />;
      case 'grant-compose': return <GrantComposePage />;
      default: return <DashboardPage />;
    }
  };

  return (
    <NavigationContext.Provider value={setPage}>
      <TwoFactorGate>
        <Layout activePage={page} onNavigate={setPage}>
          <ErrorBoundary key={page}>
            <Suspense fallback={<PageLoader />}>
              {renderPage()}
            </Suspense>
          </ErrorBoundary>
        </Layout>
      </TwoFactorGate>
      <ErrorBoundary fallback={() => null}><CookieConsent /></ErrorBoundary>
    </NavigationContext.Provider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
    <AuthProvider>
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 3500,
          style: {
            background: '#13293d',
            color: '#e8eef4',
            border: '1px solid #2a4a67',
            borderRadius: 'var(--r-lg)',
            fontSize: 14,
            boxShadow: '0 4px 20px rgba(0, 0, 0, 0.2)',
          },
          success: { iconTheme: { primary: '#2eb872', secondary: '#13293d' } },
          error: { iconTheme: { primary: '#e35d5d', secondary: '#13293d' } },
        }}
      />
      <AppInner />
    </AuthProvider>
    </ErrorBoundary>
  );
}
