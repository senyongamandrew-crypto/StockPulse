import type { RouteShopStatus } from '../types/domain';

export type GoogleMapLayer = 'roadmap' | 'satellite';

export const DEFAULT_KAMPALA_CENTER = { lat: 0.3476, lng: 32.5825 };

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

export interface GoogleMapsMapLike {
  setCenter(center: GoogleMapsLatLngLiteral): void;
  setZoom(zoom: number): void;
  setMapTypeId(typeId: string): void;
  fitBounds(bounds: GoogleMapsBoundsLike, padding?: number): void;
  getZoom(): number | undefined;
}

export interface GoogleMapsMarkerLike {
  setMap(map: GoogleMapsMapLike | null): void;
  addListener(event: string, handler: () => void): void;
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
