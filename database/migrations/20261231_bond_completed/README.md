# 20261231_bond_completed (4.16.0)

A bond puts up no cash, so nothing comes back. Its costs are the premium and
the spent % of the works. After the government sign-off a project manager
clicks **Mark completed** (instead of "Mark released"). Cash escrows and HOA
are unchanged.

## Run
1. `001_bond_completed.sql` (needs 4.15.0 first)
2. `002_verify_bond_completed.sql`: all 6 rows must say PASS
3. Restart the backend

Rollback: none needed for data; to undo, restore the three functions from the
4.15.0 master schema in git and move any `completed` bonds back to `released`.
