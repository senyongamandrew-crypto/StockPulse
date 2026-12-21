import { RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { formatSkuCode } from '../domain/format';
import { isCaseOnly, toBaseUnits } from '../domain/units';
import type { Product } from '../types/domain';

interface CustomerReturnSheetProps {
  open: boolean;
  products: Product[];
  onClose: () => void;
  onSubmit: (params: {
    product: Product;
    totalUnits: number;
    note?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export function CustomerReturnSheet({
  open,
  products,
  onClose,
  onSubmit,
}: CustomerReturnSheetProps) {
  const [productId, setProductId] = useState('');
  const [ces, setCes] = useState('');
  const [outs, setOuts] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setProductId(products[0]?.id ?? '');
    setCes('');
    setOuts('');
    setNote('');
    setError(null);
  }, [open, products]);

  const product = products.find((p) => p.id === productId) ?? null;
  const caseOnly = product ? isCaseOnly(product) : false;

  const handleSave = async () => {
    if (!product) {
      setError('Select a product.');
      return;
    }
    const c = Math.max(0, Math.floor(Number(ces) || 0));
    const o = caseOnly ? 0 : Math.max(0, Math.floor(Number(outs) || 0));
    const totalUnits = toBaseUnits(c, o, product.unitsPerCase);
    if (totalUnits <= 0) {
      setError('Enter a return quantity greater than 0.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await onSubmit({ product, totalUnits, note: note.trim() || undefined });
      if (!res.ok) {
        setError(res.error ?? 'Could not record customer return.');
        return;
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Log Customer Return Collected"
      subtitle="Adds returned units to the active section Expected Offload Qty"
      footer={
        <div className="space-y-2">
          {error && (
            <p
              role="alert"
              className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-[12px] font-semibold text-danger"
            >
              {error}
            </p>
          )}
          <div className="grid grid-cols-[1fr_1.5fr] gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[46px] rounded-xl border border-line bg-surface text-[13px] font-bold text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-accent text-[13px] font-bold text-surface disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4" />
              {saving ? 'Saving...' : 'Log Return'}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        <div>
          <label htmlFor="ret-sku" className="mb-1 block text-[12px] font-bold text-ink">
            Product SKU
          </label>
          <select
            id="ret-sku"
            value={productId}
            onChange={(e) => {
              setProductId(e.target.value);
              setOuts('');
            }}
            className="min-h-[44px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[13px] font-semibold text-ink focus:border-accent focus:outline-none"
          >
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {formatSkuCode(p.code)} {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="ret-ces" className="mb-1 block text-[12px] font-bold text-ink">
              Cases (Ces)
            </label>
            <input
              id="ret-ces"
              type="number"
              inputMode="numeric"
              min={0}
              value={ces}
              onChange={(e) => setCes(e.target.value)}
              placeholder="0"
              className="min-h-[44px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[15px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="ret-out" className="mb-1 block text-[12px] font-bold text-ink">
              Loose (Out){caseOnly ? ' · Locked' : ''}
            </label>
            <input
              id="ret-out"
              type="number"
              inputMode="numeric"
              min={0}
              disabled={caseOnly}
              value={caseOnly ? '0' : outs}
              onChange={(e) => setOuts(e.target.value)}
              placeholder="0"
              className="min-h-[44px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[15px] font-bold text-ink tabular-nums disabled:bg-surface-subtle disabled:text-ink-muted focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label htmlFor="ret-note" className="mb-1 block text-[12px] font-bold text-ink">
            Shop / Return Reason Note
          </label>
          <input
            id="ret-note"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Expired pack returned by Mama Sarah shop"
            className="min-h-[42px] w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
          />
        </div>
      </div>
    </BottomSheet>
  );
}
