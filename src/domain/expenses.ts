import {
  FIELD_EXPENSE_CATEGORIES,
  type FieldExpenseCategory,
} from '../types/domain';

export const EXPENSE_CATEGORY_LABELS: Record<FieldExpenseCategory, string> = {
  fuel: 'Fuel',
  vehicle_repair: 'Vehicle / Tire Repair',
  meals_airtime: 'Meals & Airtime',
  loading_offloading: 'Loading / Offloading',
  misc: 'Miscellaneous',
};

export const DEPOSIT_CHANNEL_PRESETS: ReadonlyArray<string> = [
  'Stanbic Bank',
  'Centenary Bank',
  'Equity Bank',
  'Absa Bank',
  'DFCU Bank',
  'Depot Safe',
  'Merchant Wallet (MoMo)',
];

/** Ugandan Shilling currency denominations for the physical cash counter */
export const UGX_DENOMINATIONS: ReadonlyArray<{ value: number; label: string; kind: 'note' | 'coin' }> = [
  { value: 50000, label: '50,000', kind: 'note' },
  { value: 20000, label: '20,000', kind: 'note' },
  { value: 10000, label: '10,000', kind: 'note' },
  { value: 5000, label: '5,000', kind: 'note' },
  { value: 2000, label: '2,000', kind: 'note' },
  { value: 1000, label: '1,000', kind: 'note' },
  { value: 500, label: '500', kind: 'coin' },
  { value: 200, label: '200', kind: 'coin' },
  { value: 100, label: '100', kind: 'coin' },
];

export function computeDenominationTotal(counts: Record<string, number>): number {
  let total = 0;
  for (const d of UGX_DENOMINATIONS) {
    const qty = Math.max(0, Math.floor(Number(counts[String(d.value)] ?? 0) || 0));
    total += qty * d.value;
  }
  return total;
}

export function normalizeExpenseCategory(raw: unknown): FieldExpenseCategory {
  if (typeof raw === 'string' && FIELD_EXPENSE_CATEGORIES.includes(raw as FieldExpenseCategory)) {
    return raw as FieldExpenseCategory;
  }
  return 'misc';
}

/**
 * Compress a receipt photo file offline into a compact JPEG data URL (< ~120 KB)
 * so it stores safely inside IndexedDB and JSON backups.
 */
export function compressReceiptImage(file: File, maxDim = 900, quality = 0.65): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read receipt photo.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
