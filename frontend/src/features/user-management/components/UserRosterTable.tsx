import { useMemo } from 'react';
import { Table, StatusBadge, type Column } from '@/components/ui';
import { RoleBadge } from '@/components/ui/RoleBadge';
import type { UserAdminResponse } from '../types';
import { UserRowActions } from './UserRowActions';

/** Financial roles shown as chips next to the base role. */
const FINANCIAL_ROLE_LABELS: Record<string, string> = {
  field_manager: 'Field Manager',
  executive: 'Executive',
  finance: 'Finance',
};

interface UserRosterTableProps {
  users: UserAdminResponse[];
  isLoading: boolean;
  /** The signed-in admin's id — forwarded to row actions for the G1 self-guard. */
  currentUserId: string | undefined;
  emptyState?: React.ReactNode;
}

export function UserRosterTable({
  users,
  isLoading,
  currentUserId,
  emptyState,
}: UserRosterTableProps) {
  // Resolve invited_by (a UUID) to the inviter's name using the roster itself.
  const nameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) map.set(u.id, u.full_name);
    return map;
  }, [users]);

  const columns: Column<UserAdminResponse>[] = useMemo(
    () => [
      { id: 'full_name', header: 'Name', accessor: 'full_name' },
      { id: 'email', header: 'Email', accessor: 'email' },
      {
        id: 'role',
        header: 'Role',
        accessor: (row) => {
          // Phase 10: the roles held are user_roles; "Project Manager" may have
          // been removed (e.g. only a field manager), so the base label is shown
          // only for admins or when the person still holds it.
          const held = row.roles?.length ? row.roles : [row.role];
          const showBase = row.role === 'admin' || held.includes(row.role);
          const extra = held.filter((r) => r !== row.role && r in FINANCIAL_ROLE_LABELS);
          if (showBase && !extra.length && row.is_employee !== false) return <RoleBadge role={row.role} />;
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              {showBase && <RoleBadge role={row.role} />}
              {extra.map((r) => (
                <RoleBadge key={r} role={r} label={FINANCIAL_ROLE_LABELS[r]} />
              ))}
              {row.is_employee === false && (
                <RoleBadge role="external" label="External" />
              )}
            </div>
          );
        },
      },
      {
        id: 'status',
        header: 'Status',
        accessor: (row) => <StatusBadge status={row.status} minWidth />,
      },
      {
        id: 'invited_by',
        header: 'Invited by',
        accessor: (row) =>
          row.invited_by ? nameById.get(row.invited_by) ?? 'Unknown' : '—',
      },
      {
        id: 'actions',
        header: '',
        align: 'right',
        accessor: (row) => <UserRowActions user={row} currentUserId={currentUserId} />,
      },
    ],
    [nameById, currentUserId],
  );

  return (
    <Table
      // Darker outer edge than the shared default so the list reads as a distinct
      // surface against the page background (matches the vendors/list pages).
      className="border-secondary-400"
      columns={columns}
      data={users}
      keyExtractor={(row) => row.id}
      isLoading={isLoading}
      emptyState={emptyState}
      mobileTitle="full_name"
    />
  );
}
