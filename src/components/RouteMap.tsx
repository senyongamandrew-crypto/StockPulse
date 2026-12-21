import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ClipboardX,
  ExternalLink,
  KeyRound,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  MapPinOff,
  Maximize2,
  Minimize2,
  Navigation,
  Plus,
  RotateCcw,
  Satellite,
  Scan,
  ShoppingBag,
  Store,
  WifiOff,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ShopCreditSummary } from '../domain/credit';
import { formatUgx } from '../domain/format';
import {
  buildGoogleMapsAppUrl,
  buildStorefrontPinIcon,
  DEFAULT_KAMPALA_CENTER,
  hasValidGps,
  loadGoogleMapsJsApi,
  SHOP_STATUS_COLORS,
  type GoogleMapLayer,
  type GoogleMapsListenerHandle,
  type GoogleMapsMapLike,
  type GoogleMapsMarkerLike,
} from '../domain/googleMaps';
import {
  getGoogleMapsDirectionsUrl,
  NO_SALE_REASON_OPTIONS,
  noSaleReasonLabel,
  routeStatusLabel,
  type ShopMetrics,
} from '../domain/route';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { NoSaleReason, Shop } from '../types/domain';

interface RouteMapProps {
  items: ShopMetrics[];
  creditSummaryByShopId?: Map<string, ShopCreditSummary>;
  selectedShopId: string | null;
  userLocation: { lat: number; lng: number; accuracy?: number } | null;
  isFullscreen: boolean;
  onToggleFullscreen: (next: boolean) => void;
  routeFilter: string;
  zones: string[];
  totalShopsCount: number;
  pendingCount: number;
  visitedCount: number;
  saleCount: number;
  noSaleCount: number;
  onChangeRouteFilter: (next: string) => void;
  googleMapsApiKey?: string;
  onSaveApiKey?: (key: string) => Promise<void>;
  onSelectShop: (metrics: ShopMetrics) => void;
  onEditShop?: (shop: Shop) => void;
  onStartSaleForShop: (shop: Shop) => void;
  onLogNoSale: (shop: Shop, reason: NoSaleReason, note?: string) => Promise<void>;
  onResetToday: (shop: Shop) => Promise<void>;
  onAddShop?: () => void;
  onLocateMe: () => void;
}

