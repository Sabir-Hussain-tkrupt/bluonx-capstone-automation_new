# Send project documents outside bidding (v4.13.0)

Run in the Supabase SQL editor, in order, after `20261221_financial_v1_1_feedback`:

1. `001_document_shares.sql`: the schema change. It runs in one transaction and is safe to run again.
2. `002_verify_document_shares.sql`: every row must say **PASS** (5 checks).

`099_rollback_document_shares.sql` is for dev only. It deletes the history of sent documents, and links already emailed stop working.

After running it, restart the backend.

## What it adds

| Object | Purpose |
|---|---|
| `document_shares` | One row per recipient (a vendor or any email address): subject, message, link expiry, who sent it, opens and downloads, revoked |
| `document_share_files` | Which project documents each send includes |
| Setting `document_share_link_days` | How long the emailed link works (default 30 days) |
| Email type `document_share` | The email with the download link |

Both tables are backend only. The app reads them through the API, so the link token hashes are never visible to app users.
