# TATKAL PRO — SECURITY AND RLS AUDIT

## RLS & Authorization Controls
- **No Existing RLS Weakened:** `profiles`, `quota_accounts`, `license_keys`, `payment_settlements`, and `system_audit_logs` policies remain untouched.
- **New Migration RLS (`202612300001`):** `financial_transactions`, `financial_audit_logs`, and `collection_followups` have `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT SELECT TO authenticated; ENABLE ROW LEVEL SECURITY` with `current_user_is_active()` + `can_access_user(...)` checks.
- **Role & Immutability Guards:** Sellers can only submit `pending` payments (`paid_by = auth.uid()`). Completed payments cannot be edited/deleted; corrections require `reverse_financial_transaction` with mandatory reason + audit log.
- **Login & Auth Preserved:** Username + password auth (`AuthContext.tsx`) and desktop license verification (`license-gate.js`, `license-api.js`) are 100% unchanged.
