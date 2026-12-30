# TATKAL PRO — FINANCIAL LEDGER DATABASE REPORT

## Migration Designed: `supabase/migrations/202612300001_tatkal_pro_financial_ledger.sql`
- **Tables Defined:**
  1. `public.financial_transactions` (`txn_code`, `paid_by`, `received_by`, `sender_role`, `receiver_role`, `amount`, `payment_method` IN `('Cash','UPI','Other')`, `reference_utr`, `notes`, `status` IN `('pending','completed','rejected','cancelled','reversed')`, `txn_type`, `reversed_tx_id`, `idempotency_key`, `legacy_settlement_id`, `payment_date`, `payment_time`).
  2. `public.financial_audit_logs` (`transaction_id`, `action`, `changed_by`, `reason`, `old_value`, `new_value`).
  3. `public.collection_followups` (`account_id`, `created_by`, `follow_up_note`, `next_follow_up_date`).
- **Atomic RPCs:** `record_financial_transaction`, `update_financial_transaction_status`, `reverse_financial_transaction`, `save_collection_followup`.
- **Live DB Status (Honest Reporting):** `apply_migration` on live project `cynzyddafxgwhezmviog` was **declined** at execution time. Therefore, `web/src/lib/api.ts` runs in **backward-compatible mode** reading/recording via `payment_settlements` and `record_user_payment` today, and will automatically activate `financial_transactions` / `financial_audit_logs` / `collection_followups` as soon as you apply `202612300001_tatkal_pro_financial_ledger.sql` in Supabase.
