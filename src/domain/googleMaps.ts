import type { RouteShopStatus } from '../types/domain';

export type GoogleMapLayer = 'roadmap' | 'satellite';

export const DEFAULT_KAMPALA_CENTER = { lat: 0.3476, lng: 32.5825 };

/** Status color tokens shared between Route Map legend and custom SVG storefront pins */
export const SHOP_STATUS_COLORS: Record<
  RouteShopStatus,
  { fill: string; outerStroke: string; badgeBg: string; badgeText: string; badgeBorder: string }
> = {
  sale: {
    fill: '#16A34A',
    outerStroke: '#14532D',
    badgeBg: '#DCFCE7',
    badgeText: '#15803D',
    badgeBorder: '#86EFAC',
  },
  no_sale: {
    fill: '#D97706',
    outerStroke: '#92400E',
    badgeBg: '#FEF3C7',
    badgeText: '#B45309',
    badgeBorder: '#FCD34D',
  },
  pending: {
    fill: '#DC2626',
    outerStroke: '#7F1D1D',
    badgeBg: '#FEE2E2',
    badgeText: '#B91C1C',
    badgeBorder: '#FCA5A5',
  },
};

export function hasValidGps(shop: { lat: number | null; lng: number | null }): boolean {
  return (
    typeof shop.lat === 'number' &&
    typeof shop.lng === 'number' &&
    Number.isFinite(shop.lat) &&
    Number.isFinite(shop.lng) &&
    Math.abs(shop.lat) <= 90 &&
    Math.abs(shop.lng) <= 180
  );
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function truncatePinLabel(name: string, maxLen = 18): string {
  const clean = name.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/**
 * Custom SVG marker icon with a clear storefront/shop icon inside a color-coded pin
 * plus an optional compact shop name badge anchored right beneath the pin tip.
 * Works on every Google Maps JS API key with no mapId / AdvancedMarkerElement required.
 */
export function buildStorefrontPinIcon(params: {
  name: string;
  status: RouteShopStatus;
  selected?: boolean;
  showLabel?: boolean;
}): {
  url: string;
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
} {
  const { name, status, selected = false, showLabel = true } = params;
  const palette = SHOP_STATUS_COLORS[status];
  const pinW = selected ? 42 : 34;
  const pinH = selected ? 48 : 40;
  const tipY = pinH + 2;

  const shortName = truncatePinLabel(name, selected ? 22 : 17);
  const labelW = showLabel && shortName ? Math.max(58, Math.min(148, Math.round(shortName.length * 6.4 + 16))) : 0;
  const labelH = showLabel && shortName ? 20 : 0;
  const gap = showLabel && shortName ? 3 : 0;

  const width = Math.max(pinW + 8, labelW + 8);
  const height = tipY + gap + labelH + 4;
  const cx = width / 2;
  const pinX = cx - pinW / 2;
  const pinScale = pinW / 36;

  // High-contrast outer border especially crisp for unvisited Pending red pins
  const outerBorderColor = status === 'pending' ? palette.outerStroke : '#0F172A';
  const outerOpacity = status === 'pending' ? 0.85 : 0.25;
  const innerStrokeWidth = selected ? 2.8 : 2.1;

  // Crisp symmetrical storefront/shop icon centered at x=18 inside pin head (awning + walls + door + window)
  const storefrontIcon = `
    <g fill="#FFFFFF" stroke="none">
      <path d="M11 11h14l1.5 3.6a2.125 2.125 0 0 1-4.25 0 2.125 2.125 0 0 1-4.25 0 2.125 2.125 0 0 1-4.25 0 2.125 2.125 0 0 1-4.25 0L11 11z"/>
      <path d="M11.5 17.8h13v5.9a.9.9 0 0 1-.9.9h-7.2v-4.1h-3v4.1h-1a.9.9 0 0 1-.9-.9v-5.9z"/>
      <rect x="18.2" y="19.3" width="4.4" height="2.9" rx="0.5" fill="${palette.fill}"/>
    </g>
  `;

  const labelSvg =
    showLabel && shortName
      ? `
    <g>
      <rect x="${(cx - labelW / 2 + 0.5).toFixed(1)}" y="${(tipY + gap + 1).toFixed(1)}" width="${labelW}" height="${labelH}" rx="10" fill="rgba(15,23,42,0.18)"/>
      <rect x="${(cx - labelW / 2).toFixed(1)}" y="${(tipY + gap).toFixed(1)}" width="${labelW}" height="${labelH}" rx="10" fill="#FFFFFF" stroke="${
        selected ? palette.outerStroke : palette.fill
      }" stroke-width="${selected ? 2 : 1.4}"/>
      <text x="${cx.toFixed(1)}" y="${(tipY + gap + 13.5).toFixed(1)}" text-anchor="middle" fill="#161B17" font-family="Inter,Arial,sans-serif" font-size="10.5" font-weight="700">${escapeXml(
        shortName
      )}</text>
    </g>`
      : '';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <g transform="translate(${pinX.toFixed(1)}, 2) scale(${pinScale.toFixed(3)})">
      <path d="M18 1.5C9.44 1.5 2.5 8.44 2.5 17c0 10.6 15.5 23.5 15.5 23.5S33.5 27.6 33.5 17C33.5 8.44 26.56 1.5 18 1.5z" fill="none" stroke="${outerBorderColor}" stroke-opacity="${outerOpacity}" stroke-width="${
        status === 'pending' ? 4.8 : 3.2
      }" stroke-linejoin="round"/>
      <path d="M18 1.5C9.44 1.5 2.5 8.44 2.5 17c0 10.6 15.5 23.5 15.5 23.5S33.5 27.6 33.5 17C33.5 8.44 26.56 1.5 18 1.5z" fill="${palette.fill}" stroke="#FFFFFF" stroke-width="${innerStrokeWidth}" stroke-linejoin="round"/>
      ${storefrontIcon}
    </g>
    ${labelSvg}
  </svg>`;

  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    width,
    height,
    anchorX: cx,
    anchorY: tipY,
  };
}

/**
 * Official Google Maps keyless embed URL (`output=embed`).
 * Renders the real Google Map (roads, labels, Kampala streets, or satellite imagery)
 * with no API key required. Note: keyless embeds focus a single coordinate/query at a time.
 */
export function buildGoogleMapsEmbedUrl(params: {
  lat: number;
  lng: number;
  zoom?: number;
  layer?: GoogleMapLayer;
}): string {
  const lat = Number(params.lat.toFixed(6));
  const lng = Number(params.lng.toFixed(6));
  const z = params.zoom ?? 15;
  const t = params.layer === 'satellite' ? 'k' : 'm';
  return `https://maps.google.com/maps?q=${lat},${lng}&z=${z}&t=${t}&output=embed`;
}

/**
 * Direct link to open a coordinate or search query in the native Google Maps app / browser.
 */
export function buildGoogleMapsAppUrl(params: { lat: number; lng: number }): string {
  const lat = Number(params.lat.toFixed(6));
  const lng = Number(params.lng.toFixed(6));
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

export function buildSvgPinDataUrl(
  order: number,
  status: RouteShopStatus,
  selected: boolean
): string {
  const fill =
    status === 'sale' ? '#1E4325' : status === 'no_sale' ? '#D97706' : '#5E6860';
  const size = selected ? 38 : 30;
  const height = size + 6;
  const strokeWidth = selected ? 3 : 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 38" width="${size}" height="${height}"><path d="M16 1C7.716 1 1 7.716 1 16c0 10.5 15 21 15 21s15-10.5 15-21C31 7.716 24.284 1 16 1z" fill="${fill}" stroke="#FFFFFF" stroke-width="${strokeWidth}"/><text x="16" y="20" text-anchor="middle" fill="#FFFFFF" font-family="Inter,Arial,sans-serif" font-size="12" font-weight="800">${order}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

/* -------------------- Minimal Google Maps JS API types & loader -------------------- */

export interface GoogleMapsLatLngLiteral {
  lat: number;
  lng: number;
}

export interface GoogleMapsBoundsLike {
  extend(point: GoogleMapsLatLngLiteral): void;
}

export interface GoogleMapsPaddingLike {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

export interface GoogleMapsListenerHandle {
  remove(): void;
}

export interface GoogleMapsMapLike {
  setCenter(center: GoogleMapsLatLngLiteral): void;
  panTo?(center: GoogleMapsLatLngLiteral): void;
  setZoom(zoom: number): void;
  setMapTypeId(typeId: string): void;
  fitBounds(bounds: GoogleMapsBoundsLike, padding?: number | GoogleMapsPaddingLike): void;
  getZoom(): number | undefined;
  addListener?(event: string, handler: () => void): GoogleMapsListenerHandle;
}

export interface GoogleMapsMarkerLike {
  setMap(map: GoogleMapsMapLike | null): void;
  addListener(event: string, handler: () => void): GoogleMapsListenerHandle | void;
}

export interface GoogleMapsGlobal {
  maps: {
    Map: new (
      container: HTMLElement,
      options: {
        center: GoogleMapsLatLngLiteral;
        zoom: number;
        mapTypeId?: string;
        disableDefaultUI?: boolean;
        zoomControl?: boolean;
        streetViewControl?: boolean;
        fullscreenControl?: boolean;
        mapTypeControl?: boolean;
      }
    ) => GoogleMapsMapLike;
    Marker: new (options: {
      position: GoogleMapsLatLngLiteral;
      map: GoogleMapsMapLike;
      title?: string;
      zIndex?: number;
      icon?: {
        url: string;
        scaledSize?: { width: number; height: number };
        anchor?: { x: number; y: number };
      };
      path?: number;
      fillColor?: string;
      fillOpacity?: number;
      strokeColor?: string;
      strokeWeight?: number;
      scale?: number;
    }) => GoogleMapsMarkerLike;
    LatLngBounds: new () => GoogleMapsBoundsLike;
    Size: new (width: number, height: number) => { width: number; height: number };
    Point: new (x: number, y: number) => { x: number; y: number };
    SymbolPath: { CIRCLE: number };
  };
}

declare global {
  interface Window {
    google?: GoogleMapsGlobal;
    gm_authFailure?: () => void;
    __stockpulseGmapsInit?: () => void;
  }
}

let loadedKey: string | null = null;
let loadPromise: Promise<GoogleMapsGlobal> | null = null;

/**
 * Dynamically load the official Google Maps JavaScript API for multi-pin interactive routes.
 * Reuses the loaded script if the API key matches.
 */
export function loadGoogleMapsJsApi(apiKey: string): Promise<GoogleMapsGlobal> {
  const key = apiKey.trim();
  if (!key) {
    return Promise.reject(new Error('Google Maps API key is required.'));
  }

  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Maps can only load in a browser.'));
  }

  if (window.google?.maps && loadedKey === key) {
    return Promise.resolve(window.google);
  }

  if (loadPromise && loadedKey === key) {
    return loadPromise;
  }

  // Remove any previously injected script for a different key
  const prev = document.getElementById('stockpulse-gmaps-sdk');
  if (prev) prev.remove();

  loadedKey = key;
  loadPromise = new Promise<GoogleMapsGlobal>((resolve, reject) => {
    window.__stockpulseGmapsInit = () => {
      if (window.google?.maps) {
        resolve(window.google);
      } else {
        loadPromise = null;
        reject(new Error('Google Maps SDK loaded without initializing maps namespace.'));
      }
    };

    const script = document.createElement('script');
    script.id = 'stockpulse-gmaps-sdk';
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
      key
    )}&v=weekly&callback=__stockpulseGmapsInit`;
    script.onerror = () => {
      loadPromise = null;
      loadedKey = null;
      reject(new Error('Could not reach Google Maps. Check internet connection or API key.'));
    };
    document.head.appendChild(script);
  });

  return loadPromise;
}
