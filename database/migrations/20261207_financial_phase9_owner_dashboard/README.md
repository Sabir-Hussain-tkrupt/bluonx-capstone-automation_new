# Migration 20261207: Phase 9 owner financial dashboard (schema v4.10)

Requires Phases 1–8. Run in the Supabase SQL editor. If Supabase warns about RLS, choose **Run without RLS**: the script enables RLS on the new table itself.

| Order | File | Where |
|---|---|---|
| 1 | `001_owner_dashboard.sql`: atomic, re-runnable | dev, then prod |
| 2 | `002_verify_owner_dashboard.sql`: 6 checks, read-only | dev, then prod |
| — | `099_rollback_owner_dashboard.sql` | dev only |

The health snapshots fill in as projects are recalculated. After running it, click **Refresh** on the Owner dashboard once (or wait for the daily health sweep).
