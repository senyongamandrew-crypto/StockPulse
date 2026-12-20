import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  KeyRound,
  LocateFixed,
  MapPin,
  Maximize2,
  Minimize2,
  Plus,
  RotateCcw,
  Satellite,
  Map as MapIcon,
  ShoppingBag,
  ClipboardX,
  WifiOff,
  AlertTriangle,
  Scan,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildGoogleMapsAppUrl,
  buildGoogleMapsEmbedUrl,
  buildSvgPinDataUrl,
  DEFAULT_KAMPALA_CENTER,
  loadGoogleMapsJsApi,
  type GoogleMapLayer,
  type GoogleMapsMapLike,
  type GoogleMapsMarkerLike,
} from '../domain/googleMaps';
import { formatUgx } from '../domain/format';
import {
  NO_SALE_REASON_OPTIONS,
  noSaleReasonLabel,
  routeStatusLabel,
  type ShopMetrics,
} from '../domain/route';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { NoSaleReason, Shop } from '../types/domain';

interface RouteMapProps {
  items: ShopMetrics[];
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
  onStartSaleForShop: (shop: Shop) => void;
  onLogNoSale: (shop: Shop, reason: NoSaleReason, note?: string) => Promise<void>;
  onResetToday: (shop: Shop) => Promise<void>;
  onAddShop?: () => void;
  onLocateMe: () => void;
}

