# Financial permission matrix (Phase 10)

Source of truth: `backend/app/core/permissions.py`. The backend checks every action; buttons in the app only follow it.

* A person holds the roles ticked for them (Settings → Organisation → Roles). More than one is allowed, and Project manager can be removed, so someone can be only a field manager.
* Admin can do everything except the two **executive-only** actions marked *(executive only)*.
* External / temporary people can confirm work but never authorise a payment, and cannot close a month.

| Action | Admin | Project manager | Field manager | Executive | Finance |
|---|---|---|---|---|---|
| See budgets, contingency, payments, cash flow and long-tail figures | ✓ | ✓ | ✓ | ✓ | ✓ |
| Owner dashboard and weekly summary | ✓ |  |  | ✓ | ✓ |
| Financial audit trail and its export | ✓ | ✓ |  | ✓ | ✓ |
| Create, edit, baseline and import budgets (admin) | ✓ |  |  |  |  |
| Change a baselined total budget (through a top-up) *(executive only)* |  |  |  | ✓ |  |
| Ask for a contingency top-up | ✓ | ✓ |  |  |  |
| Approve or reject a contingency top-up *(executive only)* |  |  |  | ✓ |  |
| Mark bidding complete (contingency checkpoint) | ✓ | ✓ |  |  |  |
| Raise or edit a variance | ✓ | ✓ | ✓ |  |  |
| Approve or reject a variance | ✓ | ✓ | ✓ | ✓ |  |
| Request a payment | ✓ | ✓ | ✓ | ✓ | ✓ |
| Confirm or approve a payment (external people may only confirm the work) | ✓ | ✓ | ✓ | ✓ |  |
| Finance hand-offs, exports and resends | ✓ |  |  | ✓ | ✓ |
| Recalculate a project's cash flow | ✓ | ✓ |  | ✓ | ✓ |
| Close an accounting month *(employees only)* | ✓ |  |  | ✓ | ✓ |
| Company-level cash items | ✓ |  |  | ✓ | ✓ |
| Decide date changes and contract terms | ✓ | ✓ |  |  |  |
| Project health setup, alerts, on hold | ✓ | ✓ |  | ✓ |  |
| Set up, post, release, complete or cancel escrows | ✓ | ✓ |  |  |  |
| Record escrow works, inspection, defects | ✓ | ✓ | ✓ |  |  |
| Property taxes, cities and counties, bond renewals | ✓ | ✓ |  |  | ✓ |
| Internal invoices | ✓ | ✓ | ✓ |  | ✓ |
| Request and review vendor progress | ✓ | ✓ | ✓ | ✓ |  |
| Financial settings and recipients (admin) | ✓ |  |  |  |  |
| Users, roles, reporting lines and limits (admin) | ✓ |  |  |  |  |

Payment rules on top of the matrix (database and `payment_rules.py`): the field manager confirms and gives the first approval up to their limit; a manager gives the second approval (two different people); payments over the executive threshold also need an executive; external people can only confirm.
