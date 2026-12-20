# StockPulse — Offline FMCG Field Sales & Route Ledger

Mobile-first, 100% offline-first Progressive Web App (React 19 + TypeScript + Tailwind v4 + IndexedDB + Google Maps + Workbox PWA) built for a personal **Harris International Uganda** field salesman operating in **UGX**.

## Design System
- **Canvas:** `#F6F8F6` · **Surface / Cards / Modals / Bottom Nav:** `#FFFFFF` · **Borders:** `#E2E7E3`
- **Primary Brand Accent:** Deep Forest Green `#1E4325` (hover `#15301A`) on Soft Mint `#EBF2EC`
- **Typography:** Primary `#161B17` · Secondary `#5E6860` (tabular numbers for UGX amounts)
- **Functional Status:** Caution / Case-Only / Low-Stock / No-Sale `#D97706` on `#FEF3C7`; Error / Out-of-Stock / Credit Alert / Destructive `#DC2626` on `#FEE2E2`
- **Branded Assets:** Optimized transparent-corner logo (`public/logo.png`), favicon, Apple touch icon, and maskable PWA icons.

## Modules

1. **Load-Out (Phase 1):** Verbatim 77-SKU catalog (`Sodas & Sparkling: 15`, `Juices & Water: 17`, `Energy & Malt: 9`, `Biscuits & Sweets: 36`), base-unit conversion (`X Ces, Y Out`), case-only loose-piece locking (`#20`, `#37`, `#58`, `#77`), Lock/Unlock, and Mid-Day Depot Restocks.
2. **Sell (POS) (Phase 2):** Shop-linked or walk-in sales (`Walk-in Shop #1, #2...`), live remaining stock, inline Paid `Ces`/`Out`, automatic **Promo Bonus (Free)** badges, per-item & cart-wide **`+ Manual Bonus`**, Cash/MoMo/Credit/Split checkout, oversell protection across paid + bonuses combined, and Receipts History with void/reversal stock restoration.
3. **Route (Phase 3 — Field Journey Plan & Customer Tracking):**
   - Route selector dropdown (`All Shops`, `Today's Route`, `Pending Only`, `Visited Today`, plus per-zone filtering), `Map View` / `Shop List View` toggle, and `+ Add Shop`.
   - Real **Google Maps** integration (`src/domain/googleMaps.ts`, `RouteMap.tsx`) with **Road / Satellite** toggle, **GPS** center, and **Open in Google Maps**:
     - **Standard Embed (default, zero API key):** loads the official `maps.google.com/maps?...&output=embed` map centered on Kampala or the selected shop, with quick-jump stop pills directly underneath.
     - **Multi-Pin SDK (optional API key):** paste a Google Maps JavaScript API key (via the key icon on the map bar or in `Balance → Data & Day`) to render simultaneous clickable numbered pins (**Green `#1E4325`** Sale, **Amber `#D97706`** No Sale, **Slate Grey `#5E6860`** Pending) and live GPS marker.
     - Displays a clear offline notice when the device has no internet while keeping all shop GPS coordinates stored locally in IndexedDB.
   - **Auto-GPS Add Shop modal** (`navigator.geolocation` + `Pin Current Location` button), contact/phone/zone/landmark fields, and sortable list (Route Order with up/down controls, Nearest First Haversine distance, or Status).
   - **Shop Profile & Assessment Drawer:** tap-to-call phone, Google Maps directions link, Total Orders, Last Visit Date, Top Purchased Items, Unpaid Credit Balance, **`Start Sale`** (pre-selects shop in POS and auto-marks pin Green on checkout), and **`Log Visit (No Sale)`** (1-tap reason selector marking pin Amber).
   - **Daily Route Progress Header** on both Route and Balance screens (`Visited vs. Remaining`, `Strike Rate`, `New Shops Added Today`).
