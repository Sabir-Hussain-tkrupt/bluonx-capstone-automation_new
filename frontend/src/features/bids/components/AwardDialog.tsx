import { useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Alert';
import { Skeleton } from '@/components/ui/Skeleton';
import { FormField } from '@/components/ui/FormField';
import { TextInput } from '@/components/ui/TextInput';
import { Select } from '@/components/ui/Select';
import { useAwardValidation } from '@/features/bids/hooks/useAwardValidation';
import { useActiveContractSigners } from '@/features/contract-signers';
import { cn } from '@/utils/cn';
import type { PreAwardCheck, PreAwardSeverity } from '@/features/bids/types';

const JUSTIFICATION_MAX = 2000;
const INSTRUCTIONS_MAX = 2000;

export interface AwardDialogProps {
  /** Candidate submission; also drives the lazy validation fetch. Null = closed. */
  bidSubmissionId: string | null;
  vendorName: string;
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (args: {
    has_override: boolean;
    override_justification?: string;
    instructions?: string;
    contract_valid_days?: number;
    work_duration_days?: number;
    billing_method?: 'progress' | 'on_completion';
    retainage_percent?: number;
    payment_terms_days?: number;
    signer_id: string;
  }) => void;
  isSubmitting: boolean;
  serverError?: string | null;
}

/**
 * Task 9.2 award + validation override dialog. Renders the 9.1 validation
 * preview and gates the confirm action client-side (the server re-validates and
 * is the final truth):
 *   - any `block`  → confirm disabled (cannot award), no justification field.
 *   - any `warn`   → required justification; confirm disabled until non-empty.
 *   - all clean    → confirm enabled, no justification field.
 */
export function AwardDialog({
  bidSubmissionId,
  vendorName,
  isOpen,
  onClose,
  onConfirm,
  isSubmitting,
  serverError,
}: AwardDialogProps) {
  const { data: result, isLoading, error } = useAwardValidation(
    isOpen ? bidSubmissionId : null,
  );
  // Fresh per submission — the page remounts this dialog via `key`.
  const [justification, setJustification] = useState('');
  const [instructions, setInstructions] = useState('');
  // Contract-term inputs (Task 9.8). Validity defaults to 365 (1-year); duration
  // is optional. Kept as strings so the fields can be cleared/edited freely.
  const [contractValidDays, setContractValidDays] = useState('365');
  const [workDurationDays, setWorkDurationDays] = useState('');
  // Billing terms (Phase B): how the vendor is paid, retainage held, days to pay.
  const [billingMethod, setBillingMethod] = useState<'progress' | 'on_completion'>('progress');
  const [retainagePercent, setRetainagePercent] = useState('10');
  const [paymentTermsDays, setPaymentTermsDays] = useState('30');
  // Which BluOnX signer countersigns. Required; the server re-validates that the
  // chosen id is still an active roster entry.
  const [signerId, setSignerId] = useState('');

  const { data: signers, isLoading: signersLoading } = useActiveContractSigners(isOpen);
  const activeSigners = signers ?? [];
  const noActiveSigners = !signersLoading && activeSigners.length === 0;

  const hasBlocking = result?.has_blocking ?? false;
  const hasWarnings = result?.has_warnings ?? false;
  const justificationMissing = hasWarnings && justification.trim().length === 0;

  // Light validation: validity required; duration optional. Each must be a whole
  // number from 1 to 3650 (10-year cap, mirrors the backend Field bound).
  const MAX_TERM_DAYS = 3650;
  const isValidDays = (s: string) =>
    /^\d+$/.test(s.trim()) && Number(s) > 0 && Number(s) <= MAX_TERM_DAYS;
  const contractValidDaysValid = isValidDays(contractValidDays);
  const workDurationValid =
    workDurationDays.trim() === '' || isValidDays(workDurationDays);
  const retainageValid =
    /^\d+(\.\d{1,2})?$/.test(retainagePercent.trim()) && Number(retainagePercent) <= 100;
  const paymentTermsValid =
    /^\d+$/.test(paymentTermsDays.trim()) && Number(paymentTermsDays) <= 365;
  const termsInvalid =
    !contractValidDaysValid || !workDurationValid || !retainageValid || !paymentTermsValid;

  const confirmDisabled =
    isLoading ||
    !!error ||
    !result ||
    hasBlocking ||
    justificationMissing ||
    termsInvalid ||
    signersLoading ||
    !signerId ||
    isSubmitting;

  const handleConfirm = () => {
    if (confirmDisabled) return;
    onConfirm({
      has_override: hasWarnings,
      override_justification: hasWarnings ? justification.trim() : undefined,
      instructions: instructions.trim() || undefined,
      contract_valid_days: Number(contractValidDays),
      work_duration_days: workDurationDays.trim()
        ? Number(workDurationDays)
        : undefined,
      billing_method: billingMethod,
      retainage_percent: Number(retainagePercent),
      payment_terms_days: Number(paymentTermsDays),
      signer_id: signerId,
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Award: ${vendorName}`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={handleConfirm}
            disabled={confirmDisabled}
            isLoading={isSubmitting}
          >
            Confirm Award
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {serverError && (
          <Alert variant="danger" title="Could not create award">
            {serverError}
          </Alert>
        )}

        {noActiveSigners && (
          <Alert variant="danger" title="No BluOnX signer available">
            No active contract signers are configured. An administrator must add one under
            Settings before a task can be awarded.
          </Alert>
        )}

        {isLoading && (
          <div className="space-y-2">
            <Skeleton height="24px" />
            <Skeleton height="96px" />
          </div>
        )}

        {error && !isLoading && (
          <Alert variant="danger" title="Could not load validation">
            Unable to run pre-award validation. Please try again.
          </Alert>
        )}

        {result && !isLoading && (
          <>
            {hasBlocking ? (
              <Alert variant="danger" title="This vendor cannot be awarded">
                One or more blocking checks failed. Resolve them before awarding.
              </Alert>
            ) : hasWarnings ? (
              <Alert variant="warning" title="Validation warnings">
                Awarding requires a documented justification for the warnings below.
              </Alert>
            ) : (
              <Alert variant="success" title="All checks passed">
                No issues found. You can award this vendor.
              </Alert>
            )}

            <ul className="space-y-2">
              {result.checks.map((check) => (
                <CheckRow key={check.check} check={check} />
              ))}
            </ul>

            {hasWarnings && !hasBlocking && (
              <FormField
                label="Override justification"
                htmlFor="award-justification"
                required
                hint="Explain why you're proceeding past the warnings. Stored on the award for audit."
              >
                <textarea
                  id="award-justification"
                  rows={4}
                  maxLength={JUSTIFICATION_MAX}
                  value={justification}
                  onChange={(e) => setJustification(e.target.value)}
                  className={cn(
                    'w-full rounded-lg border bg-white px-3 py-2 text-sm transition-colors',
                    'focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 focus:outline-none',
                    'placeholder:text-secondary-400 border-secondary-300',
                  )}
                  placeholder="e.g. Vendor's insurance renewal is in progress; certificate expected before mobilization."
                />
                <p className="text-right text-xs text-secondary-400">
                  {justification.length}/{JUSTIFICATION_MAX}
                </p>
              </FormField>
            )}

            {!hasBlocking && !noActiveSigners && (
              <FormField
                label="BluOnX signer"
                htmlFor="award-signer"
                required
                hint="Signs the contract first (before the vendor) and is named on the contract PDF. Managed under Settings."
              >
                <Select
                  id="award-signer"
                  value={signerId}
                  onChange={(e) => setSignerId(e.target.value)}
                  disabled={signersLoading}
                  placeholder="Select a signer"
                  options={activeSigners.map((s) => ({
                    value: s.id,
                    label: s.title ? `${s.full_name} (${s.title})` : s.full_name,
                  }))}
                />
              </FormField>
            )}

            {!hasBlocking && (
              <FormField
                label="Instructions (optional)"
                htmlFor="award-instructions"
                hint="PM guidance for the vendor (mobilization, site access, etc.). Included in the notification email only."
              >
                <textarea
                  id="award-instructions"
                  rows={4}
                  maxLength={INSTRUCTIONS_MAX}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  className={cn(
                    'w-full rounded-lg border bg-white px-3 py-2 text-sm transition-colors',
                    'focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 focus:outline-none',
                    'placeholder:text-secondary-400 border-secondary-300',
                  )}
                  placeholder="e.g. Mobilize the week of July 1; check in with the site super at the north gate."
                />
                <p className="text-right text-xs text-secondary-400">
                  {instructions.length}/{INSTRUCTIONS_MAX}
                </p>
              </FormField>
            )}

            {!hasBlocking && (
              <div className="space-y-3 rounded-lg border border-secondary-200 bg-secondary-50/60 p-4">
                <div>
                  <h3 className="text-sm font-semibold text-secondary-900">
                    Contract terms
                  </h3>
                  <p className="text-xs text-secondary-500">
                    These appear in the signed contract.
                  </p>
                </div>
                <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
                  {/* Helper text sits BELOW the input so the two inputs stay
                      vertically aligned regardless of description length. */}
                  <FormField
                    label="Contract validity (days)"
                    htmlFor="award-contract-valid-days"
                    error={
                      !contractValidDaysValid
                        ? `Enter a whole number from 1 to ${MAX_TERM_DAYS}.`
                        : undefined
                    }
                  >
                    <TextInput
                      id="award-contract-valid-days"
                      type="number"
                      min="1"
                      max={MAX_TERM_DAYS}
                      value={contractValidDays}
                      onChange={(e) => setContractValidDays(e.target.value)}
                      error={!contractValidDaysValid}
                    />
                    <p className="text-xs text-secondary-500">
                      How long the contract stays valid. Defaults to 365 (1 year).
                    </p>
                  </FormField>
                  <FormField
                    label="Work duration (days, optional)"
                    htmlFor="award-work-duration-days"
                    error={
                      !workDurationValid
                        ? `Enter a whole number from 1 to ${MAX_TERM_DAYS}.`
                        : undefined
                    }
                  >
                    <TextInput
                      id="award-work-duration-days"
                      type="number"
                      min="1"
                      max={MAX_TERM_DAYS}
                      value={workDurationDays}
                      onChange={(e) => setWorkDurationDays(e.target.value)}
                      error={!workDurationValid}
                    />
                    <p className="text-xs text-secondary-500">
                      Estimated time the work takes. Sets the scheduled work
                      completion date (start + duration). Leave blank if unknown.
                    </p>
                  </FormField>
                  <FormField label="Billing" htmlFor="award-billing-method">
                    <Select
                      id="award-billing-method"
                      value={billingMethod}
                      onChange={(e) => setBillingMethod(e.target.value as 'progress' | 'on_completion')}
                      options={[
                        { value: 'progress', label: 'Progress billing (by % complete)' },
                        { value: 'on_completion', label: 'Paid on completion' },
                      ]}
                    />
                    <p className="text-xs text-secondary-500">
                      Progress billing lets the vendor invoice as the work is agreed done.
                    </p>
                  </FormField>
                  <FormField
                    label="Retainage (%)"
                    htmlFor="award-retainage"
                    error={!retainageValid ? 'Enter a % from 0 to 100.' : undefined}
                  >
                    <TextInput
                      id="award-retainage"
                      inputMode="decimal"
                      value={retainagePercent}
                      onChange={(e) => setRetainagePercent(e.target.value)}
                      error={!retainageValid}
                    />
                    <p className="text-xs text-secondary-500">
                      Held back from each payment and released when the work is done.
                    </p>
                  </FormField>
                  <FormField
                    label="Payment terms (days)"
                    htmlFor="award-payment-terms"
                    error={!paymentTermsValid ? 'Enter a whole number from 0 to 365.' : undefined}
                  >
                    <TextInput
                      id="award-payment-terms"
                      type="number"
                      min="0"
                      max={365}
                      value={paymentTermsDays}
                      onChange={(e) => setPaymentTermsDays(e.target.value)}
                      error={!paymentTermsValid}
                    />
                  </FormField>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

const SEVERITY_STYLES: Record<
  PreAwardSeverity,
  { dot: string; label: string; labelText: string }
> = {
  block: { dot: 'bg-danger-500', label: 'text-danger-700', labelText: 'Block' },
  warn: { dot: 'bg-warning-500', label: 'text-warning-700', labelText: 'Warning' },
  pass: { dot: 'bg-success-500', label: 'text-secondary-500', labelText: 'Pass' },
  skipped: { dot: 'bg-secondary-300', label: 'text-secondary-400', labelText: 'Skipped' },
};

function CheckRow({ check }: { check: PreAwardCheck }) {
  const s = SEVERITY_STYLES[check.severity];
  const muted = check.severity === 'pass' || check.severity === 'skipped';
  return (
    <li
      className={cn(
        'flex items-start gap-3 rounded-lg border px-3 py-2 text-sm',
        check.severity === 'block' && 'border-danger-100 bg-danger-50/60',
        check.severity === 'warn' && 'border-warning-100 bg-warning-50/60',
        muted && 'border-secondary-200 bg-white',
      )}
    >
      <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', s.dot)} aria-hidden />
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-medium text-secondary-900">
            {formatCheckName(check.check)}
          </span>
          <span className={cn('text-xs font-semibold uppercase tracking-wide', s.label)}>
            {s.labelText}
          </span>
        </div>
        <p className={cn('mt-0.5', muted ? 'text-secondary-500' : 'text-secondary-700')}>
          {check.message}
        </p>
      </div>
    </li>
  );
}

function formatCheckName(check: string): string {
  return check
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}
