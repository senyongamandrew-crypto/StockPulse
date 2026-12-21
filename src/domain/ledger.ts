import { calculateStockValue } from './units';
import type { Product, SkuDayPosition, StockMovement } from '../types/domain';

export interface RouteDaySummary {
  positions: SkuDayPosition[];
  byProductId: Map<string, SkuDayPosition>;
  loadedSkuCount: number;
  openingSkuCount: number;
  restockEntryCount: number;
  totalCatalogCount: number;
  caseOnlyCount: number;
  openingValueUgx: number;
  restockValueUgx: number;
  totalLoadedValueUgx: number;
  openingBaseUnits: number;
  restockBaseUnits: number;
  totalLoadedBaseUnits: number;
}

/**
 * Returns the set of movement IDs that have been reversed by a VOID_REVERSAL entry.
 */
export function getReversedMovementIds(movements: StockMovement[]): Set<string> {
  const reversed = new Set<string>();
  for (const m of movements) {
    if (m.type === 'VOID_REVERSAL' && m.reversesMovementId) {
      reversed.add(m.reversesMovementId);
    }
  }
  return reversed;
}

/**
 * Compute authoritative route-day positions directly from the immutable movement ledger.
 * Every movement is stored in base loose units. Re-indexing entries adjust base units
 * cleanly while respecting the latest catalog pack multiplier.
 */
export function computeRouteDaySummary(
  products: Product[],
  movements: StockMovement[]
): RouteDaySummary {
  const reversedIds = getReversedMovementIds(movements);

  const buckets = new Map<
    string,
    {
      openingUnits: number;
      restockUnits: number;
      soldPaidUnits: number;
      promoFreeUnits: number;
      bonusUnits: number;
      customerReturnUnits: number;
      damageReturnUnits: number;
      offloadedUnits: number;
      reindexDeltaUnits: number;
      activeRestockCount: number;
    }
  >();

  const ensureBucket = (productId: string) => {
    let b = buckets.get(productId);
    if (!b) {
      b = {
        openingUnits: 0,
        restockUnits: 0,
        soldPaidUnits: 0,
        promoFreeUnits: 0,
        bonusUnits: 0,
        customerReturnUnits: 0,
        damageReturnUnits: 0,
        offloadedUnits: 0,
        reindexDeltaUnits: 0,
        activeRestockCount: 0,
      };
      buckets.set(productId, b);
    }
    return b;
  };

  let restockEntryCount = 0;

  for (const m of movements) {
    if (m.type === 'VOID_REVERSAL') {
      continue;
    }
    if (reversedIds.has(m.id)) {
      continue;
    }
    const b = ensureBucket(m.productId);
    switch (m.type) {
      case 'OPENING_LOAD':
        b.openingUnits += m.deltaUnits;
        break;
      case 'DEPOT_RESTOCK':
        b.restockUnits += m.deltaUnits;
        b.activeRestockCount += 1;
        restockEntryCount += 1;
        break;
      case 'SALE_PAID':
        b.soldPaidUnits += Math.abs(m.deltaUnits);
        break;
      case 'PROMO_FREE':
        b.promoFreeUnits += Math.abs(m.deltaUnits);
        break;
      case 'CUSTOMER_BONUS':
        b.bonusUnits += Math.abs(m.deltaUnits);
        break;
      case 'CUSTOMER_RETURN':
        b.customerReturnUnits += Math.max(0, m.deltaUnits);
        break;
      case 'DAMAGE_RETURN':
        b.damageReturnUnits += m.deltaUnits;
        break;
      case 'OFFLOAD_ZERO_OUT':
        b.offloadedUnits += Math.abs(m.deltaUnits);
        break;
      case 'CATALOG_REINDEX':
        if (m.reindexTarget === 'restock') {
          b.restockUnits += m.deltaUnits;
        } else if (m.reindexTarget === 'opening' || b.restockUnits === 0) {
          b.openingUnits += m.deltaUnits;
        } else {
          b.reindexDeltaUnits += m.deltaUnits;
        }
        break;
    }
  }

  const byProductId = new Map<string, SkuDayPosition>();
  const positions: SkuDayPosition[] = [];

  let loadedSkuCount = 0;
  let openingSkuCount = 0;
  let caseOnlyCount = 0;
  let openingValueUgx = 0;
  let restockValueUgx = 0;
  let totalLoadedValueUgx = 0;
  let openingBaseUnits = 0;
  let restockBaseUnits = 0;
  let totalLoadedBaseUnits = 0;

  const sortedProducts = [...products].sort((a, b) => a.code - b.code);

  for (const product of sortedProducts) {
    if (product.outPrice <= 0) {
      caseOnlyCount += 1;
    }
    const b = ensureBucket(product.id);
    const openingUnits = Math.max(0, b.openingUnits);
    const restockUnits = Math.max(0, b.restockUnits);
    const netUnits =
      openingUnits +
      restockUnits +
      b.reindexDeltaUnits +
      b.customerReturnUnits -
      b.soldPaidUnits -
      b.promoFreeUnits -
      b.bonusUnits +
      b.damageReturnUnits -
      b.offloadedUnits;

    const openingVal = calculateStockValue(openingUnits, product);
    const restockVal = calculateStockValue(restockUnits, product);
    const currentVal = calculateStockValue(netUnits, product);

    if (openingUnits > 0) openingSkuCount += 1;
    if (netUnits > 0) loadedSkuCount += 1;

    openingValueUgx += openingVal;
    restockValueUgx += restockVal;
    totalLoadedValueUgx += currentVal;
    openingBaseUnits += openingUnits;
    restockBaseUnits += restockUnits;
    totalLoadedBaseUnits += netUnits;

    const position: SkuDayPosition = {
      product,
      openingUnits,
      restockUnits,
      soldPaidUnits: b.soldPaidUnits,
      promoFreeUnits: b.promoFreeUnits,
      bonusUnits: b.bonusUnits,
      customerReturnUnits: b.customerReturnUnits,
      damageReturnUnits: b.damageReturnUnits,
      offloadedUnits: b.offloadedUnits,
      netUnits,
      openingValueUgx: openingVal,
      restockValueUgx: restockVal,
      currentValueUgx: currentVal,
      activeRestockCount: b.activeRestockCount,
    };

    positions.push(position);
    byProductId.set(product.id, position);
  }

  return {
    positions,
    byProductId,
    loadedSkuCount,
    openingSkuCount,
    restockEntryCount,
    totalCatalogCount: sortedProducts.length,
    caseOnlyCount,
    openingValueUgx,
    restockValueUgx,
    totalLoadedValueUgx,
    openingBaseUnits,
    restockBaseUnits,
    totalLoadedBaseUnits,
  };
}

export function movementTypeLabel(type: StockMovement['type']): string {
  switch (type) {
    case 'OPENING_LOAD':
      return 'Opening Load';
    case 'DEPOT_RESTOCK':
      return 'Depot Restock';
    case 'SALE_PAID':
      return 'Paid Sale';
    case 'PROMO_FREE':
      return 'Depot Promo Free';
    case 'CUSTOMER_BONUS':
      return 'Customer Bonus';
    case 'CUSTOMER_RETURN':
      return 'Customer Return';
    case 'DAMAGE_RETURN':
      return 'Damage / Return';
    case 'OFFLOAD_ZERO_OUT':
      return 'Depot Offload (Zero-Out)';
    case 'CATALOG_REINDEX':
      return 'Pack Size Re-index';
    case 'VOID_REVERSAL':
      return 'Void Reversal';
  }
}

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
