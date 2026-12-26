import type { Product, ProductPackBarcode } from '../types/domain';
import { safeMultiplier } from './units';

/**
 * Barcode domain helpers shared by Till/Sell scanning and Stock Control receiving.
 *
 * Hard rules (data integrity):
 * - A barcode is ALWAYS a trimmed string. It is never parsed with Number(), so leading
 *   zeros from EAN-8 / EAN-13 / UPC-A labels survive a round-trip to IndexedDB and back.
 * - Comparison is done on the normalized lowercase key so USB/Bluetooth laser scanners that
 *   emit different casing still resolve, while storage keeps the operator's exact digits.
 */

export const BARCODE_MIN_LENGTH = 4;
export const BARCODE_MAX_LENGTH = 64;

/** Trim control/edge whitespace only — never strip interior digits or leading zeros. */
export function normalizeBarcode(raw: string | null | undefined): string {
  return (raw ?? '').replace(/[\r\n\t]/g, '').trim();
}

/** Case-insensitive comparison key. Storage always keeps the normalized original string. */
export function barcodeKey(raw: string | null | undefined): string {
  return normalizeBarcode(raw).toLowerCase();
}

/** Loose sanity check for scanner / manual-entry payloads (rejects control characters). */
export function isValidBarcodePayload(raw: string | null | undefined): boolean {
  const code = normalizeBarcode(raw);
  if (code.length < BARCODE_MIN_LENGTH || code.length > BARCODE_MAX_LENGTH) return false;
  return !/[\u0000-\u001f\u007f]/.test(code);
}

/** True when the string is digits only (EAN / UPC / Code 128 numeric payloads). */
export function isNumericBarcode(raw: string | null | undefined): boolean {
  const code = normalizeBarcode(raw);
  return code.length > 0 && /^[0-9]+$/.test(code);
}

export function formatPackLabel(pack: ProductPackBarcode, unitsPerCase: number): string {
  const label = normalizeBarcode(pack.label ?? '');
  if (label) return label;
  const units = Math.max(1, Math.floor(pack.units || 1));
  if (units === safeMultiplier(unitsPerCase)) return `Carton (${units} pcs)`;
  return units === 1 ? 'Single Piece (1)' : `Pack (${units} pcs)`;
}

