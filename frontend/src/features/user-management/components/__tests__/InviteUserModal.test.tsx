import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '@/test/test-utils';
import { InviteUserModal } from '../InviteUserModal';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import { api } from '@/lib/api';
import { makeApiError } from '@/test/api-error';
const mockPost = vi.mocked(api.post);

describe('InviteUserModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function fillAndSubmit(
    user: ReturnType<typeof userEvent.setup>,
    { email, name }: { email: string; name: string },
  ) {
    await user.type(screen.getByLabelText(/full name/i), name);
    await user.type(screen.getByLabelText(/email/i), email);
    await user.click(screen.getByRole('button', { name: /send invite/i }));
  }

  it('posts email, full_name and role on valid submit', async () => {
    mockPost.mockResolvedValueOnce({ data: { id: 'u-9', email: 'new@bluonx.dev' } });
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithRouter(<InviteUserModal isOpen onClose={onClose} />);

    await fillAndSubmit(user, { email: 'new@bluonx.dev', name: 'New Person' });

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith('/users/invite', {
        email: 'new@bluonx.dev',
        full_name: 'New Person',
        role: 'project_manager',
      });
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('sends financial roles and the external flag only when chosen', async () => {
    mockPost.mockResolvedValueOnce({ data: { id: 'u-9', email: 'fm@bluonx.dev' } });
    const user = userEvent.setup();
    renderWithRouter(<InviteUserModal isOpen onClose={vi.fn()} />);

    await user.type(screen.getByLabelText(/full name/i), 'Field Person');
    await user.type(screen.getByLabelText(/email/i), 'fm@bluonx.dev');
    await user.click(screen.getByLabelText(/^field manager/i));
    await user.click(screen.getByLabelText(/^finance/i));
    await user.click(screen.getByLabelText(/external \/ temporary field manager/i));
    await user.click(screen.getByRole('button', { name: /send invite/i }));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith('/users/invite', {
        email: 'fm@bluonx.dev',
        full_name: 'Field Person',
        role: 'project_manager',
        roles: ['project_manager', 'field_manager', 'finance'],
        is_employee: false,
      });
    });
  });

  it('can invite someone who is only a field manager (Project Manager unticked)', async () => {
    mockPost.mockResolvedValueOnce({ data: { id: 'u-10', email: 'only@bluonx.dev' } });
    const user = userEvent.setup();
    renderWithRouter(<InviteUserModal isOpen onClose={vi.fn()} />);

    await user.type(screen.getByLabelText(/full name/i), 'Only Field');
    await user.type(screen.getByLabelText(/email/i), 'only@bluonx.dev');
    await user.click(screen.getByLabelText(/^project manager/i));
    await user.click(screen.getByLabelText(/^field manager/i));
    await user.click(screen.getByRole('button', { name: /send invite/i }));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith('/users/invite', {
        email: 'only@bluonx.dev',
        full_name: 'Only Field',
        role: 'project_manager',
        roles: ['field_manager'],
      });
    });
  });

  it('blocks an invalid email client-side and never calls the API', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InviteUserModal isOpen onClose={vi.fn()} />);

    await fillAndSubmit(user, { email: 'not-an-email', name: 'Bad Email' });

    expect(await screen.findByText(/valid email/i)).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('surfaces the server 409 detail and keeps the modal open', async () => {
    mockPost.mockRejectedValueOnce(
      makeApiError('A user with this email already exists.', 409, 'CONFLICT'),
    );
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithRouter(<InviteUserModal isOpen onClose={onClose} />);

    await fillAndSubmit(user, { email: 'dupe@bluonx.dev', name: 'Dupe Person' });

    expect(
      await screen.findByText('A user with this email already exists.'),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
