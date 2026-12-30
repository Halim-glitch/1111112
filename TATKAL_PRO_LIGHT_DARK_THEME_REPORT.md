# TATKAL PRO — LIGHT & DARK THEME REPORT

## Implementation (`ThemeContext.tsx`, `DashboardShell.tsx`, `index.css`)
- **Supported Modes:** `light` (default), `dark` (slate `#0f172a` / `#1e293b` surfaces, never flat `#000`), and `system` (listens to `prefers-color-scheme: dark` via `matchMedia`).
- **Persistence:** Client-side `localStorage` key `tatkal_ui_theme_v1` (zero database writes, zero auth impact).
- **Adapted Surfaces:** `.dashboard-colorful`, `.dash-sidebar`, `.glass-card`, `.stat-tile`, `.modal-box`, `.owner-role-card`, `.dash-nav-btn`, `.input-field`, `.data-table`, and `.btn-secondary`.
- **Verification:** Typechecked & bundled cleanly (`tsc --noEmit && vite build`). Interactive live toggle QA across all 5 role portals can be verified directly in the header of `https://humera-pro.vercel.app/`.