export function RouteMap({
  items,
  creditSummaryByShopId,
  selectedShopId,
  userLocation,
  isFullscreen,
  onToggleFullscreen,
  routeFilter,
  zones,
  totalShopsCount,
  pendingCount,
  visitedCount,
  saleCount,
  noSaleCount,
  onChangeRouteFilter,
  googleMapsApiKey = '',
  onSaveApiKey,
  onSelectShop,
  onEditShop,
  onStartSaleForShop,
  onLogNoSale,
  onResetToday,
  onAddShop,
  onLocateMe,
}: RouteMapProps) {
  const { isOnline } = useOnlineStatus();
  const [layer, setLayer] = useState<GoogleMapLayer>('roadmap');
  const [previewShopId, setPreviewShopId] = useState<string | null>(null);
  const [previewLogVisitOpen, setPreviewLogVisitOpen] = useState(false);
  const [showKeyForm, setShowKeyForm] = useState(false);
  const [keyDraft, setKeyDraft] = useState(googleMapsApiKey);
  const [savingKey, setSavingKey] = useState(false);
  const [sdkError, setSdkError] = useState<string | null>(null);
  const [sdkReady, setSdkReady] = useState(false);
  const [mapZoom, setMapZoom] = useState(14);
  const [missingListOpen, setMissingListOpen] = useState(false);
  const [deckExpanded, setDeckExpanded] = useState(false);
  const [noSaleShopId, setNoSaleShopId] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const gmapRef = useRef<GoogleMapsMapLike | null>(null);
  const markersRef = useRef<GoogleMapsMarkerLike[]>([]);
  const markerListenersRef = useRef<GoogleMapsListenerHandle[]>([]);
  const userMarkerRef = useRef<GoogleMapsMarkerLike | null>(null);
  const mapListenersRef = useRef<GoogleMapsListenerHandle[]>([]);

  const trimmedKey = googleMapsApiKey.trim();
  const canLoadJsMap = Boolean(trimmedKey) && isOnline && !sdkError;

  // Separate valid-GPS shops from missing-GPS shops
  const pinnedItems = useMemo(() => items.filter((i) => hasValidGps(i.shop)), [items]);
  const missingGpsItems = useMemo(() => items.filter((i) => !hasValidGps(i.shop)), [items]);

  // Signature that changes only when the set of plotted shop coordinates changes
  const boundsSignature = useMemo(
    () =>
      pinnedItems
        .map((m) => `${m.shop.id}:${m.shop.lat!.toFixed(6)},${m.shop.lng!.toFixed(6)}`)
        .join('|'),
    [pinnedItems]
  );

  const areaSale = useMemo(
    () => items.filter((m) => m.todayStatus === 'sale').length,
    [items]
  );
  const areaNoSale = useMemo(
    () => items.filter((m) => m.todayStatus === 'no_sale').length,
    [items]
  );
  const areaPending = useMemo(
    () => items.filter((m) => m.todayStatus === 'pending').length,
    [items]
  );

  const previewMetrics = useMemo(
    () => (previewShopId ? items.find((i) => i.shop.id === previewShopId) ?? null : null),
    [items, previewShopId]
  );

  // Close preview card if the active filter no longer includes that shop
  useEffect(() => {
    if (previewShopId && !items.some((i) => i.shop.id === previewShopId)) {
      setPreviewShopId(null);
      setPreviewLogVisitOpen(false);
    }
  }, [items, previewShopId]);

  useEffect(() => {
    setPreviewLogVisitOpen(false);
  }, [previewShopId]);

  // Lock page scroll & handle Escape key when fullscreen map is open
  useEffect(() => {
    if (!isFullscreen) {
      setDeckExpanded(false);
      setNoSaleShopId(null);
      setMissingListOpen(false);
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onToggleFullscreen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [isFullscreen, onToggleFullscreen]);

  useEffect(() => {
    setKeyDraft(googleMapsApiKey);
  }, [googleMapsApiKey]);

  // Reset SDK status when key or fullscreen viewport remounts
  useEffect(() => {
    setSdkError(null);
    setSdkReady(false);
    gmapRef.current = null;
  }, [trimmedKey, isFullscreen]);

  // Dynamically load & initialize the interactive Google Maps JavaScript API map
  useEffect(() => {
    if (!trimmedKey || !isOnline || sdkError) return;
    let cancelled = false;

    const prevAuthFail = window.gm_authFailure;
    window.gm_authFailure = () => {
      if (!cancelled) {
        setSdkError(
          'Google Maps rejected this API key. Verify billing & Maps JavaScript API restrictions, then update your key.'
        );
      }
    };

    const initialCenter = pinnedItems[0]
      ? { lat: pinnedItems[0].shop.lat!, lng: pinnedItems[0].shop.lng! }
      : userLocation ?? DEFAULT_KAMPALA_CENTER;

    loadGoogleMapsJsApi(trimmedKey)
      .then((google) => {
        if (cancelled || !mapContainerRef.current) return;
        const map = new google.maps.Map(mapContainerRef.current, {
          center: initialCenter,
          zoom: pinnedItems.length === 1 ? 16 : 13,
          mapTypeId: layer === 'satellite' ? 'hybrid' : 'roadmap',
          disableDefaultUI: true,
          zoomControl: true,
          fullscreenControl: false,
          mapTypeControl: false,
          streetViewControl: false,
        });

        const handles: GoogleMapsListenerHandle[] = [];
        if (map.addListener) {
          handles.push(
            map.addListener('zoom_changed', () => {
              const z = map.getZoom();
              if (typeof z === 'number') setMapZoom(z);
            })
          );
          handles.push(
            map.addListener('click', () => {
              setPreviewShopId(null);
              setPreviewLogVisitOpen(false);
            })
          );
        }
        mapListenersRef.current = handles;
        gmapRef.current = map;
        setSdkReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setSdkError(
            err instanceof Error
              ? err.message
              : 'Could not load Google Maps JavaScript API.'
          );
        }
      });

    return () => {
      cancelled = true;
      window.gm_authFailure = prevAuthFail;
      markerListenersRef.current.forEach((h) => h.remove());
      markerListenersRef.current = [];
      markersRef.current.forEach((m) => m.setMap(null));
      markersRef.current = [];
      mapListenersRef.current.forEach((h) => h.remove());
      mapListenersRef.current = [];
      if (userMarkerRef.current) {
        userMarkerRef.current.setMap(null);
        userMarkerRef.current = null;
      }
      gmapRef.current = null;
    };
    // Re-init when key, connectivity, error, or fullscreen container changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimmedKey, isOnline, sdkError, isFullscreen]);

  // Switch between roadmap and satellite hybrid layers smoothly
  useEffect(() => {
    if (!gmapRef.current || !sdkReady) return;
    gmapRef.current.setMapTypeId(layer === 'satellite' ? 'hybrid' : 'roadmap');
  }, [layer, sdkReady]);

  // Auto-fit bounds to display EVERY shop with valid GPS coordinates in the current filter
  const fitAllAreaShops = useCallback(() => {
    const map = gmapRef.current;
    const google = window.google;
    if (!map || !google?.maps) return;

    if (pinnedItems.length === 1) {
      map.setCenter({ lat: pinnedItems[0].shop.lat!, lng: pinnedItems[0].shop.lng! });
      map.setZoom(16);
      return;
    }

    if (pinnedItems.length > 1) {
      const bounds = new google.maps.LatLngBounds();
      for (const m of pinnedItems) {
        bounds.extend({ lat: m.shop.lat!, lng: m.shop.lng! });
      }
      map.fitBounds(bounds, {
        top: 48,
        right: 52,
        bottom: isFullscreen ? 88 : 56,
        left: 52,
      });
      return;
    }

    if (userLocation) {
      map.setCenter({ lat: userLocation.lat, lng: userLocation.lng });
      map.setZoom(14);
    } else {
      map.setCenter(DEFAULT_KAMPALA_CENTER);
      map.setZoom(12);
    }
  }, [pinnedItems, userLocation, isFullscreen]);

  // Plot ALL valid-GPS shops simultaneously with color-coded storefront pins + shop name labels
  useEffect(() => {
    const map = gmapRef.current;
    const google = window.google;
    if (!map || !google?.maps || !sdkReady) return;

    markerListenersRef.current.forEach((h) => h.remove());
    markerListenersRef.current = [];
    markersRef.current.forEach((m) => m.setMap(null));
    markersRef.current = [];

    const showLabels = mapZoom >= 12 || pinnedItems.length <= 15;
    const activeHighlightId = previewShopId ?? selectedShopId;

    for (const metrics of pinnedItems) {
      const { shop, todayStatus } = metrics;
      const isSelected = shop.id === activeHighlightId;
      const iconDef = buildStorefrontPinIcon({
        name: shop.name,
        status: todayStatus,
        selected: isSelected,
        showLabel: showLabels || isSelected,
      });

      const marker = new google.maps.Marker({
        position: { lat: shop.lat!, lng: shop.lng! },
        map,
        title: `${shop.name} — ${routeStatusLabel(todayStatus)}`,
        zIndex: isSelected
          ? 700
          : todayStatus === 'pending'
            ? 400
            : todayStatus === 'no_sale'
              ? 300
              : 200,
        icon: {
          url: iconDef.url,
          scaledSize: new google.maps.Size(iconDef.width, iconDef.height),
          anchor: new google.maps.Point(iconDef.anchorX, iconDef.anchorY),
        },
      });

      const listener = marker.addListener('click', () => {
        setPreviewShopId(shop.id);
        setPreviewLogVisitOpen(false);
        if (map.panTo) {
          map.panTo({ lat: shop.lat!, lng: shop.lng! });
        } else {
          map.setCenter({ lat: shop.lat!, lng: shop.lng! });
        }
      });
      if (listener) markerListenersRef.current.push(listener);
      markersRef.current.push(marker);
    }

    if (userMarkerRef.current) {
      userMarkerRef.current.setMap(null);
      userMarkerRef.current = null;
    }
    if (userLocation) {
      userMarkerRef.current = new google.maps.Marker({
        position: userLocation,
        map,
        title: 'Your GPS Location',
        zIndex: 800,
        path: google.maps.SymbolPath.CIRCLE,
        fillColor: '#2563EB',
        fillOpacity: 1,
        strokeColor: '#FFFFFF',
        strokeWeight: 3,
        scale: 7,
      });
    }
  }, [
    pinnedItems,
    previewShopId,
    selectedShopId,
    userLocation,
    sdkReady,
    mapZoom,
  ]);

  // Auto-fit bounds whenever map initializes, filter changes, fullscreen toggles, or GPS pins change
  useEffect(() => {
    if (!sdkReady) return;
    fitAllAreaShops();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sdkReady, boundsSignature, routeFilter, isFullscreen]);

  const externalOpenUrl = useMemo(() => {
    if (previewMetrics && hasValidGps(previewMetrics.shop)) {
      return buildGoogleMapsAppUrl({
        lat: previewMetrics.shop.lat!,
        lng: previewMetrics.shop.lng!,
      });
    }
    if (pinnedItems.length > 0) {
      return buildGoogleMapsAppUrl({
        lat: pinnedItems[0].shop.lat!,
        lng: pinnedItems[0].shop.lng!,
      });
    }
    return buildGoogleMapsAppUrl(userLocation ?? DEFAULT_KAMPALA_CENTER);
  }, [previewMetrics, pinnedItems, userLocation]);

  const handleSaveKeySubmit = async () => {
    if (!onSaveApiKey) return;
    setSavingKey(true);
    try {
      await onSaveApiKey(keyDraft.trim());
      setSdkError(null);
      setShowKeyForm(false);
    } finally {
      setSavingKey(false);
    }
  };

  const handleCenterGps = () => {
    if (gmapRef.current && userLocation) {
      if (gmapRef.current.panTo) gmapRef.current.panTo(userLocation);
      else gmapRef.current.setCenter(userLocation);
      gmapRef.current.setZoom(16);
    }
    onLocateMe();
  };

  const handleMissingGpsBannerTap = () => {
    if (missingGpsItems.length === 1 && onEditShop) {
      onEditShop(missingGpsItems[0].shop);
      return;
    }
    setMissingListOpen((v) => !v);
  };

  const handleQuickNoSale = async (shop: Shop, reason: NoSaleReason) => {
    setMarkingId(shop.id);
    try {
      await onLogNoSale(shop, reason);
      setNoSaleShopId(null);
      setPreviewLogVisitOpen(false);
    } finally {
      setMarkingId(null);
    }
  };

  const handleQuickReset = async (shop: Shop) => {
    setMarkingId(shop.id);
    try {
      await onResetToday(shop);
    } finally {
      setMarkingId(null);
    }
  };

  const wrapperClass = isFullscreen
    ? 'fixed inset-0 z-40 flex flex-col bg-canvas'
    : 'overflow-hidden rounded-2xl border border-line bg-surface';

  const mapViewportClass = isFullscreen
    ? 'min-h-0 flex-1 w-full bg-surface-subtle'
    : 'h-[400px] w-full bg-surface-subtle';

  // Build credit balance details for the tapped preview card
  const previewCredit = previewMetrics
    ? creditSummaryByShopId?.get(previewMetrics.shop.id)
    : undefined;
  const previewBalanceUgx =
    previewCredit?.currentBalanceUgx ?? previewMetrics?.unpaidCreditUgx ?? 0;
  const previewOverdueUgx = previewCredit?.overdueUgx ?? 0;

  return (
    <div className={wrapperClass}>
      {/* Top Toolbar + Matching Status Legend */}
      <div className="shrink-0 space-y-2 border-b border-line bg-surface px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {isFullscreen && (
              <button
                type="button"
                onClick={() => onToggleFullscreen(false)}
                aria-label="Exit full screen map"
                className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-line bg-surface-subtle px-2.5 text-[11px] font-bold text-ink"
              >
                <Minimize2 className="h-3.5 w-3.5 text-accent" />
                Back
              </button>
            )}
            <MapPin className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span className="truncate text-[12px] font-bold text-ink">Route Map</span>
            <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold text-accent tabular-nums">
              {canLoadJsMap && sdkReady
                ? `${pinnedItems.length} pinned`
                : trimmedKey
                  ? 'Live JS API'
                  : 'Key Needed'}
            </span>
          </div>

          <div className="flex items-center gap-1">
            {canLoadJsMap && (
              <>
                <button
                  type="button"
                  onClick={() => setLayer((l) => (l === 'roadmap' ? 'satellite' : 'roadmap'))}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-line bg-surface-subtle px-2 text-[10px] font-bold text-ink"
                  title="Switch Road / Satellite"
                >
                  {layer === 'satellite' ? (
                    <>
                      <MapIcon className="h-3 w-3 text-accent" />
                      Road
                    </>
                  ) : (
                    <>
                      <Satellite className="h-3 w-3 text-accent" />
                      Sat
                    </>
                  )}
                </button>

                {pinnedItems.length > 0 && (
                  <button
                    type="button"
                    onClick={fitAllAreaShops}
                    aria-label="Fit all shops on map"
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-line bg-surface-subtle px-2 text-[10px] font-bold text-ink"
                    title="Auto-fit all shops"
                  >
                    <Scan className="h-3 w-3 text-accent" />
                    Fit
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleCenterGps}
                  aria-label="Center map on current GPS location"
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-line bg-surface-subtle px-2 text-[10px] font-bold text-accent"
                >
                  <LocateFixed className="h-3 w-3" />
                  GPS
                </button>
              </>
            )}

            <a
              href={externalOpenUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-accent-border bg-accent-soft px-2 text-[10px] font-bold text-accent"
            >
              <ExternalLink className="h-3 w-3" />
              Open
            </a>

            {onSaveApiKey && (
              <button
                type="button"
                onClick={() => setShowKeyForm((v) => !v)}
                aria-label="Configure Google Maps API Key"
                className={`inline-flex min-h-[32px] items-center justify-center rounded-lg border px-2 ${
                  showKeyForm
                    ? 'border-accent bg-accent text-surface'
                    : 'border-line bg-surface-subtle text-ink-secondary'
                }`}
                title="Configure Google Maps API Key"
              >
                <KeyRound className="h-3 w-3" />
              </button>
            )}

            {!isFullscreen && (
              <button
                type="button"
                onClick={() => onToggleFullscreen(true)}
                aria-label="Expand map to full screen"
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-accent px-2.5 text-[10px] font-bold text-surface"
              >
                <Maximize2 className="h-3 w-3" />
                Full Screen
              </button>
            )}
          </div>
        </div>

        {/* Status Legend synced 1-to-1 with Custom Pin Colors */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-ink-secondary">
          <div className="flex flex-wrap items-center gap-3 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-full ring-1 ring-black/15"
                style={{ backgroundColor: SHOP_STATUS_COLORS.sale.fill }}
              />
              Sale ({areaSale})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-full ring-1 ring-black/15"
                style={{ backgroundColor: SHOP_STATUS_COLORS.no_sale.fill }}
              />
              No Sale ({areaNoSale})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-full ring-2 ring-[#7F1D1D]/45"
                style={{ backgroundColor: SHOP_STATUS_COLORS.pending.fill }}
              />
              Pending ({areaPending})
            </span>
          </div>

          <span className="text-[10px] font-semibold text-ink-muted tabular-nums">
            {pinnedItems.length}/{items.length} on map
          </span>
        </div>

        {/* Full-Screen Area Filter + "+ Shop" Bar */}
        {isFullscreen && (
          <div className="flex items-center gap-2">
            <select
              aria-label="Filter shops by area on full screen map"
              value={routeFilter}
              onChange={(e) => {
                setPreviewShopId(null);
                onChangeRouteFilter(e.target.value);
              }}
              className="min-h-[38px] min-w-0 flex-1 rounded-lg border border-line bg-surface-subtle px-2.5 text-[12px] font-bold text-ink focus:border-accent focus:outline-none"
            >
              <option value="all">All Shops ({totalShopsCount})</option>
              <option value="pending">Pending Only ({pendingCount})</option>
              <option value="visited">Visited Today ({visitedCount})</option>
              <option value="sale">Sale Recorded ({saleCount})</option>
              <option value="no_sale">No Sale ({noSaleCount})</option>
              {zones.length > 0 && (
                <optgroup label="Filter by Area / Zone">
                  {zones.map((z) => (
                    <option key={z} value={`zone:${z}`}>
                      {z}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>

            {onAddShop && (
              <button
                type="button"
                onClick={onAddShop}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-lg bg-accent px-3 text-[12px] font-bold text-surface"
              >
                <Plus className="h-3.5 w-3.5" />
                Shop
              </button>
            )}
          </div>
        )}
      </div>

      {/* Expandable Google Maps API Key Configuration Bar */}
      {showKeyForm && onSaveApiKey && (
        <div className="shrink-0 space-y-1.5 border-b border-line bg-surface-subtle p-3">
          <p className="text-[11px] font-bold text-ink">Google Maps JavaScript API Key</p>
          <p className="text-[10px] leading-snug text-ink-muted">
            Paste your Google Maps JavaScript API key (saved locally on this device) to plot every
            shop simultaneously with storefront pins, name badges, and tap-to-open cards.
          </p>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              placeholder="AIzaSy..."
              className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-mono text-ink focus:border-accent focus:outline-none"
            />
            <button
              type="button"
              disabled={savingKey}
              onClick={() => void handleSaveKeySubmit()}
              className="min-h-[36px] shrink-0 rounded-lg bg-accent px-3 text-[11px] font-bold text-surface disabled:opacity-50"
            >
              {savingKey ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      )}

      {/* Missing GPS Coordinates Banner (right above the map) */}
      {missingGpsItems.length > 0 && (
        <div className="shrink-0 border-b border-warn-border bg-warn-soft/85">
          <button
            type="button"
            onClick={handleMissingGpsBannerTap}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11px] font-bold text-warn"
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <MapPinOff className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {missingGpsItems.length}{' '}
                {missingGpsItems.length === 1 ? 'shop missing' : 'shops missing'} GPS
                coordinates — tap to pin
              </span>
            </span>
            {missingGpsItems.length > 1 ? (
              missingListOpen ? (
                <ChevronUp className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              )
            ) : (
              <span className="shrink-0 rounded bg-surface px-1.5 py-0.5 text-[10px] font-bold text-warn">
                Pin →
              </span>
            )}
          </button>

          {missingListOpen && missingGpsItems.length > 1 && (
            <div className="divide-y divide-warn-border/60 border-t border-warn-border/60 bg-surface px-3">
              {missingGpsItems.map((m) => (
                <div
                  key={m.shop.id}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[12px] font-bold text-ink">{m.shop.name}</p>
                    <p className="truncate text-[10px] text-ink-muted">
                      {m.shop.zone || 'General Route'} · {routeStatusLabel(m.todayStatus)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMissingListOpen(false);
                      if (onEditShop) onEditShop(m.shop);
                      else onSelectShop(m);
                    }}
                    className="inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-lg border border-warn-border bg-warn-soft px-2.5 text-[10px] font-bold text-warn"
                  >
                    <MapPin className="h-3 w-3" />
                    Pin GPS
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Interactive Google Maps JS API Viewport + Floating Shop Preview Card */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {!isOnline ? (
          <div
            className={`flex flex-col items-center justify-center bg-surface-subtle px-5 text-center ${mapViewportClass}`}
          >
            <WifiOff className="h-7 w-7 text-warn" />
            <p className="mt-2 text-[14px] font-bold text-ink">Google Maps requires internet</p>
            <p className="mt-1 max-w-xs text-[12px] text-ink-muted">
              You are offline. Your pinned shop coordinates and visit statuses stay saved locally
              and can be updated below.
            </p>
          </div>
        ) : !trimmedKey ? (
          <div
            className={`flex flex-col items-center justify-center bg-surface-subtle px-5 text-center ${mapViewportClass}`}
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-accent-soft text-accent">
              <KeyRound className="h-5 w-5" />
            </div>
            <p className="mt-2.5 text-[14px] font-bold text-ink">
              Activate Multi-Pin Google Map
            </p>
            <p className="mt-1 max-w-sm text-[11px] leading-relaxed text-ink-muted">
              Enter your Google Maps JavaScript API key (also editable in Balance → Data →
              Enterprise) to plot all{' '}
              <strong className="text-ink tabular-nums">{pinnedItems.length}</strong> GPS-pinned
              shops simultaneously with storefront pins, shop name badges, and quick action cards.
            </p>
            {onSaveApiKey && (
              <div className="mt-3 flex w-full max-w-sm gap-1.5">
                <input
                  type="text"
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                  placeholder="Paste AIzaSy... API key"
                  aria-label="Google Maps JavaScript API Key"
                  className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-line-strong bg-surface px-3 text-[12px] font-mono text-ink focus:border-accent focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!keyDraft.trim() || savingKey}
                  onClick={() => void handleSaveKeySubmit()}
                  className="min-h-[40px] shrink-0 rounded-xl bg-accent px-4 text-[12px] font-bold text-surface disabled:opacity-45"
                >
                  {savingKey ? 'Saving...' : 'Save'}
                </button>
              </div>
            )}
          </div>
        ) : sdkError ? (
          <div
            className={`flex flex-col items-center justify-center bg-surface-subtle px-5 text-center ${mapViewportClass}`}
          >
            <AlertTriangle className="h-7 w-7 text-danger" />
            <p className="mt-2 text-[14px] font-bold text-ink">Could not load Google Maps</p>
            <p className="mt-1 max-w-sm text-[11px] text-ink-muted">{sdkError}</p>
            {onSaveApiKey && (
              <button
                type="button"
                onClick={() => setShowKeyForm(true)}
                className="mt-3 min-h-[38px] rounded-xl bg-accent px-4 text-[12px] font-bold text-surface"
              >
                Update API Key
              </button>
            )}
          </div>
        ) : (
          <div
            ref={mapContainerRef}
            className={mapViewportClass}
            aria-label="Interactive Google Maps route view"
          />
        )}

        {/* Loading indicator while JS API fetches */}
        {canLoadJsMap && !sdkReady && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-surface-subtle/80">
            <span className="rounded-full border border-line bg-surface px-3.5 py-1.5 text-[11px] font-bold text-ink-secondary shadow-sm">
              Loading interactive map...
            </span>
          </div>
        )}

        {/* Floating Tap-to-Open Bottom Preview Card */}
        {previewMetrics && (
          <div
            role="dialog"
            aria-label={`Shop preview: ${previewMetrics.shop.name}`}
            className="absolute inset-x-2.5 bottom-2.5 z-20 rounded-2xl border border-line-strong bg-surface p-3 shadow-lg"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-2.5">
                <span
                  className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-surface shadow-sm"
                  style={{
                    backgroundColor: SHOP_STATUS_COLORS[previewMetrics.todayStatus].fill,
                  }}
                >
                  <Store className="h-4 w-4" strokeWidth={2.2} />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="truncate text-[14px] font-extrabold text-ink">
                      {previewMetrics.shop.name}
                    </h3>
                    <span
                      className="rounded-full border px-2 py-0.5 text-[10px] font-bold"
                      style={{
                        backgroundColor:
                          SHOP_STATUS_COLORS[previewMetrics.todayStatus].badgeBg,
                        color: SHOP_STATUS_COLORS[previewMetrics.todayStatus].badgeText,
                        borderColor:
                          SHOP_STATUS_COLORS[previewMetrics.todayStatus].badgeBorder,
                      }}
                    >
                      {routeStatusLabel(previewMetrics.todayStatus)}
                      {previewMetrics.todayStatus === 'no_sale' &&
                      previewMetrics.todayVisit?.noSaleReason
                        ? ` · ${noSaleReasonLabel(previewMetrics.todayVisit.noSaleReason)}`
                        : ''}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] font-medium text-ink-secondary">
                    {previewMetrics.shop.zone || 'General Route'}
                    {previewMetrics.shop.notes ? ` · ${previewMetrics.shop.notes}` : ''}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => onSelectShop(previewMetrics)}
                  className="rounded-lg border border-line bg-surface-subtle px-2 py-1 text-[10px] font-bold text-ink-secondary"
                >
                  Info
                </button>
                <button
                  type="button"
                  aria-label="Close shop preview"
                  onClick={() => {
                    setPreviewShopId(null);
                    setPreviewLogVisitOpen(false);
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface-subtle text-ink-secondary"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Balance Row */}
            <div className="mt-2 flex items-center justify-between rounded-xl border border-line bg-surface-subtle/70 px-2.5 py-1.5 text-[11px]">
              <span className="font-semibold text-ink-muted">Outstanding Balance</span>
              <span
                className={`font-extrabold tabular-nums ${
                  previewBalanceUgx === 0
                    ? 'text-accent'
                    : previewOverdueUgx > 0
                      ? 'text-danger'
                      : 'text-warn'
                }`}
              >
                {previewBalanceUgx === 0
                  ? 'UGX 0 · Clear'
                  : `${formatUgx(previewBalanceUgx)}${previewOverdueUgx > 0 ? ' (Overdue)' : ''}`}
              </span>
            </div>

            {/* Inline Quick No-Sale Visit Reason Selector OR Action Buttons */}
            {previewLogVisitOpen ? (
              <div className="mt-2 space-y-1.5 rounded-xl border border-warn-border bg-warn-soft p-2">
                <div className="flex items-center justify-between text-[10px] font-bold uppercase text-warn">
                  <span>Log Visit — No Sale Reason</span>
                  <button
                    type="button"
                    onClick={() => setPreviewLogVisitOpen(false)}
                    className="text-ink-secondary"
                  >
                    Cancel
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {NO_SALE_REASON_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={markingId === previewMetrics.shop.id}
                      onClick={() => void handleQuickNoSale(previewMetrics.shop, opt.id)}
                      className="min-h-[34px] rounded-lg border border-warn-border bg-surface px-2 text-[11px] font-bold text-ink disabled:opacity-50"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {previewMetrics.todayStatus !== 'pending' &&
                  previewMetrics.todaySalesUgx === 0 && (
                    <button
                      type="button"
                      disabled={markingId === previewMetrics.shop.id}
                      onClick={async () => {
                        await handleQuickReset(previewMetrics.shop);
                        setPreviewLogVisitOpen(false);
                      }}
                      className="inline-flex min-h-[30px] w-full items-center justify-center gap-1 rounded-lg border border-line bg-surface text-[10px] font-bold text-ink-secondary"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset Status to Pending
                    </button>
                  )}
              </div>
            ) : (
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onToggleFullscreen(false);
                    onStartSaleForShop(previewMetrics.shop);
                  }}
                  className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl bg-accent px-2 text-[11px] font-bold text-surface active:bg-accent-hover"
                >
                  <ShoppingBag className="h-3.5 w-3.5" />
                  Sell (POS)
                </button>

                <button
                  type="button"
                  onClick={() => setPreviewLogVisitOpen(true)}
                  className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-warn-border bg-warn-soft px-2 text-[11px] font-bold text-warn"
                >
                  <ClipboardX className="h-3.5 w-3.5" />
                  Log Visit
                </button>

                {hasValidGps(previewMetrics.shop) ? (
                  <a
                    href={getGoogleMapsDirectionsUrl(
                      previewMetrics.shop.lat!,
                      previewMetrics.shop.lng!
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-accent-border bg-accent-soft px-2 text-[11px] font-bold text-accent"
                  >
                    <Navigation className="h-3.5 w-3.5" />
                    Navigate
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (onEditShop) onEditShop(previewMetrics.shop);
                    }}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-line bg-surface-subtle px-2 text-[11px] font-bold text-ink"
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    Pin GPS
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Quick-Jump / Full-Screen Checklist Deck */}
      <div
        className={`shrink-0 border-t border-line bg-surface ${
          isFullscreen ? 'pb-safe-nav' : ''
        }`}
      >
        {isFullscreen && (
          <div className="flex items-center justify-between px-3 py-2 text-[11px] font-semibold text-ink-secondary">
            <span className="tabular-nums">
              {items.length} shop{items.length === 1 ? '' : 's'} in filter
            </span>
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => setDeckExpanded((v) => !v)}
                className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-line bg-surface-subtle px-2.5 text-[10px] font-bold text-ink"
              >
                {deckExpanded ? (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" />
                    Hide List
                  </>
                ) : (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" />
                    All Stops ({items.length})
                  </>
                )}
              </button>
            )}
          </div>
        )}

        {isFullscreen && items.length === 0 && (
          <div className="border-t border-line px-3 py-3 text-center text-[12px] text-ink-muted">
            No shops in this filter yet. Tap <strong>+ Shop</strong> above to add one.
          </div>
        )}

        {isFullscreen && items.length > 0 && (
          <div
            className={
              deckExpanded
                ? 'max-h-[38dvh] space-y-2 overflow-y-auto border-t border-line bg-canvas p-2.5'
                : 'flex gap-2 overflow-x-auto border-t border-line bg-canvas px-3 py-2.5'
            }
          >
            {items.map((m) => {
              const { shop, todayStatus, todayVisit, todaySalesUgx } = m;
              const isFocused = shop.id === previewShopId;
              const showingNoSale = noSaleShopId === shop.id;
              const busy = markingId === shop.id;
              const statusColor = SHOP_STATUS_COLORS[todayStatus].fill;

              return (
                <article
                  key={shop.id}
                  className={`rounded-xl border bg-surface p-2.5 ${
                    deckExpanded ? 'w-full' : 'w-[252px] shrink-0'
                  } ${
                    isFocused ? 'border-accent ring-1 ring-accent/30' : 'border-line'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewShopId(shop.id);
                        if (gmapRef.current && hasValidGps(shop)) {
                          if (gmapRef.current.panTo) {
                            gmapRef.current.panTo({ lat: shop.lat!, lng: shop.lng! });
                          } else {
                            gmapRef.current.setCenter({ lat: shop.lat!, lng: shop.lng! });
                          }
                          gmapRef.current.setZoom(16);
                        }
                      }}
                      className="flex min-w-0 flex-1 items-start gap-2 text-left"
                    >
                      <span
                        className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-surface"
                        style={{ backgroundColor: statusColor }}
                      >
                        <Store className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-bold text-ink">{shop.name}</p>
                        <p className="truncate text-[10px] font-medium text-ink-muted">
                          {shop.zone || 'General'} · {routeStatusLabel(todayStatus)}
                          {!hasValidGps(shop) ? ' · No GPS' : ''}
                          {todayStatus === 'no_sale' && todayVisit?.noSaleReason
                            ? ` (${noSaleReasonLabel(todayVisit.noSaleReason)})`
                            : ''}
                          {todayStatus === 'sale' && todaySalesUgx > 0
                            ? ` · ${formatUgx(todaySalesUgx, false)}`
                            : ''}
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewShopId(shop.id);
                        onSelectShop(m);
                      }}
                      className="shrink-0 rounded-md border border-line bg-surface-subtle px-2 py-1 text-[10px] font-bold text-ink-secondary"
                    >
                      Info
                    </button>
                  </div>

                  {showingNoSale ? (
                    <div className="mt-2 space-y-1.5 rounded-lg border border-warn-border bg-warn-soft p-2">
                      <div className="flex items-center justify-between text-[10px] font-bold uppercase text-warn">
                        <span>Pick No-Sale Reason</span>
                        <button
                          type="button"
                          onClick={() => setNoSaleShopId(null)}
                          className="text-ink-secondary"
                        >
                          Cancel
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1">
                        {NO_SALE_REASON_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={busy}
                            onClick={() => void handleQuickNoSale(shop, opt.id)}
                            className="min-h-[32px] rounded-md border border-warn-border bg-surface px-1.5 text-[10px] font-bold text-ink disabled:opacity-50"
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onToggleFullscreen(false);
                          onStartSaleForShop(shop);
                        }}
                        className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg bg-accent px-2 text-[11px] font-bold text-surface active:bg-accent-hover"
                      >
                        <ShoppingBag className="h-3.5 w-3.5" />
                        Sell
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setPreviewShopId(shop.id);
                          setNoSaleShopId(shop.id);
                        }}
                        className={`inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-bold ${
                          todayStatus === 'no_sale'
                            ? 'border-warn-border bg-warn-soft text-warn'
                            : 'border-line bg-surface-subtle text-ink'
                        }`}
                      >
                        <ClipboardX className="h-3.5 w-3.5 text-warn" />
                        No Sale
                      </button>

                      {todayStatus !== 'pending' && todaySalesUgx === 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Reset ${shop.name} to Pending`}
                          onClick={() => void handleQuickReset(shop)}
                          className="inline-flex min-h-[34px] shrink-0 items-center justify-center rounded-lg border border-line bg-surface px-2 text-ink-secondary disabled:opacity-50"
                          title="Reset to Pending"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {/* Inline Mode Compact Shop Quick-Jump Chips */}
        {!isFullscreen && pinnedItems.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto bg-surface-subtle/60 px-3 py-2">
            {pinnedItems.map((m) => {
              const active = m.shop.id === previewShopId;
              const dotColor = SHOP_STATUS_COLORS[m.todayStatus].fill;
              return (
                <button
                  key={m.shop.id}
                  type="button"
                  onClick={() => {
                    setPreviewShopId(m.shop.id);
                    if (gmapRef.current && hasValidGps(m.shop)) {
                      if (gmapRef.current.panTo) {
                        gmapRef.current.panTo({ lat: m.shop.lat!, lng: m.shop.lng! });
                      } else {
                        gmapRef.current.setCenter({ lat: m.shop.lat!, lng: m.shop.lng! });
                      }
                      gmapRef.current.setZoom(16);
                    }
                  }}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    active
                      ? 'border-accent bg-accent text-surface'
                      : 'border-line bg-surface text-ink'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: active ? '#FFFFFF' : dotColor }}
                  />
                  {m.shop.name}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
