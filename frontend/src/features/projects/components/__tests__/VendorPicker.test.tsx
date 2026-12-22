import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEventBase from '@testing-library/user-event';
import { VendorPicker } from '../VendorPicker';

const userEvent = userEventBase.setup({ delay: null });

vi.mock('@/features/projects/hooks/useDocumentShares', () => ({
  useShareRecipients: () => ({
    isLoading: false,
    isError: false,
    data: Array.from({ length: 12 }, (_, i) => ({
      id: `v${i}`, company_name: `Acme ${i}`, city: i === 0 ? 'Denver' : 'Boise', state: 'CO',
      trades: i === 3 ? ['SWPPP'] : [],
      contacts: i === 5 ? [] : [{ id: `c${i}`, full_name: `Al ${i}`, email: `al${i}@acme.com`, title: null, is_primary: true }],
    })),
  }),
}));

describe('VendorPicker', () => {
  it('lists every vendor without typing and shows no contacts', () => {
    render(<VendorPicker selected={[]} onChange={() => {}} />);
    expect(screen.getByText('Showing 12 of 12 active vendors.')).toBeInTheDocument();
    expect(screen.queryByText('Al 0')).not.toBeInTheDocument();
  });

  it('searches by company, city and trade', async () => {
    render(<VendorPicker selected={[]} onChange={() => {}} />);
    const box = screen.getByLabelText('Search vendors');
    await userEvent.type(box, 'swppp');
    expect(screen.getByText('Showing 1 of 12 active vendors.')).toBeInTheDocument();
    await userEvent.clear(box);
    await userEvent.type(box, 'denver');
    expect(screen.getByText('Acme 0')).toBeInTheDocument();
    expect(screen.getByText('Showing 1 of 12 active vendors.')).toBeInTheDocument();
  });

  it('ticks a company; a company without an email cannot be ticked', async () => {
    const onChange = vi.fn();
    render(<VendorPicker selected={[]} onChange={onChange} />);
    await userEvent.click(screen.getByRole('checkbox', { name: /Acme 2/ }));
    expect(onChange).toHaveBeenCalledWith(['v2']);
    expect(screen.getByRole('checkbox', { name: /Acme 5/ })).toBeDisabled();
  });
});
