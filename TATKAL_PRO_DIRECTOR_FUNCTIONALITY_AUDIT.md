# TATKAL PRO — DIRECTOR FUNCTIONALITY AUDIT

## Source-Code Search Findings
- Searched `c:\Users\HUMERA\Downloads\SOF\web\src\` and `c:\Users\HUMERA\Downloads\SOF\supabase\` for `\bdirector\b`, `director sir`, and `super_admin`.
- **Result:** Zero matches.
- **Defined Roles (`web/src/lib/types.ts:1` & `supabase/functions/provision-downline-user/index.ts:5-10`):**
  `AppRole = 'owner' | 'admin' | 'master' | 'super_seller' | 'seller'`.

## Root Cause & Status Classification
- **Blocked by existing architecture / Not implemented:** No `Director` / `Director Sir` role, route, Edge Function, database enum, or UI button exists in the Tatkal Pro repository (`SOF`).
- Per strict project protection rules (do not invent backend roles, alter database schemas, or create fake workflows), no synthetic `Director` role was fabricated. If `Director` belongs to a separate deployment or needs a dedicated backend migration/role in `profiles.role`, that requires explicit backend schema approval.
