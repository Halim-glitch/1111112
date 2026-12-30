# TATKAL PRO — COMPLETE PAYMENT SYSTEM AUDIT

## 1. Existing Payment & Due Architecture (`supabase/migrations/202612170002`, `202612170004`, `BillingSettlementModal.tsx`)
1. **Funding & Quota Chain:** `quota_accounts` tracks `quota_limit`, `consumed`, `allocated_out`, `initial_balance`, `total_paid`, and `rate_per_key`.
2. **Due Formula (`get_user_billing_summary`):** Computes `gross_usage_amount` from billable keys × `rate_per_key`, subtracts `initial_balance + total_paid`, yielding `due_amount` and `wallet_credit_remaining`.
3. **Existing Settlement Table (`payment_settlements`):** 15 live rows storing `user_id`, `recorded_by`, `amount_paid`, `rate_applied`, `keys_credited`, `previous_due_amount`, `notes`, `created_at`.
4. **Identified Gaps:** No explicit `paid_by` / `received_by` / `payment_method` (`Cash` / `UPI` / `Other`) / `reference_utr` / `status` (`pending`, `completed`, `rejected`, `cancelled`, `reversed`) / `txn_code` / reversal audit trail / due aging / follow-up notes.
5. **No QR / Payment Gateway in Portal:** Per Phase 2 rules, zero QR codes, zero UPI intents, and zero online payment gateways were added to the web portal.
