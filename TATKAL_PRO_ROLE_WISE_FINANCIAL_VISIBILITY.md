# TATKAL PRO — ROLE-WISE FINANCIAL VISIBILITY

## Role Isolation Across All 5 Portals
- **Owner (`OwnerDashboard.tsx` → `/owner`):** Platform-wide transactions, pending payments, user-wise dues, aging, follow-ups, and direct Owner-created Seller records.
- **Admin (`AdminDashboard.tsx` → `BranchDashboardView.tsx` → `/admin`):** Own + authorized downline (`Master → Super Seller → Seller`) transactions, dues, and Cash/UPI recording.
- **Master (`MasterDashboard.tsx` → `BranchDashboardView.tsx` → `/master`):** Own + authorized `Super Seller → Seller` transactions and dues.
- **Super Seller (`SuperSellerDashboard.tsx` → `BranchDashboardView.tsx` → `/super-seller`):** Own + assigned `Seller` transactions, dues, and Cash/UPI recording.
- **Seller (`SellerDashboard.tsx` → `/seller`):** Own sales summary, own pending due/wallet credit, and own payment history (`Paid` / `Received`). Cannot view other Sellers' private ledgers.
