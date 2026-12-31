import { useEffect, useMemo, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import {
  CircleAlert,
  BadgeDollarSign,
  ChartColumnBig,
  Gauge,
  ScrollText,
  Diff,
  FileText,
  Flag,
  Folder,
  LayoutDashboard,
  LayoutTemplate,
  Settings,
  Users,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { hasAnyRole } from '@/lib/roles';
import { ROUTES } from '@/constants/routes';
import { Sidebar } from '@/components/ui/Sidebar';
import { TopHeader } from '@/components/ui/TopHeader';
import { UserMenuPanel, getInitials } from '@/components/ui/UserMenu';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { NotificationBell } from '@/features/notifications/components/NotificationBell';
import { mainScrollRef } from '@/components/layout/mainScrollRef';
import { useBreadcrumbs } from '@/hooks/useBreadcrumbs';
import { usePausedMilestonesCount } from '@/features/dashboard/hooks/usePausedMilestones';
import type { SidebarSection } from '@/components/ui/Sidebar';
import bluonxLogo from '@/assets/bluonx-logo.png';

const SIDEBAR_COLLAPSED_KEY = 'bluonx:sidebar:collapsed';

export function DashboardLayout() {
  const location = useLocation();
  const { profile, signOut } = useAuth();
  const breadcrumbItems = useBreadcrumbs();
  const { data: pausedCount } = usePausedMilestonesCount();
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const stored = window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
    if (stored !== null) return stored === 'true';
    return window.innerWidth < 1024;
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarCollapsed((c) => !c);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Close mobile sidebar on navigation — setState here is intentional:
  // we reset UI state in response to route changes (an external system).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resetting UI on route change is a valid pattern
    setMobileMenuOpen(false);
  }, [location.pathname]);

  // Role-based sidebar sections
  const sidebarSections = useMemo<SidebarSection[]>(() => {
    const sections: SidebarSection[] = [
      {
        items: [
          {
            id: 'dashboard',
            label: 'Dashboard',
            href: ROUTES.DASHBOARD,
            icon: <LayoutDashboard className="h-5 w-5" aria-hidden="true" />,
          },
          // Owner dashboard (Phase 9): executives, finance and admins.
          ...(hasAnyRole(profile, 'executive', 'finance')
            ? [{
                id: 'owner',
                label: 'Owner Dashboard',
                href: ROUTES.OWNER,
                icon: <Gauge className="h-5 w-5" aria-hidden="true" />,
              }]
            : []),
        ],
      },
      {
        title: 'Management',
        items: [
          {
            id: 'vendors',
            label: 'Vendors',
            href: ROUTES.VENDORS,
            icon: <Users className="h-5 w-5" aria-hidden="true" />,
          },
          {
            id: 'projects',
            label: 'Projects',
            href: ROUTES.PROJECTS,
            icon: <Folder className="h-5 w-5" aria-hidden="true" />,
          },
          {
            id: 'milestones',
            label: 'Milestones',
            href: ROUTES.MILESTONES,
            icon: <Flag className="h-5 w-5" aria-hidden="true" />,
            badge: pausedCount,
          },
          {
            id: 'bids',
            label: 'Bids',
            href: ROUTES.BID_PACKAGES,
            icon: <FileText className="h-5 w-5" aria-hidden="true" />,
          },
          {
            id: 'variances',
            label: 'Variances',
            href: ROUTES.VARIANCES,
            icon: <Diff className="h-5 w-5" aria-hidden="true" />,
          },
          {
            id: 'payments',
            label: 'Payments',
            href: ROUTES.PAYMENTS,
            icon: <BadgeDollarSign className="h-5 w-5" aria-hidden="true" />,
          },
          {
            id: 'cash-flow',
            label: 'Cash Flow',
            href: ROUTES.CASH_FLOW,
            icon: <ChartColumnBig className="h-5 w-5" aria-hidden="true" />,
          },
          {
            id: 'financial-alerts',
            label: 'Financial Alerts',
            href: ROUTES.FINANCIAL_ALERTS,
            icon: <CircleAlert className="h-5 w-5" aria-hidden="true" />,
          },
          // Phase 10: the financial audit trail (project managers, executives, finance, admins).
          ...(hasAnyRole(profile, 'project_manager', 'executive', 'finance')
            ? [{
                id: 'financial-audit',
                label: 'Audit Trail',
                href: ROUTES.FINANCIAL_AUDIT,
                icon: <ScrollText className="h-5 w-5" aria-hidden="true" />,
              }]
            : []),
          // One hub for bid, task and budget templates. Access to each page is unchanged:
          // bid and task templates for everyone, budget templates for admins only.
          {
            id: 'templates',
            label: 'Templates',
            href: ROUTES.TEMPLATES,
            icon: <LayoutTemplate className="h-5 w-5" aria-hidden="true" />,
            matchPaths: [
              ROUTES.BID_TEMPLATES,
              ROUTES.TASK_TEMPLATES,
              ...(profile?.role === 'admin' ? [ROUTES.BUDGET_TEMPLATES] : []),
            ],
          },
        ],
      },
    ];

    // Admin-only section
    if (profile?.role === 'admin') {
      sections.push({
        title: 'Admin',
        items: [
          {
            id: 'settings',
            label: 'Settings',
            href: ROUTES.SETTINGS,
            icon: <Settings className="h-5 w-5" aria-hidden="true" />,
            },
          ],
        });
    }

    return sections;
  }, [profile, pausedCount]);

  // Derive display values from auth profile
  const userName = profile?.full_name || 'User';
  const userEmail = profile?.email || '';
  const userRole = profile?.role === 'admin' ? 'Admin' : 'Project Manager';

  return (
    <div className="flex h-screen overflow-hidden print:block print:h-auto print:overflow-visible">
      {/* Mobile sidebar overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar — hidden on mobile, visible on lg+ */}
      <div
        className={`
          fixed inset-y-0 left-0 z-50 lg:static lg:z-auto print:hidden
          ${mobileMenuOpen ? 'block' : 'hidden lg:block'}
        `}
      >
        <Sidebar
          sections={sidebarSections}
          currentPath={location.pathname}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          logo={
            sidebarCollapsed ? (
              <img src={bluonxLogo} alt="BluOnX" className="h-7 w-7" />
            ) : (
              <div className="flex items-center gap-2">
                <img src={bluonxLogo} alt="" className="h-8 w-8" />
                <span className="text-xl font-bold text-white">BluOnX</span>
              </div>
            )
          }
          user={profile ? { name: userName, role: userRole, initials: getInitials(userName) } : undefined}
          userMenu={
            <UserMenuPanel
              userName={userName}
              userEmail={userEmail}
              onSignOut={signOut}
              anchor="top-right"
              onClose={() => {}}
            />
          }
        />
      </div>

      {/* Main content area */}
      <main className="flex flex-1 flex-col overflow-hidden bg-secondary-100 print:overflow-visible print:bg-white">
        <div className="contents print:hidden">
        <TopHeader
          onMenuToggle={() => setMobileMenuOpen((o) => !o)}
          breadcrumbs={<Breadcrumbs items={breadcrumbItems} />}
          notificationBell={<NotificationBell />}
        />
        </div>

        {/* Page content rendered by child routes — the app's only scroll region */}
        <div ref={mainScrollRef} className="flex-1 overflow-y-auto p-6 print:overflow-visible print:p-0">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
