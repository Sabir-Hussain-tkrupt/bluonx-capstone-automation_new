# 20261229_escrow_spent_percent (4.15.0)

**Escrows:** you set a **Spent %** of the protection amount (default 10 %). It
replaces the repairs amount and the city / county standard. For a cash escrow,
**protection − spent** comes back on release.

**HOA:** only the cash posted. All of it is spent; nothing comes back. There is
no release step: sign-off is the end, shown as **Complete**.

The 4.14 "part not returned %" is retired (set to 0).

## Run
1. `001_escrow_spent_percent.sql` (needs 4.14.0 first)
2. `002_verify_escrow_spent_percent.sql`: all 9 rows must say PASS
3. Restart the backend

Existing escrows keep their spent amount (the % is worked out from it).
Existing HOA items become 100 % spent, which moves their cash amount onto the
spent line (from contingency on baselined budgets).
