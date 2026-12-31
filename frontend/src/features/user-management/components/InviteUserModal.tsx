import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { TextInput } from '@/components/ui/TextInput';
import { Select } from '@/components/ui/Select';
import { Checkbox } from '@/components/ui/Checkbox';
import { FormField } from '@/components/ui/FormField';
import { Alert } from '@/components/ui/Alert';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { FINANCIAL_ROLES } from '@/lib/roles';
import { useInviteUser } from '../hooks/useUserMutations';

const inviteSchema = z.object({
  email: z.string().trim().min(1, 'Email is required').email('Enter a valid email address'),
  full_name: z.string().trim().min(1, 'Full name is required').max(255),
  role: z.enum(['admin', 'project_manager']),
  // Financial module: optional extra roles and the external / temporary flag.
  roles: z.array(z.enum(['project_manager', 'field_manager', 'executive', 'finance'])),
  external: z.boolean(),
});

type InviteFormValues = z.infer<typeof inviteSchema>;

const roleOptions = [
  { value: 'project_manager', label: 'Project Manager' },
  { value: 'admin', label: 'Admin' },
];

/** Roles to send, or undefined for a plain invite (byte-for-byte what it was). */
function inviteRoles(base: InviteFormValues['role'], roles: InviteFormValues['roles']) {
  const extra = base === 'admin' ? roles.filter((r) => r !== 'project_manager') : roles;
  if (base === 'admin') return extra.length ? extra : undefined;
  return extra.length === 1 && extra[0] === 'project_manager' ? undefined : extra;
}

interface InviteUserModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function InviteUserModal({ isOpen, onClose }: InviteUserModalProps) {
  const { toast } = useToast();
  const inviteUser = useInviteUser();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<InviteFormValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: '', full_name: '', role: 'project_manager', roles: ['project_manager'], external: false },
  });

  const resetAndClose = () => {
    reset();
    setSubmitError(null);
    onClose();
  };

  const handleClose = () => {
    if (inviteUser.isPending) return;
    resetAndClose();
  };

  const onSubmit = (data: InviteFormValues) => {
    setSubmitError(null);
    if (data.role !== 'admin' && data.roles.length === 0) {
      setSubmitError('Give the person at least one role.');
      return;
    }
    inviteUser.mutate(
      {
        email: data.email.trim(),
        full_name: data.full_name.trim(),
        role: data.role,
        // A plain project-manager invite is byte-for-byte what it was; any other
        // mix is sent so the server can drop "project manager" (Phase 10).
        ...(inviteRoles(data.role, data.roles) ? { roles: inviteRoles(data.role, data.roles) } : {}),
        ...(data.external ? { is_employee: false } : {}),
      },
      {
        onSuccess: (user) => {
          toast({
            variant: 'success',
            title: 'Invite sent',
            message: `An invite was sent to ${user.email}.`,
          });
          resetAndClose();
        },
        onError: (error: unknown) => {
          // Keep the modal open and surface the server message (e.g. the 409
          // "A user with this email already exists." from Part 2).
          setSubmitError(errorMessage(error, 'Could not send the invite. Please try again.'));
        },
      },
    );
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Invite user"
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={handleClose} disabled={inviteUser.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="invite-user-form" isLoading={inviteUser.isPending}>
            Send invite
          </Button>
        </>
      }
    >
      <form id="invite-user-form" onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {submitError && (
          <Alert variant="danger" title="Could not send invite">
            {submitError}
          </Alert>
        )}

        <FormField label="Full name" htmlFor="invite-full-name" required error={errors.full_name?.message}>
          <TextInput
            id="invite-full-name"
            {...register('full_name')}
            placeholder="e.g. Jordan Rivera"
            error={errors.full_name?.message}
            autoFocus
          />
        </FormField>

        <FormField label="Email" htmlFor="invite-email" required error={errors.email?.message}>
          <TextInput
            id="invite-email"
            {...register('email')}
            type="email"
            placeholder="name@company.com"
            error={errors.email?.message}
          />
        </FormField>

        <FormField
          label="Role"
          htmlFor="invite-role"
          required
          error={errors.role?.message}
          hint="Admins manage users, vendors, and trades. Project managers run the bid process."
        >
          <Select id="invite-role" {...register('role')} options={roleOptions} error={errors.role?.message} />
        </FormField>

        <fieldset>
          <legend className="mb-1 block text-sm font-medium text-secondary-700">Roles</legend>
          <p className="mb-1 text-xs text-secondary-500">
            A person can hold more than one. Untick Project Manager for someone who is only a field manager,
            finance or executive.
          </p>
          {FINANCIAL_ROLES.map((r) => (
            <Checkbox
              key={r.value}
              {...register('roles')}
              value={r.value}
              label={r.label}
              description={r.description}
            />
          ))}
          <Checkbox
            {...register('external')}
            label="External / temporary field manager"
            description="Gets their own login and can confirm work, but can never authorise payment."
          />
        </fieldset>

        <p className="rounded-lg border border-secondary-200 bg-secondary-50 px-3 py-2 text-xs text-secondary-600">
          The user receives an email invite and sets their own password. They appear here as
          &ldquo;pending&rdquo; until they accept.
        </p>
      </form>
    </Modal>
  );
}
