import { Lock } from 'lucide-react';
import { formatMoney } from '@/features/budgets/utils/money';
import type { CashPeriod } from '../types';

const TH = 'px-3 py-2 font-medium text-secondary-500';
const TD = 'whitespace-nowrap px-3 py-2 text-right tabular-nums';

/** Periods with cash out by bucket, cash in by bucket and net. */
export function PeriodTable({ periods, onSelect }: { periods: CashPeriod[]; onSelect?: (p: CashPeriod) => void }) {
  const hasEscrowIn = periods.some((p) => Number(p.in.land ?? 0) !== 0);
  return (
    <div className="overflow-x-auto rounded-lg border border-secondary-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-secondary-200 bg-secondary-50">
            <th className={TH}>Period</th>
            <th className={`${TH} text-right`}>Land</th>
            <th className={`${TH} text-right`}>Vertical</th>
            <th className={`${TH} text-right`}>Overhead</th>
            <th className={`${TH} text-right`}>Cash out</th>
            <th className={`${TH} text-right`}>Deposits</th>
            <th className={`${TH} text-right`}>Closings</th>
            <th className={`${TH} text-right`}>Reimb. / credits</th>
            {hasEscrowIn && <th className={`${TH} text-right`}>Escrow back</th>}
            <th className={`${TH} text-right`}>Cash in</th>
            <th className={`${TH} text-right`}>Net</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-secondary-100">
          {periods.map((p) => (
            <tr key={p.period} className={onSelect ? 'cursor-pointer hover:bg-secondary-50' : undefined} onClick={() => onSelect?.(p)}>
              <td className="whitespace-nowrap px-3 py-2 font-medium text-secondary-900">
                {p.label}
                {p.closed && <Lock className="ml-1 inline h-3 w-3 text-secondary-400" aria-label="Closed month" />}
              </td>
              <td className={TD}>{formatMoney(p.out.land)}</td>
              <td className={TD}>{formatMoney(p.out.vertical_construction)}</td>
              <td className={TD}>{formatMoney(p.out.overhead)}</td>
              <td className={`${TD} font-medium text-danger-700`}>{formatMoney(p.total_out)}</td>
              <td className={TD}>{formatMoney(p.in.deposits ?? 0)}</td>
              <td className={TD}>{formatMoney(p.in.closings ?? 0)}</td>
              <td className={TD}>{formatMoney(p.in.reimbursements ?? 0)}</td>
              {hasEscrowIn && <td className={TD}>{formatMoney(p.in.land ?? 0)}</td>}
              <td className={`${TD} font-medium text-success-700`}>{formatMoney(p.total_in)}</td>
              <td className={`${TD} font-semibold ${Number(p.net) < 0 ? 'text-danger-700' : 'text-secondary-900'}`}>{formatMoney(p.net)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
