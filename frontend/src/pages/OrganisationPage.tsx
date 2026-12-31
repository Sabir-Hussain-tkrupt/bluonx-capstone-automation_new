import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Table, type Column } from '@/components/ui';
import { RoleBadge } from '@/components/ui/RoleBadge';
import { useToast } from '@/components/ui/Toast';
import { API_ENDPOINTS } from '@/constants/api';
import { ROUTES } from '@/constants/routes';
import { api, errorMessage } from '@/lib/api';
import { formatMoney } from '@/features/budgets/utils/money';
import { useUpdateHealthSetup } from '@/features/financial-health/hooks/useFinancialHealth';
import { useApproverSettings } from '@/features/payments/hooks/usePayments';
import type { ApproverSettings } from '@/features/payments/types';
import { ApprovalSettingsModal } from '@/features/user-management/components/ApprovalSettingsModal';
import { FinancialRolesModal } from '@/features/user-management/components/FinancialRolesModal';
import type { UserAdminResponse } from '@/features/user-management/types';

interface Assignment {
  id: string;
  name: string;
  status: string;
  manager_id: string | null;
  field_manager_id: string | null;
  business_entity: 'bluonx' | 'capstone' | null;
}

const ENTITY: Record<string, string> = { bluonx: 'Blu OnX', capstone: 'Capstone' };
const ASSIGNMENTS_KEY = ['org', 'project-assignments'] as const;

/** The roles modal and approval modal take a user row; build one from the approver list. */
function asUser(p: ApproverSettings): UserAdminResponse {
  return {
    id: p.id,
    full_name: p.name,
    role: p.roles.includes('admin') ? 'admin' : 'project_manager',
    roles: p.roles,
    is_employee: p.is_employee,
  } as UserAdminResponse;
}

/**
 * Settings → Organisation (Phase 10 · Task 10.2). Admin only (route guard; the
 * API checks it too). Roles (more than one per person), employee / external,
 * reports-to manager, backup approver and approval limit per person; who
 * manages each project and its business entity; and where the notification
 * recipients live.
 */
