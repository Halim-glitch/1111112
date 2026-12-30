# TATKAL PRO — SALES AND PAYMENT VISIBILITY REPORT

## Role-Wise Sales & Payment Visibility (Zero Double-Counting, Live Data Only)
- **Owner (`OwnerDashboard.tsx`):**
  - Home Overview: **Today's Sales** (today's `settlements` total + today's keys), **Incoming Payments** (total collected `settlements`), **Pending Payments & Dues** (accounts with `billing.due_amount > 0`).
  - `Invoices & Due Ledger`: Dedicated **Pending Payments** table (`DUE` badge), **User-Wise Dues Ledger** (`PENDING` / `PAID`), **Incoming Payments & Invoices History** (`INV-XXXX`, `PAID` badge), plus Search, Role, Status, and Date Range filters.
- **Admin / Master / Super Seller (`BranchDashboardView.tsx`):**
  - Overview: **My Pending Due / Wallet Credit (₹)**, **Downline Dues Collectible (₹)**, **Downline Gross Sales (₹)**, **Downline Funded (₹)**, **Branch Keys (+Today)**, and per-member billing breakdown in the Direct Children & Tiers tables.
- **Seller (`SellerDashboard.tsx`):**
  - Statistics (`overview`): **Today's Sales & Keys** (+today's generated keys & today's settled ₹), **Total/Draft/Published/Active/Expired/Blocked Keys**, **Total Activations**.
  - Wallet & Dues (`wallet`): **Available Key Balance**, **Applicable Key Rate**, **Wallet Funded (Init + Paid)**, **Pending Due / Wallet Credit Remaining**, and **Payment Settlement Receipts** table.
- **Backend Limitation Noted:** `payment_settlements` stores recorded settlements rather than external payment-gateway `FAILED` transactions, so no fake `FAILED` payment rows are synthesized.