4. **Promos (Phase 2):** Create, edit, duplicate, delete, and toggle `Active`/`Inactive` rules (Same-Item Case, Mixed-Unit, Cross-Product). Pre-loaded once with 3 active defaults (`Rock boom 500ml` 15+1 Ces, `Rockboom silver` 20+1 Ces, `Riham cola` 2 Ces+1 Out).
5. **Balance (Phase 2, 3 & 4):** Route coverage summary, Stock Reconciliation Audit (shortage Red / overage Amber in `Ces/Out` and UGX), Cash & Collections Reconciliation (Cash, MoMo, Credit shops, Bonus stock value), one-tap WhatsApp/SMS **Daily Route Report**, Enterprise Tax/Credit/Thermal settings (`Company TIN`, `VAT 18%`, `Supervisor Override PIN`, `58mm/80mm` width, optional `Sync API URL`), enriched CSV export, and JSON **v1–v4** backup & restore.
6. **Catalog (Phase 1 & 4):** Edit prices/pack multipliers (re-indexing ledger movements safely in base units), configure optional per-tier price overrides (`Retail`, `Key Account`, `Distributor`), and add or remove custom SKUs.
7. **Enterprise Distribution Modules (Phase 4 — IndexedDB v4):**
   - **Offline-First Sync Queue & Background Worker (`src/domain/sync.ts`, `SyncStatusSheet.tsx`):** Every sale, void reversal, payment collection, shop/GPS pin update, visit log, and EFRIS tax event writes locally to IndexedDB with a client-generated UUID and timestamp. Tap the top bar **Online / Offline** pill to inspect queued items, retry failed entries, handle HTTP `409` conflicts, or configure an optional `POST` sync endpoint (`X-Idempotency-Key` header). Leave blank for honest **Local-First Queue Mode**.
   - **Multi-Tier Pricing (`src/domain/pricing.ts`):** `Retail` (`+10%`), `Wholesale` (`1.0×` verbatim 77 Harris SKUs), `Key Account` (`-3%`), and `Distributor` (`-5%`). Selected shop's tier auto-applies inside `Sell (POS)` with unit price & line-total breakdowns. Case-only SKUs strictly retain `Out: 0`.
   - **Credit Risk Governance & Aging Debt (`src/domain/credit.ts`):** Per-shop `Credit Limit`, `Opening Balance`, `Payment Terms (Days)`, and optional `TIN`. FIFO allocation calculates `Current`, `Overdue`, and `0–30d / 31–60d / 61+d` aging buckets across credit sales and `PaymentCollection` repayments. Standard credit checkout blocks overdue or over-limit orders unless switched to Cash/MoMo or unlocked with the **Supervisor Override PIN** (default `2026`).
   - **VAT (18% incl.) & Offline EFRIS Tax Metadata (`src/domain/efris.ts`):** Calculates inclusive 18% Uganda VAT and generates deterministic `OFF-...` tracking tokens & `SP-{dayId}-R{nnn}` local refs marked `Pending URA EFRIS Sync` (never fabricating live URA FDNs).
   - **Unified WhatsApp & Bluetooth ESC/POS Thermal Receipts (`src/domain/receipt.ts`, `src/domain/escpos.ts`, `ReceiptSheet.tsx`):** Opens automatically after completing any sale or collecting a debt payment. Supports **Share via WhatsApp** (`wa.me` with Uganda `256...` phone normalization) and **Thermal Receipt** preview in **58mm (32-col)** / **80mm (48-col)** monospace with Driver/Rep & Shopkeeper signature blocks, chunked Web Bluetooth ESC/POS printing, and `.bin` download fallback for RawBT/Android printers.

## Scripts

```bash
npm run dev        # Vite dev server (0.0.0.0:5173)
npm test           # Vitest unit & fake-indexeddb E2E suite
npm run typecheck  # Strict TypeScript check (tsc --noEmit)
npm run build      # Typecheck + production Vite + Workbox PWA build
npm run preview    # Serve production build (0.0.0.0:4173)
```