/** Sanitize stored pack barcodes: trimmed strings, whole units >= 1, no blanks. */
export function normalizePackBarcodes(
  packs: ProductPackBarcode[] | null | undefined
): ProductPackBarcode[] | undefined {
  if (!Array.isArray(packs)) return undefined;
  const cleaned: ProductPackBarcode[] = [];
  const seen = new Set<string>();
  for (const pack of packs) {
    if (!pack || typeof pack.barcode !== 'string') continue;
    const barcode = normalizeBarcode(pack.barcode);
    if (!barcode) continue;
    const key = barcodeKey(barcode);
    if (seen.has(key)) continue;
    seen.add(key);
    const units = Math.max(1, Math.floor(Number(pack.units) || 1));
    const label = normalizeBarcode(pack.label ?? '');
    cleaned.push(label ? { barcode, label, units } : { barcode, units });
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

export interface BarcodeMatch {
  product: Product;
  /** Null when the primary product barcode matched, otherwise the matched pack barcode */
  pack: ProductPackBarcode | null;
  /** Base loose units added by one scan of this barcode */
  units: number;
  /** Human label, e.g. "Carton (24 pcs)" or "Single Piece" */
  label: string;
  /** Exact normalized barcode that matched */
  barcode: string;
}

function matchFor(product: Product, barcode: string, pack: ProductPackBarcode | null): BarcodeMatch {
  const unitsPerCase = safeMultiplier(product.unitsPerCase);
  if (pack) {
    const units = Math.max(1, Math.floor(pack.units || 1));
    return {
      product,
      pack,
      units,
      label: formatPackLabel(pack, unitsPerCase),
      barcode,
    };
  }
  return {
    product,
    pack: null,
    units: 1,
    label: unitsPerCase === 1 ? 'Case (1 pc)' : 'Single Piece',
    barcode,
  };
}

/** All barcode entries (primary first, then pack barcodes) for a single product. */
export function productBarcodeEntries(
  product: Product
): Array<{ barcode: string; pack: ProductPackBarcode | null }> {
  const entries: Array<{ barcode: string; pack: ProductPackBarcode | null }> = [];
  const primary = normalizeBarcode(product.barcode ?? '');
  if (primary) entries.push({ barcode: primary, pack: null });
  for (const pack of product.packBarcodes ?? []) {
    const barcode = normalizeBarcode(pack.barcode);
    if (!barcode) continue;
    entries.push({ barcode, pack });
  }
  return entries;
}

/**
 * Resolve a scanned / typed barcode against the local offline product cache.
 * Primary barcodes win over pack barcodes across the whole catalog.
 */
export function findProductByBarcode(
  products: readonly Product[],
  raw: string
): BarcodeMatch | null {
  const key = barcodeKey(raw);
  if (!key || !isValidBarcodePayload(raw)) return null;

  for (const product of products) {
    const primary = normalizeBarcode(product.barcode ?? '');
    if (primary && barcodeKey(primary) === key) {
      return matchFor(product, primary, null);
    }
  }

  for (const product of products) {
    for (const pack of product.packBarcodes ?? []) {
      const barcode = normalizeBarcode(pack.barcode);
      if (barcode && barcodeKey(barcode) === key) {
        return matchFor(product, barcode, pack);
      }
    }
  }

  return null;
}

/**
 * Unique barcode guard: returns the existing owner of a barcode (primary or pack) so the
 * UI can block a duplicate and deep-link to that product instead.
 */
export function findBarcodeOwner(
  products: readonly Product[],
  raw: string,
  excludeProductId?: string
): BarcodeMatch | null {
  const key = barcodeKey(raw);
  if (!key) return null;
  for (const product of products) {
    if (excludeProductId && product.id === excludeProductId) continue;
    for (const entry of productBarcodeEntries(product)) {
      if (barcodeKey(entry.barcode) === key) {
        return matchFor(product, entry.barcode, entry.pack);
      }
    }
  }
  return null;
}

/** Convenience: does this product already carry this barcode (primary or pack)? */
export function productHasBarcode(product: Product, raw: string): boolean {
  const key = barcodeKey(raw);
  if (!key) return false;
  return productBarcodeEntries(product).some((entry) => barcodeKey(entry.barcode) === key);
}

/** Search helper — matches product name, category, #code AND any barcode payload. */
export function productMatchesBarcodeQuery(product: Product, raw: string): boolean {
  const key = barcodeKey(raw);
  if (!key) return false;
  return productBarcodeEntries(product).some((entry) => barcodeKey(entry.barcode) === key);
}

/** Count how many catalog SKUs already carry a barcode (for the Stock Control header). */
export function countBarcodedProducts(products: readonly Product[]): number {
  return products.reduce(
    (total, product) => (productBarcodeEntries(product).length > 0 ? total + 1 : total),
    0
  );
}

/* -------------------- USB / Bluetooth laser scanner (keyboard wedge) -------------------- */

export interface WedgeBufferState {
  buffer: string;
  lastKeyAt: number;
}

export interface WedgeOptions {
  /** Minimum payload length before an Enter key is accepted (default 4) */
  minLength?: number;
  /** Max gap between keystrokes in ms; slower human typing resets the buffer (default 90) */
  maxGapMs?: number;
}

export function createWedgeBufferState(): WedgeBufferState {
  return { buffer: '', lastKeyAt: 0 };
}

/**
 * Feed one physical keystroke into a keyboard-wedge buffer.
 *
 * Laser scanners emit a burst of characters then `Enter`. Human typing is slower, so a gap
 * larger than `maxGapMs` restarts the buffer and prevents accidental "scans".
 */
export function feedWedgeKeystroke(
  state: WedgeBufferState,
  key: string,
  at: number,
  options?: WedgeOptions
): { state: WedgeBufferState; code: string | null } {
  const minLength = options?.minLength ?? BARCODE_MIN_LENGTH;
  const maxGapMs = options?.maxGapMs ?? 90;

  if (key === 'Enter') {
    const code = normalizeBarcode(state.buffer);
    const accepted = code.length >= minLength && isValidBarcodePayload(code);
    return {
      state: createWedgeBufferState(),
      code: accepted ? code : null,
    };
  }

  if (key.length !== 1) {
    return { state, code: null };
  }

  const stale = at - state.lastKeyAt > maxGapMs;
  const nextBuffer = (stale ? '' : state.buffer) + key;
  return {
    state: { buffer: nextBuffer.slice(-BARCODE_MAX_LENGTH * 2), lastKeyAt: at },
    code: null,
  };
}
