# TATKAL PRO — DATABASE MIGRATION REPORT

## Migration File
`supabase/migrations/202612300001_tatkal_pro_financial_ledger.sql`

## Status: **Created in Repo — Pending Manual Apply on Live Supabase**
- `supabase_mcp` `apply_migration` returned `{"status":"declined","message":"Migration was declined."}`.
- Zero live tables or RPCs were altered during this run; existing `payment_settlements` (15 rows) and `quota_accounts` (37 rows) remain 100% untouched.
- Once you apply `202612300001_tatkal_pro_financial_ledger.sql` via Supabase SQL Editor or `supabase db push`, the 15 historical `payment_settlements` rows backfill idempotently into `financial_transactions` and all Cash/UPI pending, approval, reversal, and follow-up RPCs go live automatically.
