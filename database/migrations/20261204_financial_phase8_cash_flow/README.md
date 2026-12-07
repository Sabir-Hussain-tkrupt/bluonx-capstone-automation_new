# Migration 20261204: Phase 8 cash flow forecasting (schema v4.9)

Requires Phases 1–7. Run in the Supabase SQL editor. If Supabase warns about RLS, choose **Run without RLS**: the script enables RLS on the new tables itself.

| Order | File | Where |
|---|---|---|
| 1 | `001_cash_flow.sql`: atomic, re-runnable | dev, then prod |
| 2 | `002_verify_cash_flow.sql`: 8 checks, read-only | dev, then prod |
| — | `099_rollback_cash_flow.sql` | dev only (then re-run Phase 7's 001) |

After running it, open each project's **Cash flow** tab once (or make any budget change): the forecast is rebuilt from the lines.