export function RouteMap({
  items,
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
  onStartSaleForShop,
  onLogNoSale,
  onResetToday,
  onAddShop,
  onLocateMe,
}: RouteMapProps) {
  const { isOnline } = useOnlineStatus();
  const [layer, setLayer] = useState<GoogleMapLayer>('roadmap');
  const [focusedShopId, setFocusedShopId] = useState<string | null>(selectedShopId);
  const [showKeyForm, setShowKeyForm] = useState(false);
  const [keyDraft, setKeyDraft] = useState(googleMapsApiKey);
  const [sdkError, setSdkError] = useState<string | null>(null);
  const [sdkReady, setSdkReady] = useState(false);
  const [deckExpanded, setDeckExpanded] = useState(false);
  const [noSaleShopId, setNoSaleShopId] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const gmapRef = useRef<GoogleMapsMapLike | null>(null);
  const markersRef = useRef<GoogleMapsMarkerLike[]>([]);
  const userMarkerRef = useRef<GoogleMapsMarkerLike | null>(null);

  const trimmedKey = googleMapsApiKey.trim();
  const useJsSdk = Boolean(trimmedKey) && isOnline && !sdkError;

  // Lock page scroll & support Escape key when full-screen map is active
  useEffect(() => {
    if (!isFullscreen) {
      setDeckExpanded(false);
      setNoSaleShopId(null);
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

  useEffect(() => {
    if (selectedShopId) setFocusedShopId(selectedShopId);
  }, [selectedShopId]);

  const pinnedItems = useMemo(
    () => items.filter((i) => i.shop.lat !== null && i.shop.lng !== null),
    [items]
  );

  // Focus coordinate for keyless Google Maps embed + "Open in Google Maps"
  const focusPoint = useMemo(() => {
    if (focusedShopId) {
      const m = pinnedItems.find((i) => i.shop.id === focusedShopId);
      if (m) return { lat: m.shop.lat!, lng: m.shop.lng!, zoom: 16, label: m.shop.name };
    }
    if (pinnedItems.length > 0) {
      const first = pinnedItems[0];
      return { lat: first.shop.lat!, lng: first.shop.lng!, zoom: 14, label: first.shop.name };
    }
    if (userLocation) {
      return { lat: userLocation.lat, lng: userLocation.lng, zoom: 15, label: 'Your GPS Location' };
    }
    return {
      lat: DEFAULT_KAMPALA_CENTER.lat,
      lng: DEFAULT_KAMPALA_CENTER.lng,
      zoom: 13,
      label: 'Kampala, Uganda',
    };
  }, [focusedShopId, pinnedItems, userLocation]);

  // Reset SDK state when key or fullscreen container changes
  useEffect(() => {
    setSdkError(null);
    setSdkReady(false);
    gmapRef.current = null;
  }, [trimmedKey, isFullscreen]);

  // Load & initialize Google Maps JS API when key is configured
  useEffect(() => {
    if (!trimmedKey || !isOnline || sdkError) return;
    let cancelled = false;

    const prevAuthFail = window.gm_authFailure;
    window.gm_authFailure = () => {
      if (!cancelled) {
        setSdkError(
          'Google Maps rejected this API key. Switched to standard Google Maps embed.'
        );
      }
    };

    loadGoogleMapsJsApi(trimmedKey)
      .then((google) => {
        if (cancelled || !mapContainerRef.current) return;
        const map = new google.maps.Map(mapContainerRef.current, {
          center: { lat: focusPoint.lat, lng: focusPoint.lng },
          zoom: focusPoint.zoom,
          mapTypeId: layer === 'satellite' ? 'hybrid' : 'roadmap',
          disableDefaultUI: true,
          zoomControl: true,
          fullscreenControl: false,
          mapTypeControl: false,
          streetViewControl: false,
        });
        gmapRef.current = map;
        setSdkReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setSdkError(
            err instanceof Error
              ? `${err.message} Switched to standard Google Maps embed.`
              : 'Could not load Google Maps JS SDK.'
          );
        }
      });

    return () => {
      cancelled = true;
      window.gm_authFailure = prevAuthFail;
      markersRef.current.forEach((m) => m.setMap(null));
      markersRef.current = [];
      if (userMarkerRef.current) {
        userMarkerRef.current.setMap(null);
        userMarkerRef.current = null;
      }
      gmapRef.current = null;
    };
    // Re-init when key/connectivity/error/fullscreen changes (container remounts on fullscreen toggle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimmedKey, isOnline, sdkError, isFullscreen]);

  useEffect(() => {
    if (!gmapRef.current || !sdkReady) return;
    gmapRef.current.setMapTypeId(layer === 'satellite' ? 'hybrid' : 'roadmap');
  }, [layer, sdkReady]);

  const fitAllAreaShops = () => {
    const map = gmapRef.current;
    const google = window.google;
    if (!map || !google?.maps) return;
    const bounds = new google.maps.LatLngBounds();
    let count = 0;
    for (const m of pinnedItems) {
      bounds.extend({ lat: m.shop.lat!, lng: m.shop.lng! });
      count += 1;
    }
    if (userLocation) {
      bounds.extend(userLocation);
      count += 1;
    }
    if (count === 1) {
      map.setCenter(
        pinnedItems[0]
          ? { lat: pinnedItems[0].shop.lat!, lng: pinnedItems[0].shop.lng! }
          : userLocation!
      );
      map.setZoom(15);
    } else if (count > 1) {
      map.fitBounds(bounds, 44);
    }
  };

  // Draw all numbered Green / Amber / Grey shop pins & re-fit whenever the area filter changes
  useEffect(() => {
    const map = gmapRef.current;
    const google = window.google;
    if (!map || !google?.maps || !sdkReady) return;

    markersRef.current.forEach((m) => m.setMap(null));
    markersRef.current = [];

    for (const metrics of pinnedItems) {
      const { shop, todayStatus } = metrics;
      const isSelected = shop.id === (selectedShopId ?? focusedShopId);
      const size = isSelected ? 38 : 30;
      const marker = new google.maps.Marker({
        position: { lat: shop.lat!, lng: shop.lng! },
        map,
        title: `#${shop.routeOrder} ${shop.name}`,
        zIndex: isSelected ? 500 : todayStatus === 'pending' ? 100 : 200,
        icon: {
          url: buildSvgPinDataUrl(shop.routeOrder, todayStatus, isSelected),
          scaledSize: new google.maps.Size(size, size + 6),
          anchor: new google.maps.Point(size / 2, size + 6),
        },
      });
      marker.addListener('click', () => {
        setFocusedShopId(shop.id);
        onSelectShop(metrics);
      });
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
        zIndex: 600,
        path: google.maps.SymbolPath.CIRCLE,
        fillColor: '#1E4325',
        fillOpacity: 1,
        strokeColor: '#FFFFFF',
        strokeWeight: 3,
        scale: 7,
      });
    }
  }, [pinnedItems, selectedShopId, focusedShopId, userLocation, sdkReady, onSelectShop]);

  // Auto-fit bounds to all shops in the selected area when filter/fullscreen changes
  useEffect(() => {
    if (!sdkReady) return;
    fitAllAreaShops();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sdkReady, routeFilter, isFullscreen]);

  const embedUrl = useMemo(
    () =>
      buildGoogleMapsEmbedUrl({
        lat: focusPoint.lat,
        lng: focusPoint.lng,
        zoom: focusPoint.zoom,
        layer,
      }),
    [focusPoint.lat, focusPoint.lng, focusPoint.zoom, layer]
  );

  const openGoogleUrl = useMemo(
    () => buildGoogleMapsAppUrl({ lat: focusPoint.lat, lng: focusPoint.lng }),
    [focusPoint.lat, focusPoint.lng]
  );

  const handleCenterGps = () => {
    setFocusedShopId(null);
    if (gmapRef.current && userLocation) {
      gmapRef.current.setCenter(userLocation);
      gmapRef.current.setZoom(16);
    }
    onLocateMe();
  };

  const handleQuickNoSale = async (shop: Shop, reason: NoSaleReason) => {
    setMarkingId(shop.id);
    try {
      await onLogNoSale(shop, reason);
      setNoSaleShopId(null);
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

  // Counts for the currently filtered area
  const areaSale = items.filter((m) => m.todayStatus === 'sale').length;
  const areaNoSale = items.filter((m) => m.todayStatus === 'no_sale').length;
  const areaPending = items.filter((m) => m.todayStatus === 'pending').length;

  const wrapperClass = isFullscreen
    ? 'fixed inset-0 z-40 flex flex-col bg-canvas'
    : 'overflow-hidden rounded-2xl border border-line bg-surface';

  const mapViewportClass = isFullscreen ? 'min-h-0 flex-1 w-full bg-surface-subtle' : 'h-[360px] w-full bg-surface-subtle';

  return (
    <div className={wrapperClass}>
      {/* Top Toolbar (Full-Screen Cockpit Header when expanded, sleek card header when inline) */}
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
            <span className="truncate text-[12px] font-bold text-ink">Google Maps</span>
            <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold text-accent">
              {useJsSdk ? 'Multi-Pin' : 'Embed'}
            </span>
          </div>

          <div className="flex items-center gap-1">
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

            {useJsSdk && pinnedItems.length > 0 && (
              <button
                type="button"
                onClick={fitAllAreaShops}
                aria-label="Fit all shops in this area"
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-line bg-surface-subtle px-2 text-[10px] font-bold text-ink"
                title="Fit all shops in area"
              >
                <Scan className="h-3 w-3 text-accent" />
                Fit
              </button>
            )}

            <button
              type="button"
              onClick={handleCenterGps}
              aria-label="Center Google Map on current GPS location"
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-line bg-surface-subtle px-2 text-[10px] font-bold text-accent"
            >
              <LocateFixed className="h-3 w-3" />
              GPS
            </button>

            <a
              href={openGoogleUrl}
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
                className="inline-flex min-h-[32px] items-center justify-center rounded-lg border border-line bg-surface-subtle px-2 text-ink-secondary"
                title="Configure Google Maps API Key for multi-pin markers"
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

        {/* Full-Screen Area Filter + "+ Add Shop" Bar */}
        {isFullscreen && (
          <div className="flex items-center gap-2">
            <select
              aria-label="Filter shops by area on full screen map"
              value={routeFilter}
              onChange={(e) => {
                setFocusedShopId(null);
                onChangeRouteFilter(e.target.value);
              }}
              className="min-h-[38px] min-w-0 flex-1 rounded-lg border border-line bg-surface-subtle px-2.5 text-[12px] font-bold text-ink focus:border-accent focus:outline-none"
            >
              <option value="all">All Areas ({totalShopsCount})</option>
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

      {/* Optional Google Maps API Key Bar */}
      {showKeyForm && onSaveApiKey && (
        <div className="shrink-0 space-y-1.5 border-b border-line bg-surface-subtle p-3">
          <p className="text-[11px] font-bold text-ink">
            Google Maps JavaScript API Key (Optional)
          </p>
          <p className="text-[10px] leading-snug text-ink-muted">
            Standard Google Maps Embed works right away with zero key. Paste your own Google Maps
            API key to unlock simultaneous numbered Green/Amber/Grey pins for every shop in the
            area directly on the map.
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
              onClick={async () => {
                await onSaveApiKey(keyDraft.trim());
                setShowKeyForm(false);
              }}
              className="min-h-[36px] shrink-0 rounded-lg bg-accent px-3 text-[11px] font-bold text-surface"
            >
              Save
            </button>
          </div>
        </div>
      )}

      {/* SDK Warning Banner */}
      {sdkError && (
        <div className="flex shrink-0 items-start gap-1.5 border-b border-warn-border bg-warn-soft px-3 py-2 text-[11px] font-semibold text-warn">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{sdkError}</span>
        </div>
      )}

      {/* Map Viewport (expands to fill whole screen in fullscreen mode) */}
      {!isOnline ? (
        <div
          className={`flex flex-col items-center justify-center bg-surface-subtle px-5 text-center ${
            isFullscreen ? 'min-h-0 flex-1' : 'h-[300px]'
          }`}
        >
          <WifiOff className="h-7 w-7 text-warn" />
          <p className="mt-2 text-[14px] font-bold text-ink">Google Maps requires internet</p>
          <p className="mt-1 max-w-xs text-[12px] text-ink-muted">
            You are offline. You can still mark every shop&apos;s status right below — all GPS
            coordinates and visit statuses save locally in IndexedDB.
          </p>
        </div>
      ) : useJsSdk ? (
        <div
          ref={mapContainerRef}
          className={mapViewportClass}
          aria-label="Interactive Google Maps route view"
        />
      ) : (
        <iframe
          key={`${focusPoint.lat},${focusPoint.lng},${focusPoint.zoom},${layer},${isFullscreen ? 'fs' : 'in'}`}
          title={`Google Maps — ${focusPoint.label}`}
          src={embedUrl}
          className={`block border-0 ${mapViewportClass}`}
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          allowFullScreen
        />
      )}

      {/* Bottom Interactive Area Shops & 1-Tap Status Marking Deck */}
      <div
        className={`shrink-0 border-t border-line bg-surface ${
          isFullscreen ? 'pb-safe-nav' : ''
        }`}
      >
        {/* Area Legend + Expandable All-Stops Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px] font-semibold text-ink-secondary">
          <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-accent" />
              Sale ({areaSale})
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-warn" />
              No Sale ({areaNoSale})
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-ink-muted" />
              Pending ({areaPending})
            </span>
          </div>

          {items.length > 0 && isFullscreen && (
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
                  Mark All ({items.length})
                </>
              )}
            </button>
          )}

          {!isFullscreen && (
            <span className="tabular-nums text-[10px] font-bold text-ink-muted">
              {pinnedItems.length} pinned · {focusPoint.label}
            </span>
          )}
        </div>

        {/* Full-Screen Shop Cards (Swipeable Horizontal Strip OR Expanded Vertical Checklist) */}
        {isFullscreen && items.length === 0 && (
          <div className="border-t border-line px-3 py-3 text-center text-[12px] text-ink-muted">
            No shops in this area yet. Tap <strong>+ Shop</strong> above to pin a shop here.
          </div>
        )}

        {isFullscreen && items.length > 0 && (
          <div
            className={
              deckExpanded
                ? 'max-h-[42dvh] space-y-2 overflow-y-auto border-t border-line bg-canvas p-2.5'
                : 'flex gap-2 overflow-x-auto border-t border-line bg-canvas px-3 py-2.5'
            }
          >
            {items.map((m) => {
              const { shop, todayStatus, todayVisit, todaySalesUgx } = m;
              const isFocused = shop.id === focusedShopId;
              const showingNoSale = noSaleShopId === shop.id;
              const busy = markingId === shop.id;
              const dotClass =
                todayStatus === 'sale'
                  ? 'bg-accent'
                  : todayStatus === 'no_sale'
                    ? 'bg-warn'
                    : 'bg-ink-muted';

              return (
                <article
                  key={shop.id}
                  className={`rounded-xl border bg-surface p-2.5 ${
                    deckExpanded ? 'w-full' : 'w-[260px] shrink-0'
                  } ${
                    isFocused
                      ? 'border-accent ring-1 ring-accent/30'
                      : 'border-line'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setFocusedShopId(shop.id);
                        if (gmapRef.current && shop.lat !== null && shop.lng !== null) {
                          gmapRef.current.setCenter({ lat: shop.lat, lng: shop.lng });
                          gmapRef.current.setZoom(16);
                        }
                      }}
                      className="flex min-w-0 flex-1 items-start gap-2 text-left"
                    >
                      <span
                        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold text-surface tabular-nums ${dotClass}`}
                      >
                        {shop.routeOrder}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-bold text-ink">{shop.name}</p>
                        <p className="truncate text-[10px] font-medium text-ink-muted">
                          {shop.zone || 'General'} · {routeStatusLabel(todayStatus)}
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
                        setFocusedShopId(shop.id);
                        onSelectShop(m);
                      }}
                      className="shrink-0 rounded-md border border-line bg-surface-subtle px-2 py-1 text-[10px] font-bold text-ink-secondary"
                    >
                      Info
                    </button>
                  </div>

                  {/* 1-Tap Inline Status Buttons */}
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
                        Sale
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setFocusedShopId(shop.id);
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

        {/* Inline Mode Compact Quick-Jump Strip */}
        {!isFullscreen && pinnedItems.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto border-t border-line bg-surface-subtle/60 px-3 py-2">
            {pinnedItems.map((m) => {
              const active = m.shop.id === focusedShopId;
              const dotColor =
                m.todayStatus === 'sale'
                  ? 'bg-accent'
                  : m.todayStatus === 'no_sale'
                    ? 'bg-warn'
                    : 'bg-ink-muted';
              return (
                <button
                  key={m.shop.id}
                  type="button"
                  onClick={() => {
                    setFocusedShopId(m.shop.id);
                    onSelectShop(m);
                  }}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    active
                      ? 'border-accent bg-accent text-surface'
                      : 'border-line bg-surface text-ink'
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${active ? 'bg-surface' : dotColor}`} />
                  #{m.shop.routeOrder} {m.shop.name}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
