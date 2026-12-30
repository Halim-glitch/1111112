# TATKAL PRO — DESIGN SYSTEM REPORT

## 7 Coordinated Color Families (`web/src/index.css`)
1. **Royal Blue / Indigo (`.owner-card-indigo`):** Account hierarchy, Owner/Admin/Master/Super Seller controls (`#4f46e5` / `#818cf8`).
2. **Emerald Green (`.owner-card-emerald`):** Collected payments, Today's Sales, active keys (`#059669` / `#34d399`).
3. **Amber / Orange (`.owner-card-amber`):** Pending payments, outstanding dues, attention indicators (`#d97706` / `#fbbf24`).
4. **Purple / Violet (`.owner-card-purple`):** License inventory, published keys, designers (`#7c3aed` / `#c084fc`).
5. **Cyan / Teal (`.owner-card-cyan`):** Quota balances, key rates, activations (`#0891b2` / `#22d3ee`).
6. **Rose / Red (`.owner-card-rose`):** Verification failures, revoked/blocked keys (`#e11d48` / `#fb7185`).
7. **Slate / Neutral (`.owner-card-slate`):** Primary typography (`#0f172a` light / `#f8fafc` dark), secondary labels, borders, and elevated card surfaces.

## Layout & Accessibility
- Desktop (`>= 921px`): `100vh` `.dash-layout` with sticky scrollable `.dash-sidebar` and independently scrollable `.dash-main`.
- Mobile (`<= 920px`): Stacked single-column layout with slide-out navigation drawer.
- `prefers-reduced-motion: reduce` preserved at bottom of `web/src/index.css`.
