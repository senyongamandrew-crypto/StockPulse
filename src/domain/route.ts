import type {
  NoSaleReason,
  RouteShopStatus,
  SaleRecord,
  Shop,
  ShopVisit,
} from '../types/domain';
import { formatCasesAndOut } from './units';

export const NO_SALE_REASON_OPTIONS: ReadonlyArray<{
  id: NoSaleReason;
  label: string;
}> = [
  { id: 'shop_closed', label: 'Shop Closed' },
  { id: 'still_has_stock', label: 'Still Has Stock' },
  { id: 'no_cash', label: 'No Cash Today' },
  { id: 'other', label: 'Other' },
];

export function noSaleReasonLabel(reason?: NoSaleReason): string {
  switch (reason) {
    case 'shop_closed':
      return 'Shop Closed';
    case 'still_has_stock':
      return 'Still Has Stock';
    case 'no_cash':
      return 'No Cash Today';
    case 'other':
      return 'Other';
    default:
      return 'Visited (No Sale)';
  }
}

export function routeStatusLabel(status: RouteShopStatus): string {
  switch (status) {
    case 'sale':
      return 'Sale Recorded';
    case 'no_sale':
      return 'Visited · No Sale';
    case 'pending':
    default:
      return 'Pending';
  }
}

/** Great-circle Haversine distance in kilometers between two GPS coordinates */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function formatDistance(km: number | null): string {
  if (km === null || !Number.isFinite(km)) return 'No GPS';
  if (km < 1) return `${Math.round(km * 1000)} m`;
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

export function getGoogleMapsDirectionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    `${lat},${lng}`
  )}`;
}

export function saleBelongsToShop(sale: SaleRecord, shop: Shop): boolean {
  if (sale.shopId && sale.shopId === shop.id) return true;
  if (!sale.isWalkIn && sale.shopName.trim().toLowerCase() === shop.name.trim().toLowerCase()) {
    return true;
  }
  return false;
}

export interface TopProductSummary {
  productId: string;
  productName: string;
  unitsPerCase: number;
  totalUnits: number;
  formattedQty: string;
  totalUgx: number;
}

export interface ShopMetrics {
  shop: Shop;
  todayStatus: RouteShopStatus;
  todayVisit: ShopVisit | null;
  todaySalesUgx: number;
  totalOrders: number;
  totalSpentUgx: number;
  unpaidCreditUgx: number;
  lastVisitDate: string | null;
  topProducts: TopProductSummary[];
}

export function buildShopMetrics(
  shop: Shop,
  allSales: SaleRecord[],
  allVisits: ShopVisit[],
  activeDayId: string
): ShopMetrics {
  const shopSales = allSales.filter((s) => !s.voided && saleBelongsToShop(s, shop));
  const shopVisits = allVisits
    .filter((v) => v.shopId === shop.id)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  const todaySales = shopSales.filter((s) => s.dayId === activeDayId);
  const todayVisits = shopVisits.filter((v) => v.dayId === activeDayId);
  const todayVisit = todayVisits[0] ?? null;

  let todayStatus: RouteShopStatus = 'pending';
  if (todaySales.length > 0 || todayVisit?.outcome === 'sale') {
    todayStatus = 'sale';
  } else if (todayVisit?.outcome === 'no_sale') {
    todayStatus = 'no_sale';
  }

  const todaySalesUgx = todaySales.reduce((sum, s) => sum + s.totalBillUgx, 0);
  const totalOrders = shopSales.length;
  const totalSpentUgx = shopSales.reduce((sum, s) => sum + s.totalBillUgx, 0);
  const unpaidCreditUgx = shopSales.reduce((sum, s) => sum + s.payment.creditAmount, 0);

  let lastVisitDate: string | null = null;
  for (const v of shopVisits) {
    if (!lastVisitDate || v.timestamp > lastVisitDate) lastVisitDate = v.timestamp;
  }
  for (const s of shopSales) {
    if (!lastVisitDate || s.createdAt > lastVisitDate) lastVisitDate = s.createdAt;
  }

  const productTotals = new Map<
    string,
    { productName: string; unitsPerCase: number; totalUnits: number; totalUgx: number }
  >();
  for (const s of shopSales) {
    for (const l of s.paidLines) {
      const existing = productTotals.get(l.productId);
      if (existing) {
        existing.totalUnits += l.paidUnits;
        existing.totalUgx += l.lineValueUgx;
      } else {
        productTotals.set(l.productId, {
          productName: l.productName,
          unitsPerCase: l.unitsPerCaseSnapshot,
          totalUnits: l.paidUnits,
          totalUgx: l.lineValueUgx,
        });
      }
    }
  }

  const topProducts: TopProductSummary[] = [...productTotals.entries()]
    .map(([productId, val]) => ({
      productId,
      productName: val.productName,
      unitsPerCase: val.unitsPerCase,
      totalUnits: val.totalUnits,
      formattedQty: formatCasesAndOut(val.totalUnits, val.unitsPerCase),
      totalUgx: val.totalUgx,
    }))
    .sort((a, b) => b.totalUnits - a.totalUnits)
    .slice(0, 3);

  return {
    shop,
    todayStatus,
    todayVisit,
    todaySalesUgx,
    totalOrders,
    totalSpentUgx,
    unpaidCreditUgx,
    lastVisitDate,
    topProducts,
  };
}

export interface DailyRouteProgress {
  totalShops: number;
  saleCount: number;
  noSaleCount: number;
  visitedCount: number;
  pendingCount: number;
  visitedPct: number;
  strikeRatePct: number;
  newShopsTodayCount: number;
}

export function computeDailyRouteProgress(
  shops: Shop[],
  activeDayVisits: ShopVisit[],
  activeDaySales: SaleRecord[],
  activeDayId: string
): DailyRouteProgress {
  let saleCount = 0;
  let noSaleCount = 0;

  for (const shop of shops) {
    const hasSaleToday = activeDaySales.some(
      (s) => !s.voided && s.dayId === activeDayId && saleBelongsToShop(s, shop)
    );
    const visitsForShop = activeDayVisits
      .filter((v) => v.shopId === shop.id && v.dayId === activeDayId)
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    const latest = visitsForShop[0];

    if (hasSaleToday || latest?.outcome === 'sale') {
      saleCount += 1;
    } else if (latest?.outcome === 'no_sale') {
      noSaleCount += 1;
    }
  }

  const totalShops = shops.length;
  const visitedCount = saleCount + noSaleCount;
  const pendingCount = Math.max(0, totalShops - visitedCount);
  const visitedPct = totalShops > 0 ? Math.round((visitedCount / totalShops) * 100) : 0;
  const strikeRatePct = visitedCount > 0 ? Math.round((saleCount / visitedCount) * 100) : 0;
  const newShopsTodayCount = shops.filter((s) => s.createdDayId === activeDayId).length;

  return {
    totalShops,
    saleCount,
    noSaleCount,
    visitedCount,
    pendingCount,
    visitedPct,
    strikeRatePct,
    newShopsTodayCount,
  };
}
