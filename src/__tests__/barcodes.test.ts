import { describe, expect, it } from 'vitest';
import {
  barcodeKey,
  countBarcodedProducts,
  createWedgeBufferState,
  feedWedgeKeystroke,
  findBarcodeOwner,
  findProductByBarcode,
  isValidBarcodePayload,
  normalizeBarcode,
  normalizePackBarcodes,
  productMatchesBarcodeQuery,
} from '../domain/barcodes';
import type { Product } from '../types/domain';

const now = '2026-12-26T06:00:00.000Z';

function makeProduct(overrides: Partial<Product> & Pick<Product, 'id' | 'code' | 'name'>): Product {
  return {
    category: 'Juices & Water',
    cesPrice: 10000,
    outPrice: 1000,
    unitsPerCase: 12,
    isUnitsPerCaseCustom: false,
    isBuiltIn: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const oner = makeProduct({
  id: 'sku-01',
  code: 1,
  name: 'Oner Apple 500ml',
  barcode: '0001234567895',
  packBarcodes: [{ barcode: '4006381333931', label: 'Carton (12 pcs)', units: 12 }],
});

const rockBoom = makeProduct({
  id: 'sku-04',
  code: 4,
  name: 'Rock boom 500ml',
  barcode: '6001234500011',
});

describe('Barcode normalization & offline lookup', () => {
  it('keeps leading zeros and trims whitespace without ever parsing numbers', () => {
    expect(normalizeBarcode('  0001234567895  ')).toBe('0001234567895');
    expect(normalizeBarcode('0001234567895\r\n')).toBe('0001234567895');
    expect(normalizeBarcode(undefined)).toBe('');
    expect(barcodeKey('  0001234567895 ')).toBe('0001234567895');
    expect(String(Number('0001234567895'))).not.toBe('0001234567895');
  });

  it('validates scanner payload shape and rejects control characters', () => {
    expect(isValidBarcodePayload('0001234567895')).toBe(true);
    expect(isValidBarcodePayload('123')).toBe(false);
    expect(isValidBarcodePayload('abc\u0001def')).toBe(false);
    expect(isValidBarcodePayload('SKU-ABC-123')).toBe(true);
  });

  it('resolves primary barcodes, case-insensitively, to 1 base unit', () => {
    const match = findProductByBarcode([oner, rockBoom], '0001234567895');
    expect(match?.product.id).toBe('sku-01');
    expect(match?.pack).toBeNull();
    expect(match?.units).toBe(1);
    expect(match?.label).toBe('Single Piece');

    expect(findProductByBarcode([oner], 'sku-abc-123')).toBeNull();
    expect(findProductByBarcode([rockBoom], '6001234500011')?.product.name).toBe('Rock boom 500ml');
    expect(findProductByBarcode([oner, rockBoom], '9999999999999')).toBeNull();
  });

  it('resolves pack barcodes to the exact package unit count', () => {
    const match = findProductByBarcode([oner, rockBoom], '4006381333931');
    expect(match?.product.id).toBe('sku-01');
    expect(match?.pack?.units).toBe(12);
    expect(match?.units).toBe(12);
    expect(match?.label).toBe('Carton (12 pcs)');
  });

  it('guards unique barcodes across primary and pack entries with self-exclusion', () => {
    expect(findBarcodeOwner([oner, rockBoom], '6001234500011')?.product.id).toBe('sku-04');
    expect(findBarcodeOwner([oner, rockBoom], '4006381333931')?.product.id).toBe('sku-01');
    expect(findBarcodeOwner([oner, rockBoom], '6001234500011', 'sku-04')).toBeNull();
    expect(findBarcodeOwner([oner, rockBoom], '0000000000000')).toBeNull();
  });

  it('matches barcodes in catalog search and counts barcoded SKUs', () => {
    expect(productMatchesBarcodeQuery(oner, '4006381333931')).toBe(true);
    expect(productMatchesBarcodeQuery(oner, 'Rock boom')).toBe(false);
    expect(countBarcodedProducts([oner, rockBoom])).toBe(2);
    expect(countBarcodedProducts([oner, makeProduct({ id: 'x', code: 9, name: 'No code' })])).toBe(
      1
    );
  });

  it('sanitizes pack barcode drafts (dedupe, trim, whole units)', () => {
    const cleaned = normalizePackBarcodes([
      { barcode: ' 4006381333931 ', label: ' Carton ', units: 12.7 },
      { barcode: '4006381333931', units: 6 },
      { barcode: '   ', units: 3 },
      { barcode: '1112223334445', label: '', units: 0 },
    ]);
    expect(cleaned).toEqual([
      { barcode: '4006381333931', label: 'Carton', units: 12 },
      { barcode: '1112223334445', units: 1 },
    ]);
    expect(normalizePackBarcodes([])).toBeUndefined();
    expect(normalizePackBarcodes(undefined)).toBeUndefined();
  });
});

describe('Keyboard-wedge (USB/Bluetooth laser scanner) buffer', () => {
  it('accepts a fast burst terminated by Enter', () => {
    let state = createWedgeBufferState();
    let code: string | null = null;
    const payload = '0001234567895';
    let t = 1000;
    for (const char of payload) {
      const step = feedWedgeKeystroke(state, char, t);
      state = step.state;
      code = step.code ?? code;
      t += 8;
    }
    const final = feedWedgeKeystroke(state, 'Enter', t + 8);
    expect(final.code).toBe(payload);
  });

  it('ignores slow human typing that resets between keystrokes', () => {
    let state = createWedgeBufferState();
    let t = 1000;
    for (const char of '6001234500011') {
      state = feedWedgeKeystroke(state, char, t).state;
      t += 400;
    }
    expect(feedWedgeKeystroke(state, 'Enter', t).code).toBeNull();
  });

  it('rejects short payloads so Enter in normal UI never fires a scan', () => {
    let state = createWedgeBufferState();
    state = feedWedgeKeystroke(state, '1', 1000).state;
    state = feedWedgeKeystroke(state, '2', 1005).state;
    expect(feedWedgeKeystroke(state, 'Enter', 1010).code).toBeNull();
  });
});
