import {
  Plus,
  Map as MapIcon,
  List,
  Search,
  X,
  ArrowUp,
  ArrowDown,
  MapPin,
  ChevronRight,
  Navigation,
  Receipt,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AddShopSheet } from '../components/AddShopSheet';
import { RouteMap } from '../components/RouteMap';
import { RouteProgressCard } from '../components/RouteProgressCard';
import { ShopProfileSheet } from '../components/ShopProfileSheet';
import type { ShopCreditSummary } from '../domain/credit';
import { formatUgx } from '../domain/format';
import { PRICE_TIER_LABELS } from '../domain/pricing';
import {
  formatDistance,
  haversineDistanceKm,
  noSaleReasonLabel,
  routeStatusLabel,
  type DailyRouteProgress,
  type ShopMetrics,
} from '../domain/route';
import { PRICE_TIERS, type NoSaleReason, type PaymentCollection, type Shop } from '../types/domain';

interface RouteScreenProps {
  activeDayId: string;
  shops: Shop[];
  shopMetricsById: Map<string, ShopMetrics>;
  creditSummaryByShopId: Map<string, ShopCreditSummary>;
  routeProgress: DailyRouteProgress;
  googleMapsApiKey?: string;
  onSaveGoogleMapsApiKey?: (key: string) => Promise<void>;
  onSaveShop: (shop: Shop, isNew: boolean) => Promise<void>;
  onDeleteShop: (shop: Shop) => Promise<void>;
  onReorderShop: (shopId: string, direction: 'up' | 'down') => Promise<void>;
  onLogNoSale: (shop: Shop, reason: NoSaleReason, note?: string) => Promise<void>;
  onRecordPayment: (params: {
    shop: Shop;
    amountUgx: number;
    method: 'cash' | 'momo';
    reference?: string;
    note?: string;
  }) => Promise<PaymentCollection | null>;
  onResetToday: (shop: Shop) => Promise<void>;
  onStartSaleForShop: (shop: Shop) => void;
  onOpenAddExpense: () => void;
  onShowToast: (msg: string, tone?: 'default' | 'ok' | 'warn') => void;
}

type RouteViewMode = 'map' | 'list';
type RouteSortMode = 'order' | 'distance' | 'status';

