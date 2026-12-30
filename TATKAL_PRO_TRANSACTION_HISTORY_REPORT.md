# TATKAL PRO — TRANSACTION HISTORY REPORT

## Implementation (`web/src/components/FinancialManagementPanel.tsx`, `web/src/lib/api.ts`)
- **Unified Paid & Received Ledger:** Displays both outgoing (`Paid`) and incoming (`Received`) transactions with `Txn ID` (`TXN-...` or legacy `INV-XXXX`), `Paid By → Received By`, roles, amount, `Cash`/`UPI`/`Other` method, optional UTR/reference, date/time, and status badges.
- **Filters & Pagination:** Date presets (`All`, `Today`, `Yesterday`, `Last 7 Days`, `Last 30 Days`, `Custom Range`), Method (`Cash`, `UPI`, `Other`), Status (`pending`, `completed`, `rejected`, `cancelled`, `reversed`), Account filter, Min/Max amount, search (`TXN`, UTR, username, notes), and 15-row pagination.
- **Actions:** Print receipt (`window.print()`), CSV export, Approve/Reject (`pending`), Reverse (`completed` with mandatory reason + audit trail modal).