export function OrganisationPage() {
  const people = useApproverSettings();
  const assignments = useQuery({
    queryKey: ASSIGNMENTS_KEY,
    queryFn: async () => (await api.get<Assignment[]>(API_ENDPOINTS.ORG_PROJECT_ASSIGNMENTS)).data,
  });
  const [roles, setRoles] = useState<ApproverSettings | null>(null);
  const [approvals, setApprovals] = useState<ApproverSettings | null>(null);
  const [project, setProject] = useState<Assignment | null>(null);

  const byId = useMemo(() => new Map((people.data ?? []).map((p) => [p.id, p])), [people.data]);
  const name = (id: string | null) => (id ? byId.get(id)?.name ?? 'Unknown' : '—');

  const peopleColumns: Column<ApproverSettings>[] = [
    { id: 'name', header: 'Name', accessor: (p) => (p.is_active ? p.name : `${p.name} (inactive)`) },
    {
      id: 'roles',
      header: 'Roles',
      accessor: (p) => (
        <div className="flex flex-wrap gap-1">
          {p.roles.map((r) => (
            <RoleBadge key={r} role={r} />
          ))}
        </div>
      ),
    },
    {
      id: 'type',
      header: 'Type',
      accessor: (p) => (p.is_employee ? 'Employee' : <RoleBadge role="external" label="External" />),
    },
    { id: 'reports_to', header: 'Reports to', accessor: (p) => name(p.reports_to) },
    { id: 'backup', header: 'Backup approver', accessor: (p) => name(p.backup_approver_id) },
    { id: 'limit', header: 'Approval limit', align: 'right', accessor: (p) => (p.approval_limit == null ? 'Default' : formatMoney(p.approval_limit)) },
    {
      id: 'actions',
      header: '',
      align: 'right',
      accessor: (p) => (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setRoles(p)}>Roles</Button>
          <Button size="sm" variant="ghost" onClick={() => setApprovals(p)}>Approvals</Button>
        </div>
      ),
    },
  ];

  const projectColumns: Column<Assignment>[] = [
    { id: 'name', header: 'Project', accessor: 'name' },
    { id: 'status', header: 'Status', accessor: (a) => a.status.replace(/_/g, ' ') },
    { id: 'manager', header: 'Manager', accessor: (a) => name(a.manager_id) },
    { id: 'field', header: 'Field manager', accessor: (a) => name(a.field_manager_id) },
    { id: 'entity', header: 'Business entity', accessor: (a) => (a.business_entity ? ENTITY[a.business_entity] : 'Not set') },
    {
      id: 'edit',
      header: '',
      align: 'right',
      accessor: (a) => (
        <Button size="sm" variant="ghost" leftIcon={<Pencil className="h-4 w-4" />} onClick={() => setProject(a)}>
          Edit
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-secondary-900">Organisation</h1>
        <p className="mt-1 text-sm text-secondary-500">
          Who holds which role, who reports to whom, backup approvers and approval limits, and who runs each project.
          Approvals route up this chain.
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-secondary-900">People</h2>
        {people.isError ? (
          <Alert variant="danger" title="Could not load people">{errorMessage(people.error, 'Please try again.')}</Alert>
        ) : (
          <Table columns={peopleColumns} data={people.data ?? []} keyExtractor={(p) => p.id} isLoading={people.isLoading} />
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-secondary-900">Project assignments</h2>
        {assignments.isError ? (
          <Alert variant="danger" title="Could not load projects">{errorMessage(assignments.error, 'Please try again.')}</Alert>
        ) : (
          <Table columns={projectColumns} data={assignments.data ?? []} keyExtractor={(a) => a.id} isLoading={assignments.isLoading} />
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold text-secondary-900">Notification recipients</h2>
        <p className="text-sm text-secondary-600">
          The finance, land team, owner summary and alert email lists are set in{' '}
          <Link to={ROUTES.SETTINGS_FINANCIAL} className="font-medium text-primary-600 hover:underline">
            Settings → Financial Settings
          </Link>
          .
        </p>
      </section>

      <FinancialRolesModal user={roles ? asUser(roles) : null} onClose={() => setRoles(null)} />
      {approvals && <ApprovalSettingsModal user={asUser(approvals)} onClose={() => setApprovals(null)} />}
      {project && <AssignmentModal project={project} people={people.data ?? []} onClose={() => setProject(null)} />}
    </div>
  );
}

function AssignmentModal({ project, people, onClose }: { project: Assignment; people: ApproverSettings[]; onClose: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const update = useUpdateHealthSetup(project.id);
  const [manager, setManager] = useState(project.manager_id ?? '');
  const [field, setField] = useState(project.field_manager_id ?? '');
  const [entity, setEntity] = useState<string>(project.business_entity ?? '');
  const [error, setError] = useState<string>();

  const options = (roles: string[], current: string | null) => [
    { value: '', label: 'Nobody' },
    ...people
      .filter((p) => p.id === current || (p.is_active && p.roles.some((r) => roles.includes(r))))
      .map((p) => ({ value: p.id, label: p.name })),
  ];

  const save = () => {
    setError(undefined);
    update.mutate(
      {
        manager_id: manager || null,
        field_manager_id: field || null,
        ...(entity ? { business_entity: entity as 'bluonx' | 'capstone' } : {}),
      },
      {
        onSuccess: () => {
          void queryClient.invalidateQueries({ queryKey: ASSIGNMENTS_KEY });
          toast({ variant: 'success', title: 'Saved', message: `${project.name} was updated.` });
          onClose();
        },
        onError: (e) => setError(errorMessage(e, 'Could not save. Please try again.')),
      },
    );
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`Assignments: ${project.name}`}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={update.isPending}>Cancel</Button>
          <Button onClick={save} isLoading={update.isPending}>Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert variant="danger" title="Could not save">{error}</Alert>}
        <FormField label="Manager" htmlFor="org-manager" hint="Project manager, executive or admin. Gets the project's alerts and second approvals.">
          <Select id="org-manager" options={options(['project_manager', 'executive', 'admin'], project.manager_id)} value={manager} onChange={(e) => setManager(e.target.value)} />
        </FormField>
        <FormField label="Field manager" htmlFor="org-field" hint="Confirms work in the field and gives the first approval.">
          <Select id="org-field" options={options(['field_manager'], project.field_manager_id)} value={field} onChange={(e) => setField(e.target.value)} />
        </FormField>
        <FormField label="Business entity" htmlFor="org-entity">
          <Select
            id="org-entity"
            options={[{ value: '', label: 'Not set' }, { value: 'bluonx', label: 'Blu OnX' }, { value: 'capstone', label: 'Capstone' }]}
            value={entity}
            onChange={(e) => setEntity(e.target.value)}
          />
        </FormField>
      </div>
    </Modal>
  );
}