export function RouteScreen({
  activeDayId,
  shops,
  shopMetricsById,
  creditSummaryByShopId,
  routeProgress,
  googleMapsApiKey,
  onSaveGoogleMapsApiKey,
  onSaveShop,
  onDeleteShop,
  onReorderShop,
  onLogNoSale,
  onRecordPayment,
  onResetToday,
  onStartSaleForShop,
  onOpenAddExpense,
  onShowToast,
}: RouteScreenProps) {
  const [viewMode, setViewMode] = useState<RouteViewMode>('map');
  const [mapFullscreen, setMapFullscreen] = useState(false);
  const [routeFilter, setRouteFilter] = useState<string>('all');
  const [sortMode, setSortMode] = useState<RouteSortMode>('order');
  const [query, setQuery] = useState('');
  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const [editingShop, setEditingShop] = useState<Shop | null>(null);
  const [selectedShopId, setSelectedShopId] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lng: number;
    accuracy?: number;
  } | null>(null);

  const requestUserLocation = useCallback(
    (silent = true) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        if (!silent) onShowToast('GPS not supported on this device.', 'warn');
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setUserLocation({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy),
          });
          if (!silent) onShowToast('GPS position updated.', 'ok');
        },
        () => {
          if (!silent) onShowToast('Could not read GPS location.', 'warn');
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
      );
    },
    [onShowToast]
  );

  // Attempt passive GPS grab on screen load for distance calculations
  useEffect(() => {
    requestUserLocation(true);
  }, [requestUserLocation]);

  const zones = useMemo(() => {
    const set = new Set<string>();
    for (const s of shops) {
      if (s.zone.trim()) set.add(s.zone.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [shops]);

  const enrichedItems = useMemo(() => {
    return shops.map((shop) => {
      const metrics = shopMetricsById.get(shop.id)!;
      const distanceKm =
        userLocation && shop.lat !== null && shop.lng !== null
          ? haversineDistanceKm(userLocation.lat, userLocation.lng, shop.lat, shop.lng)
          : null;
      return { metrics, distanceKm };
    });
  }, [shops, shopMetricsById, userLocation]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = enrichedItems.filter(({ metrics }) => {
      const { shop, todayStatus } = metrics;
      if (routeFilter === 'pending' && todayStatus !== 'pending') return false;
      if (routeFilter === 'visited' && todayStatus === 'pending') return false;
      if (routeFilter === 'sale' && todayStatus !== 'sale') return false;
      if (routeFilter === 'no_sale' && todayStatus !== 'no_sale') return false;
      if (
        routeFilter.startsWith('type:') &&
        (shop.priceTier ?? 'wholesale') !== routeFilter.slice(5)
      ) {
        return false;
      }
      if (routeFilter.startsWith('zone:') && shop.zone !== routeFilter.slice(5)) return false;

      if (!q) return true;
      return (
        shop.name.toLowerCase().includes(q) ||
        shop.contactName.toLowerCase().includes(q) ||
        shop.zone.toLowerCase().includes(q) ||
        shop.phone.toLowerCase().includes(q) ||
        shop.notes.toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    if (sortMode === 'distance') {
      sorted.sort((a, b) => {
        if (a.distanceKm === null && b.distanceKm === null) {
          return a.metrics.shop.routeOrder - b.metrics.shop.routeOrder;
        }
        if (a.distanceKm === null) return 1;
        if (b.distanceKm === null) return -1;
        return a.distanceKm - b.distanceKm;
      });
    } else if (sortMode === 'status') {
      const rank = { pending: 0, no_sale: 1, sale: 2 };
      sorted.sort((a, b) => {
        const diff = rank[a.metrics.todayStatus] - rank[b.metrics.todayStatus];
        return diff !== 0 ? diff : a.metrics.shop.routeOrder - b.metrics.shop.routeOrder;
      });
    } else {
      sorted.sort((a, b) => a.metrics.shop.routeOrder - b.metrics.shop.routeOrder);
    }
    return sorted;
  }, [enrichedItems, routeFilter, query, sortMode]);

  const selectedMetrics = selectedShopId ? shopMetricsById.get(selectedShopId) ?? null : null;

  const nextRouteOrder = useMemo(() => {
    return shops.reduce((max, s) => Math.max(max, s.routeOrder), 0) + 1;
  }, [shops]);

  return (
    <div className="space-y-3 px-4 pb-8 pt-3">
      {/* Daily Route Progress Header */}
      <RouteProgressCard progress={routeProgress} />

      {/* Top Route Selector + Primary "+ Add Shop" & "Add Field Expense" Actions */}
      <div className="space-y-2">
        <div className="flex gap-2">
          <select
            aria-label="Filter route view"
            value={routeFilter}
            onChange={(e) => setRouteFilter(e.target.value)}
            className="min-h-[46px] min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 text-[13px] font-bold text-ink focus:border-accent focus:outline-none"
          >
            <option value="all">All Shops ({shops.length})</option>
            <option value="today">Today&apos;s Route ({shops.length})</option>
            <option value="pending">Pending Only ({routeProgress.pendingCount})</option>
            <option value="visited">Visited Today ({routeProgress.visitedCount})</option>
            <option value="sale">Sale Recorded ({routeProgress.saleCount})</option>
            <option value="no_sale">No Sale ({routeProgress.noSaleCount})</option>
            <optgroup label="By Customer Category">
              {PRICE_TIERS.map((tier) => (
                <option key={tier} value={`type:${tier}`}>
                  {PRICE_TIER_LABELS[tier]}
                </option>
              ))}
            </optgroup>
            {zones.length > 0 && (
              <optgroup label="By Route / Area Zone">
                {zones.map((z) => (
                  <option key={z} value={`zone:${z}`}>
                    {z}
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          <button
            type="button"
            onClick={() => {
              setEditingShop(null);
              setAddSheetOpen(true);
            }}
            className="inline-flex min-h-[46px] shrink-0 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-bold text-surface active:bg-accent-hover"
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} />
            Add Shop
          </button>
        </div>
        <button
          type="button"
          onClick={onOpenAddExpense}
          className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-accent-border bg-accent-soft px-3 text-[12px] font-bold text-accent active:bg-accent/15"
        >
          <Receipt className="h-4 w-4" />
          Add Field Expense
        </button>
      </div>

      {/* Segmented Toggle: Map View | Shop List View */}
      <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-line bg-surface-subtle p-1">
        <button
          type="button"
          onClick={() => {
            setViewMode('map');
            setMapFullscreen(true);
          }}
          className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-[13px] font-bold transition-colors ${
            viewMode === 'map'
              ? 'border border-line bg-surface text-accent'
              : 'text-ink-muted hover:text-ink'
          }`}
        >
          <MapIcon className="h-4 w-4" />
          Map View
        </button>
        <button
          type="button"
          onClick={() => {
            setMapFullscreen(false);
            setViewMode('list');
          }}
          className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-[13px] font-bold transition-colors ${
            viewMode === 'list'
              ? 'border border-line bg-surface text-accent'
              : 'text-ink-muted hover:text-ink'
          }`}
        >
          <List className="h-4 w-4" />
          Shop List View
        </button>
      </div>

      {/* Search + Sort Bar */}
      {shops.length > 0 && (
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              strokeWidth={2.2}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search shop, zone, contact..."
              aria-label="Search route shops"
              className="min-h-[44px] w-full rounded-xl border border-line bg-surface pl-9 pr-9 text-[14px] font-medium text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear shop search"
                className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-ink-muted"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <select
            aria-label="Sort shops"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as RouteSortMode)}
            className="min-h-[44px] shrink-0 rounded-xl border border-line bg-surface px-2.5 text-[12px] font-bold text-ink focus:border-accent focus:outline-none"
          >
            <option value="order">Route Order</option>
            <option value="distance">Nearest First</option>
            <option value="status">Status</option>
          </select>
        </div>
      )}

      {/* Map View */}
      {viewMode === 'map' && (
        <RouteMap
          items={filteredItems.map((i) => i.metrics)}
          creditSummaryByShopId={creditSummaryByShopId}
          selectedShopId={selectedShopId}
          userLocation={userLocation}
          isFullscreen={mapFullscreen}
          onToggleFullscreen={setMapFullscreen}
          routeFilter={routeFilter}
          zones={zones}
          totalShopsCount={shops.length}
          pendingCount={routeProgress.pendingCount}
          visitedCount={routeProgress.visitedCount}
          saleCount={routeProgress.saleCount}
          noSaleCount={routeProgress.noSaleCount}
          onChangeRouteFilter={setRouteFilter}
          googleMapsApiKey={googleMapsApiKey}
          onSaveApiKey={onSaveGoogleMapsApiKey}
          onSelectShop={(m) => setSelectedShopId(m.shop.id)}
          onEditShop={(shop) => {
            setEditingShop(shop);
            setAddSheetOpen(true);
          }}
          onStartSaleForShop={onStartSaleForShop}
          onLogNoSale={onLogNoSale}
          onResetToday={onResetToday}
          onAddShop={() => {
            setEditingShop(null);
            setAddSheetOpen(true);
          }}
          onLocateMe={() => requestUserLocation(false)}
        />
      )}

      {/* Empty State */}
      {shops.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-6 text-center">
          <MapPin className="mx-auto h-7 w-7 text-accent" />
          <p className="mt-2 text-[15px] font-bold text-ink">No shops on your route yet</p>
          <p className="mt-1 text-[12px] font-medium text-ink-muted">
            Tap <strong>+ Add Shop</strong> as you visit each customer to auto-pin their GPS
            location, track sales &amp; credit balances, and measure your daily strike rate.
          </p>
          <button
            type="button"
            onClick={() => {
              setEditingShop(null);
              setAddSheetOpen(true);
            }}
            className="mt-4 inline-flex min-h-[46px] items-center gap-1.5 rounded-xl bg-accent px-5 text-[14px] font-bold text-surface active:bg-accent-hover"
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} />
            Add First Shop
          </button>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-6 text-center">
          <p className="text-[14px] font-bold text-ink">No shops match your current filter</p>
          <button
            type="button"
            onClick={() => {
              setRouteFilter('all');
              setQuery('');
            }}
            className="mt-3 min-h-[40px] rounded-xl border border-line bg-surface-subtle px-4 text-[12px] font-bold text-ink"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          <p className="px-0.5 text-[11px] font-bold uppercase tracking-wider text-ink-muted tabular-nums">
            {viewMode === 'map' ? 'Route Stops' : 'Shop List'} ({filteredItems.length})
          </p>
          {filteredItems.map(({ metrics, distanceKm }, idx) => {
            const { shop, todayStatus, todayVisit, todaySalesUgx } = metrics;
            const credit = creditSummaryByShopId.get(shop.id);
            const bal = credit?.currentBalanceUgx ?? metrics.unpaidCreditUgx;
            const overdue = credit?.overdueUgx ?? 0;
            const current = credit?.currentNotDueUgx ?? bal;
            const canReorder =
              sortMode === 'order' && routeFilter === 'all' && query.trim() === '';
            return (
              <article
                key={shop.id}
                className={`rounded-xl border border-line bg-surface p-3.5 transition-colors ${
                  todayStatus === 'sale'
                    ? 'border-l-4 border-l-accent'
                    : todayStatus === 'no_sale'
                      ? 'border-l-4 border-l-warn'
                      : 'border-l-4 border-l-ink-muted'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSelectedShopId(shop.id)}
                    className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                  >
                    {/* Numbered status circle */}
                    <span
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12px] font-extrabold text-surface tabular-nums ${
                        todayStatus === 'sale'
                          ? 'bg-accent'
                          : todayStatus === 'no_sale'
                            ? 'bg-warn'
                            : 'bg-ink-muted'
                      }`}
                    >
                      {shop.routeOrder}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h2 className="truncate text-[15px] font-bold text-ink">{shop.name}</h2>
                        <span className="rounded border border-accent-border bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold text-accent">
                          {PRICE_TIER_LABELS[shop.priceTier ?? 'wholesale']}
                        </span>
                      </div>

                      <p className="mt-0.5 truncate text-[12px] font-medium text-ink-secondary">
                        {shop.zone || 'General Route'}
                        {shop.contactName ? ` · ${shop.contactName}` : ''}
                      </p>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                        <span
                          className={`rounded px-1.5 py-0.5 ${
                            todayStatus === 'sale'
                              ? 'bg-accent-soft text-accent'
                              : todayStatus === 'no_sale'
                                ? 'bg-warn-soft text-warn'
                                : 'bg-surface-subtle text-ink-secondary'
                          }`}
                        >
                          {routeStatusLabel(todayStatus)}
                          {todayStatus === 'no_sale' && todayVisit?.noSaleReason
                            ? ` · ${noSaleReasonLabel(todayVisit.noSaleReason)}`
                            : ''}
                          {todayStatus === 'sale' && todaySalesUgx > 0
                            ? ` · ${formatUgx(todaySalesUgx, false)}`
                            : ''}
                        </span>

                        {bal > 0 && (
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                              overdue > 0
                                ? 'border-danger-border bg-danger-soft text-danger'
                                : 'border-warn-border bg-warn-soft text-warn'
                            }`}
                          >
                            {overdue > 0
                              ? `Overdue ${formatUgx(overdue, false)}`
                              : `Current ${formatUgx(current, false)}`}
                            {overdue > 0 && current > 0
                              ? ` · Cur ${formatUgx(current, false)}`
                              : ''}
                          </span>
                        )}

                        <span className="inline-flex items-center gap-0.5 text-ink-muted tabular-nums">
                          <Navigation className="h-3 w-3" />
                          {formatDistance(distanceKm)}
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="mt-2 h-4 w-4 shrink-0 text-ink-muted" />
                  </button>

                  {canReorder && shops.length > 1 && (
                    <div className="flex shrink-0 flex-col gap-1 border-l border-line pl-2">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => void onReorderShop(shop.id, 'up')}
                        aria-label={`Move ${shop.name} earlier in route`}
                        className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface-subtle text-ink disabled:opacity-35"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === filteredItems.length - 1}
                        onClick={() => void onReorderShop(shop.id, 'down')}
                        aria-label={`Move ${shop.name} later in route`}
                        className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface-subtle text-ink disabled:opacity-35"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <AddShopSheet
        open={addSheetOpen}
        editingShop={editingShop}
        existingZones={zones}
        nextRouteOrder={nextRouteOrder}
        activeDayId={activeDayId}
        onClose={() => {
          setAddSheetOpen(false);
          setEditingShop(null);
        }}
        onSave={onSaveShop}
      />

      <ShopProfileSheet
        metrics={selectedMetrics}
        creditSummary={
          selectedMetrics ? creditSummaryByShopId.get(selectedMetrics.shop.id) ?? null : null
        }
        onClose={() => setSelectedShopId(null)}
        onStartSale={onStartSaleForShop}
        onLogNoSale={onLogNoSale}
        onRecordPayment={onRecordPayment}
        onResetToday={onResetToday}
        onEditShop={(shop) => {
          setEditingShop(shop);
          setAddSheetOpen(true);
        }}
        onDeleteShop={onDeleteShop}
      />
    </div>
  );
}
