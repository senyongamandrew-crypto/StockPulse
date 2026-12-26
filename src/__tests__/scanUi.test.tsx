import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CatalogScreen } from '../screens/CatalogScreen';
import { PosScreen } from '../screens/PosScreen';
import { QuickRestockSheet } from '../components/QuickRestockSheet';
import { computeRouteDaySummary } from '../domain/ledger';
import type {
  AppSettings,
  Product,
  RouteDay,
  SaleRecord,
  Shop,
  StockMovement,
} from '../types/domain';

const now = '2026-12-26T06:00:00.000Z';

const product: Product = {
  id: 'sku-custom-scan-1',
  code: 78,
  name: 'Oner Apple 500ml',
  category: 'Juices & Water',
  cesPrice: 12000,
  outPrice: 1200,
  unitsPerCase: 12,
  isUnitsPerCaseCustom: true,
  isBuiltIn: false,
  barcode: '0001234567895',
  packBarcodes: [{ barcode: '4006381333931', label: 'Carton (12 pcs)', units: 12 }],
  createdAt: now,
  updatedAt: now,
};

const movement: StockMovement = {
  id: 'mov-1',
  dayId: '2026-12-26',
  productId: product.id,
  type: 'DEPOT_RESTOCK',
  deltaUnits: 18,
  unitsPerCaseSnapshot: 12,
  cesPriceSnapshot: 12000,
  outPriceSnapshot: 1200,
  valueUgx: 18000,
  stockBeforeUnits: 0,
  stockAfterUnits: 18,
  actorName: 'Andrew',
  timestamp: now,
};

const products = [product];
const movements = [movement];
const summary = computeRouteDaySummary(products, movements);
const activeDay: RouteDay = {
  id: '2026-12-26',
  status: 'locked',
  createdAt: now,
  updatedAt: now,
};
const settings: AppSettings = {
  id: 'primary',
  salesmanName: 'Andrew',
  depotName: 'Harris International Uganda',
  routeLabel: 'Route 01',
  activeDayId: activeDay.id,
  catalogVersion: 1,
  operatorRole: 'owner',
  updatedAt: now,
};
const shops: Shop[] = [];
const sales: SaleRecord[] = [];

describe('Scan UI smoke render (Stock Control + Till)', () => {
  it('renders the Stock Control scan entry points and barcode badges', () => {
    const html = renderToStaticMarkup(
      <CatalogScreen
        products={products}
        allMovements={movements}
        summary={summary}
        onSaveProduct={async () => undefined}
        onDeleteCustom={async () => undefined}
        onQuickRestock={async () => undefined}
      />
    );
    expect(html).toContain('Scan to receive');
    expect(html).toContain('Add SKU');
    expect(html).toContain('0001234567895');
    expect(html).toContain('Barcodes');
    expect(html).toContain('Receive stock for Oner Apple 500ml');
  });

  it('renders the Till scan button, barcode hint and exact-match row', () => {
    const html = renderToStaticMarkup(
      <PosScreen
        activeDay={activeDay}
        products={products}
        promotions={[]}
        daySales={sales}
        shops={shops}
        creditSummaryByShopId={new Map()}
        settings={settings}
        preselectedShop={null}
        onClearPreselectedShop={() => undefined}
        summary={summary}
        onRecordSale={async () => ({ ok: false as const, error: 'not in test' })}
        onVoidSale={async () => undefined}
        onNavigate={() => undefined}
        onShowToast={() => undefined}
        onOpenStockWithBarcode={() => undefined}
        canAddStock
      />
    );
    expect(html).toContain('Scan barcode to receipt');
    expect(html).toContain('Search product, SKU, or barcode');
    expect(html).toContain('0001234567895');
    expect(html).toContain('Oner Apple 500ml');
  });

  it('renders the Quick Restock sheet with both save actions and margin preview', () => {
    const html = renderToStaticMarkup(
      <QuickRestockSheet
        open
        product={product}
        scannedBarcode="4006381333931"
        scannedPack={{ barcode: '4006381333931', label: 'Carton (12 pcs)', units: 12 }}
        stockOnHand={18}
        onClose={() => undefined}
        onSave={async () => undefined}
      />
    );
    expect(html).toContain('Quick Restock');
    expect(html).toContain('Save &amp; Scan Next');
    expect(html).toContain('Save &amp; Done');
    expect(html).toContain('Carton (12 pcs)');
    expect(html).toContain('Live margin');
    expect(html).toContain('4006381333931');
  });
});
