# Phase B — Vendor progress % and invoice requests (v4.11.0)

Run in the Supabase SQL editor, in order:

1. `001_vendor_progress.sql` — schema change (one transaction, safe to re-run).
2. `002_verify_vendor_progress.sql` — every row must say **PASS** (10 checks).

`099_rollback_vendor_progress.sql` is for dev only: it deletes all progress
reports and vendor invoices.

After running: restart the backend. The `vendor-progress` storage bucket is
created by 001 (private). If your project blocks bucket creation from SQL,
create it in the dashboard: name `vendor-progress`, private, 25 MB limit.

Existing contracts get billing method **progress** and keep their retainage
and payment terms. New awards copy the billing terms chosen on the award form.
