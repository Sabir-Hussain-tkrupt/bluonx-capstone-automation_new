/**
 * Centralized React Query key factory.
 *
 * Every query key in the app MUST use this factory. This ensures:
 * 1. No key typos (TypeScript catches misspelled method names)
 * 2. Consistent hierarchy (entity → list/detail → filters)
 * 3. Targeted invalidation (invalidate all vendors, or just one)
 *
 * Key hierarchy:
 *   ['vendors']                    → all vendor queries
 *   ['vendors', 'list']            → all vendor list queries
 *   ['vendors', 'list', { ... }]   → vendor list with specific filters
 *   ['vendors', 'detail', 'uuid']  → single vendor detail
 *
 * Invalidation examples:
 *   queryClient.invalidateQueries({ queryKey: queryKeys.vendors.all })
 *   // ^ invalidates ALL vendor queries (lists + details)
 *
 *   queryClient.invalidateQueries({ queryKey: queryKeys.vendors.lists() })
 *   // ^ invalidates all vendor lists but not details
 */
export const queryKeys = {
  users: {
    all: ['users'] as const,
    lists: () => [...queryKeys.users.all, 'list'] as const,
    list: (filters?: Record<string, unknown>) =>
      filters
        ? ([...queryKeys.users.lists(), filters] as const)
        : queryKeys.users.lists(),
    details: () => [...queryKeys.users.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.users.details(), id] as const,
  },

  vendors: {
    all: ['vendors'] as const,
    lists: () => [...queryKeys.vendors.all, 'list'] as const,
    list: (filters?: Record<string, unknown>) =>
      filters
        ? ([...queryKeys.vendors.lists(), filters] as const)
        : queryKeys.vendors.lists(),
    // Under lists() so every vendor create / update / delete refreshes it.
    states: () => [...queryKeys.vendors.lists(), 'states'] as const,
    details: () => [...queryKeys.vendors.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.vendors.details(), id] as const,
    insuranceExpiringCount: () =>
      [...queryKeys.vendors.all, 'insuranceExpiringCount'] as const,
    emailLog: (id: string, page: number, pageSize: number) =>
      [...queryKeys.vendors.all, id, 'email_log', { page, pageSize }] as const,
  },

  projects: {
    all: ['projects'] as const,
    lists: () => [...queryKeys.projects.all, 'list'] as const,
    list: (filters?: Record<string, unknown>) =>
      filters
        ? ([...queryKeys.projects.lists(), filters] as const)
        : queryKeys.projects.lists(),
    // Under lists() so every project create / update / archive refreshes it.
    states: (archived: boolean) => [...queryKeys.projects.lists(), 'states', { archived }] as const,
    details: () => [...queryKeys.projects.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.projects.details(), id] as const,
  },

  tasks: {
    all: ['tasks'] as const,
    lists: () => [...queryKeys.tasks.all, 'list'] as const,
    list: (filters?: { projectId?: string }) =>
      filters
        ? ([...queryKeys.tasks.lists(), filters] as const)
        : queryKeys.tasks.lists(),
    details: () => [...queryKeys.tasks.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.tasks.details(), id] as const,
  },

  trades: {
    all: ['trades'] as const,
    lists: () => [...queryKeys.trades.all, 'list'] as const,
    list: (filters?: Record<string, unknown>) =>
      filters
        ? ([...queryKeys.trades.lists(), filters] as const)
        : queryKeys.trades.lists(),
  },

  contractSigners: {
    all: ['contract_signers'] as const,
    lists: () => [...queryKeys.contractSigners.all, 'list'] as const,
    list: (filters?: Record<string, unknown>) =>
      filters
        ? ([...queryKeys.contractSigners.lists(), filters] as const)
        : queryKeys.contractSigners.lists(),
  },

  vendorContacts: {
    all: (vendorId: string) => ['vendors', vendorId, 'contacts'] as const,
    list: (vendorId: string) => [...queryKeys.vendorContacts.all(vendorId), 'list'] as const,
  },

  vendorTrades: {
    all: (vendorId: string) => ['vendors', vendorId, 'trades'] as const,
    list: (vendorId: string) => [...queryKeys.vendorTrades.all(vendorId), 'list'] as const,
  },

  bidTemplates: {
    all: ['bid_templates'] as const,
    lists: () => [...queryKeys.bidTemplates.all, 'list'] as const,
    list: (filters?: Record<string, unknown>) =>
      filters
        ? ([...queryKeys.bidTemplates.lists(), filters] as const)
        : queryKeys.bidTemplates.lists(),
    details: () => [...queryKeys.bidTemplates.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.bidTemplates.details(), id] as const,
  },

  taskTemplates: {
    all: ['task_templates'] as const,
    lists: () => [...queryKeys.taskTemplates.all, 'list'] as const,
    list: (filters?: Record<string, unknown>) =>
      filters
        ? ([...queryKeys.taskTemplates.lists(), filters] as const)
        : queryKeys.taskTemplates.lists(),
    details: () => [...queryKeys.taskTemplates.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.taskTemplates.details(), id] as const,
  },

  bidPackages: {
    all: ['bid_packages'] as const,
    lists: () => [...queryKeys.bidPackages.all, 'list'] as const,
    list: (filters?: Record<string, unknown>) =>
      filters
        ? ([...queryKeys.bidPackages.lists(), filters] as const)
        : queryKeys.bidPackages.lists(),
    details: () => [...queryKeys.bidPackages.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.bidPackages.details(), id] as const,
    forTask: (taskId: string) => [...queryKeys.bidPackages.all, 'task', taskId] as const,
    scores: (id: string) =>
      [...queryKeys.bidPackages.detail(id), 'scores'] as const,
  },

  qualifiedVendors: {
    all: (taskId: string) => ['qualified_vendors', taskId] as const,
  },

  projectDocuments: {
    all: (projectId: string) => ['projects', projectId, 'documents'] as const,
  },

  bidInvitations: {
    emailLog: (bidPackageId: string, page: number, pageSize: number) =>
      ['bid_packages', bidPackageId, 'email_log', { page, pageSize }] as const,
  },

  bidSubmissions: {
    all: ['bid_submissions'] as const,
    lists: () => [...queryKeys.bidSubmissions.all, 'list'] as const,
    list: (filters?: { taskId?: string; bidPackageId?: string }) =>
      filters
        ? ([...queryKeys.bidSubmissions.lists(), filters] as const)
        : queryKeys.bidSubmissions.lists(),
    details: () => [...queryKeys.bidSubmissions.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.bidSubmissions.details(), id] as const,
  },

  bidRevisionRequests: {
    all: ['bid_revision_requests'] as const,
    list: (bidPackageId: string) =>
      [...queryKeys.bidRevisionRequests.all, 'list', bidPackageId] as const,
  },

  awards: {
    all: ['awards'] as const,
    lists: () => [...queryKeys.awards.all, 'list'] as const,
    list: (filters?: { taskId?: string }) =>
      filters
        ? ([...queryKeys.awards.lists(), filters] as const)
        : queryKeys.awards.lists(),
    details: () => [...queryKeys.awards.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.awards.details(), id] as const,
    validation: (bidSubmissionId: string) =>
      [...queryKeys.awards.all, 'validation', bidSubmissionId] as const,
  },

  contracts: {
    all: ['contracts'] as const,
    lists: () => [...queryKeys.contracts.all, 'list'] as const,
    list: (filters?: Record<string, unknown>) =>
      filters
        ? ([...queryKeys.contracts.lists(), filters] as const)
        : queryKeys.contracts.lists(),
    details: () => [...queryKeys.contracts.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.contracts.details(), id] as const,
  },

  reviews: {
    all: ['reviews'] as const,
    /** The single review for a contract (or none), read direct via Supabase. */
    forContract: (contractId: string) =>
      [...queryKeys.reviews.all, 'contract', contractId] as const,
  },

  milestones: {
    all: ['milestones'] as const,
    lists: () => [...queryKeys.milestones.all, 'list'] as const,
    list: (filters?: { contractId?: string; taskId?: string }) =>
      filters
        ? ([...queryKeys.milestones.lists(), filters] as const)
        : queryKeys.milestones.lists(),
    details: () => [...queryKeys.milestones.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.milestones.details(), id] as const,
    events: (id: string) => [...queryKeys.milestones.detail(id), 'events'] as const,
    overview: (filters?: Record<string, unknown>) =>
      filters
        ? ([...queryKeys.milestones.all, 'overview', filters] as const)
        : ([...queryKeys.milestones.all, 'overview'] as const),
  },

  notifications: {
    all: ['notifications'] as const,
    lists: () => [...queryKeys.notifications.all, 'list'] as const,
    list: (filters?: { unreadOnly?: boolean; limit?: number }) =>
      filters
        ? ([...queryKeys.notifications.lists(), filters] as const)
        : queryKeys.notifications.lists(),
    page: (filters: { unreadOnly: boolean; limit: number; offset: number }) =>
      [...queryKeys.notifications.all, 'page', filters] as const,
    unreadCount: () => [...queryKeys.notifications.all, 'unreadCount'] as const,
  },

  // ── Financial module ──────────────────────────────────────────────────
  budgets: {
    all: ['budgets'] as const,
    project: (projectId: string) => [...queryKeys.budgets.all, projectId] as const,
    lines: (projectId: string) => [...queryKeys.budgets.project(projectId), 'lines'] as const,
    summary: (projectId: string) => [...queryKeys.budgets.project(projectId), 'summary'] as const,
    closings: (projectId: string) => [...queryKeys.budgets.project(projectId), 'closings'] as const,
    landDates: (projectId: string) => [...queryKeys.budgets.project(projectId), 'land_dates'] as const,
    // Under project() so every budget write also refreshes the contingency panel.
    contingency: (projectId: string) => [...queryKeys.budgets.project(projectId), 'contingency'] as const,
    contingencyLedger: (projectId: string) => [...queryKeys.budgets.project(projectId), 'contingency_ledger'] as const,
    biddingCheckpoint: (projectId: string) => [...queryKeys.budgets.project(projectId), 'bidding_checkpoint'] as const,
    health: (projectId: string) => [...queryKeys.budgets.project(projectId), 'health'] as const,
  },

  owner: {
    all: ['owner'] as const,
    portfolio: () => [...queryKeys.owner.all, 'portfolio'] as const,
    project: (projectId: string) => [...queryKeys.owner.all, 'project', projectId] as const,
  },

  vendorProgress: {
    all: ['vendor_progress'] as const,
    task: (taskId: string) => [...queryKeys.vendorProgress.all, 'task', taskId] as const,
    project: (projectId: string) => [...queryKeys.vendorProgress.all, 'project', projectId] as const,
    list: (status: string) => [...queryKeys.vendorProgress.all, 'list', status] as const,
    report: (reportId: string) => [...queryKeys.vendorProgress.all, 'report', reportId] as const,
  },

  cashFlow: {
    all: ['cash_flow'] as const,
    project: (projectId: string, group: string) => [...queryKeys.cashFlow.all, 'project', projectId, group] as const,
    portfolio: (params: object) => [...queryKeys.cashFlow.all, 'portfolio', params] as const,
    period: (month: string, projectId?: string) => [...queryKeys.cashFlow.all, 'period', month, projectId ?? ''] as const,
    months: () => [...queryKeys.cashFlow.all, 'months'] as const,
    items: () => [...queryKeys.cashFlow.all, 'items'] as const,
  },

  longTail: {
    all: ['long_tail'] as const,
    project: (projectId: string) => [...queryKeys.longTail.all, 'project', projectId] as const,
    escrow: (id: string) => [...queryKeys.longTail.all, 'escrow', id] as const,
    jurisdictions: () => [...queryKeys.longTail.all, 'jurisdictions'] as const,
  },

  payments: {
    all: ['payment_approvals'] as const,
    list: (filters: object) => [...queryKeys.payments.all, 'list', filters] as const,
    detail: (id: string) => [...queryKeys.payments.all, 'detail', id] as const,
    line: (lineId: string) => [...queryKeys.payments.all, 'line', lineId] as const,
    handoffs: () => [...queryKeys.payments.all, 'handoffs'] as const,
    approvers: () => [...queryKeys.payments.all, 'approvers'] as const,
  },

  financialAlerts: {
    all: ['financial_alerts'] as const,
    list: () => [...queryKeys.financialAlerts.all, 'list'] as const,
    detail: (id: string) => [...queryKeys.financialAlerts.all, 'detail', id] as const,
  },

  variances: {
    all: ['variances'] as const,
    list: (filters: object) => [...queryKeys.variances.all, 'list', filters] as const,
    detail: (id: string) => [...queryKeys.variances.all, 'detail', id] as const,
  },

  contingencySettings: ['financial_settings', 'contingency'] as const,

  budgetTemplates: {
    all: ['budget_templates'] as const,
    default: () => [...queryKeys.budgetTemplates.all, 'default'] as const,
  },

  invoices: {
    all: ['internal_invoices'] as const,
    project: (projectId: string) => [...queryKeys.invoices.all, projectId] as const,
  },

  notes: {
    all: ['project_notes'] as const,
    project: (projectId: string) => [...queryKeys.notes.all, projectId] as const,
  },

  holidays: {
    all: ['holidays'] as const,
    lists: () => [...queryKeys.holidays.all, 'list'] as const,
    list: (year: number) => [...queryKeys.holidays.lists(), { year }] as const,
  },

  dashboard: {
    all: ['dashboard'] as const,
    openTaskCount: () => [...queryKeys.dashboard.all, 'openTaskCount'] as const,
    pendingBidCount: () => [...queryKeys.dashboard.all, 'pendingBidCount'] as const,
    pausedMilestones: (params?: Record<string, unknown>) =>
      params
        ? ([...queryKeys.dashboard.all, 'pausedMilestones', params] as const)
        : ([...queryKeys.dashboard.all, 'pausedMilestones'] as const),
    pausedMilestonesCount: (params?: Record<string, unknown>) =>
      params
        ? ([...queryKeys.dashboard.all, 'pausedMilestonesCount', params] as const)
        : ([...queryKeys.dashboard.all, 'pausedMilestonesCount'] as const),
  },
} as const;
