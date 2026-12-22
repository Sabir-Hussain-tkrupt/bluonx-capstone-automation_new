export const BUCKET_LABELS: Record<string, string> = {
  land: 'Land',
  vertical_construction: 'Vertical construction',
  overhead: 'Overhead',
  deposits: 'Deposits',
  closings: 'Closings',
  reimbursements: 'Reimbursements / credits',
};

/** Bar colours: cash out in blues / amber, cash in in greens. */
export const SERIES = [
  { key: 'out_land', label: 'Land (out)', color: '#2563eb' },
  { key: 'out_vertical_construction', label: 'Vertical construction (out)', color: '#7c3aed' },
  { key: 'out_overhead', label: 'Overhead (out)', color: '#f59e0b' },
  { key: 'in_deposits', label: 'Deposits (in)', color: '#16a34a' },
  { key: 'in_closings', label: 'Closings (in)', color: '#059669' },
  { key: 'in_reimbursements', label: 'Reimbursements / credits (in)', color: '#0d9488' },
  { key: 'in_land', label: 'Escrow returned (in)', color: '#84cc16' },
] as const;

export const ITEM_TYPES = [
  { value: 'overhead', label: 'Overhead (salaries, insurance)', direction: 'out', bucket: 'overhead' },
  { value: 'vertical_construction', label: 'Vertical construction (home building)', direction: 'out', bucket: 'vertical_construction' },
  { value: 'deposit', label: 'Customer deposits', direction: 'in', bucket: 'deposits' },
  { value: 'closing', label: 'Closings', direction: 'in', bucket: 'closings' },
  { value: 'reimbursement', label: 'Reimbursements / credits (impact fee credits, TIF / CID / NID)', direction: 'in', bucket: 'reimbursements' },
  { value: 'other', label: 'Other', direction: 'out', bucket: 'overhead' },
] as const;

export const GROUPS = [
  { value: 'month', label: 'Month' },
  { value: 'quarter', label: 'Quarter' },
  { value: 'year', label: 'Year' },
];
