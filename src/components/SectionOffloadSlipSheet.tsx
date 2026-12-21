import { CheckCircle2, Copy, Printer, Share2 } from 'lucide-react';
import { useMemo } from 'react';
import { BottomSheet } from './BottomSheet';
import { SpreadsheetExportBar } from './SpreadsheetExportBar';
import { formatDateTime, formatSkuCode, formatUgx } from '../domain/format';
import { buildSectionOffloadSlipText } from '../domain/offload';
import { copyTextToClipboard } from '../domain/report';
import { buildSectionOffloadDataset } from '../domain/spreadsheetExport';
import { formatCasesAndOut } from '../domain/units';
import type { AppSettings, SectionOffloadRecord } from '../types/domain';

interface SectionOffloadSlipSheetProps {
  offload: SectionOffloadRecord | null;
  settings: AppSettings;
  onClose: () => void;
  onToast: (msg: string, tone?: 'default' | 'ok' | 'warn') => void;
}

export function SectionOffloadSlipSheet({
  offload,
  settings,
  onClose,
  onToast,
}: SectionOffloadSlipSheetProps) {
  const dataset = useMemo(
    () => (offload ? buildSectionOffloadDataset(offload, settings) : null),
    [offload, settings]
  );

  if (!offload || !dataset) return null;

  const slipText = buildSectionOffloadSlipText(offload, settings);
  const slipRef = `#OF-${offload.dayId}-${String(offload.slipNumber).padStart(2, '0')}`;

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(slipText);
    onToast(
      ok ? 'Section Offload Summary Slip text copied.' : 'Could not copy automatically.',
      ok ? 'ok' : 'warn'
    );
  };

  const handleWhatsApp = () => {
    const url = `https://wa.me/?text=${encodeURIComponent(slipText)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <BottomSheet
      open={Boolean(offload)}
      onClose={onClose}
      title={`Section Offload Slip · ${slipRef}`}
      subtitle="Export structured Excel/CSV for Sheets, or share quick WhatsApp summary"
      footer={
        <div className="space-y-2">
          <SpreadsheetExportBar
            dataset={dataset}
            compact
            hint="2 Excel tabs: Section Offload + Summary & Empties · Numeric cells ready for =SUM()"
            onToast={onToast}
          />
          <div className="grid grid-cols-3 gap-1.5 border-t border-line pt-2">
            <button
              type="button"
              onClick={handleWhatsApp}
              className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-line bg-surface-subtle text-[11px] font-bold text-ink-secondary"
            >
              <Share2 className="h-3.5 w-3.5" />
              WhatsApp Text
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-line bg-surface-subtle text-[11px] font-bold text-ink-secondary"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Text
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-line bg-surface-subtle text-[11px] font-bold text-ink-secondary"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
          </div>
        </div>
      }
    >
      <div className="printable-offload-slip space-y-3 rounded-xl border border-line bg-surface p-3.5 text-[12px]">
        <div className="flex items-start justify-between gap-2 border-b border-line pb-2.5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-accent">
              StockPulse Section Offload Slip
            </p>
            <p className="text-[15px] font-extrabold text-ink">{slipRef}</p>
            <p className="text-[11px] text-ink-muted">
              {settings.depotName} · {settings.routeLabel || 'Route 01'}
            </p>
            <p className="text-[10px] text-ink-muted">{formatDateTime(offload.createdAt)}</p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-accent-border bg-accent-soft px-2 py-0.5 text-[10px] font-bold text-accent">
            <CheckCircle2 className="h-3 w-3" />
            Recorded
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5 tabular-nums">
          <div className="rounded-lg border border-accent-border bg-accent-soft p-2">
            <p className="text-[10px] font-bold uppercase text-accent">Good Returned</p>
            <p className="text-[13px] font-extrabold text-accent">
              {formatUgx(offload.totalGoodValueUgx, false)}
            </p>
          </div>
          <div className="rounded-lg border border-warn-border bg-warn-soft p-2">
            <p className="text-[10px] font-bold uppercase text-warn">Damaged Log</p>
            <p className="text-[13px] font-extrabold text-warn">
              {formatUgx(offload.totalDamagedValueUgx, false)}
            </p>
          </div>
          <div
            className={`rounded-lg border p-2 ${
              offload.totalShortageValueUgx > 0
                ? 'border-danger-border bg-danger-soft'
                : 'border-ok-border bg-ok-soft'
            }`}
          >
            <p
              className={`text-[10px] font-bold uppercase ${
                offload.totalShortageValueUgx > 0 ? 'text-danger' : 'text-ok'
              }`}
            >
              Shortage
            </p>
            <p
              className={`text-[13px] font-extrabold ${
                offload.totalShortageValueUgx > 0 ? 'text-danger' : 'text-ok'
              }`}
            >
              {offload.totalShortageValueUgx > 0
                ? `−${formatUgx(offload.totalShortageValueUgx, false)}`
                : '0'}
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-line bg-surface-subtle/70 p-2.5 tabular-nums">
          <p className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
            Empties Reconciliation
          </p>
          <div className="mt-1 flex justify-between">
            <span>Empty Crates</span>
            <span className="font-bold text-ink">
              {offload.empties.actualCrates} / {offload.empties.expectedCrates}{' '}
              ({offload.empties.cratesVariance === 0
                ? 'Exact'
                : offload.empties.cratesVariance > 0
                  ? `+${offload.empties.cratesVariance}`
                  : offload.empties.cratesVariance})
            </span>
          </div>
          <div className="mt-0.5 flex justify-between">
            <span>Returnable Bottles</span>
            <span className="font-bold text-ink">
              {offload.empties.actualBottles} / {offload.empties.expectedBottles}{' '}
              ({offload.empties.bottlesVariance === 0
                ? 'Exact'
                : offload.empties.bottlesVariance > 0
                  ? `+${offload.empties.bottlesVariance}`
                  : offload.empties.bottlesVariance})
            </span>
          </div>
        </div>

        <div className="divide-y divide-line rounded-lg border border-line">
          {offload.lines.map((l) => (
            <div key={l.productId} className="space-y-0.5 p-2 tabular-nums">
              <div className="flex items-start justify-between gap-2">
                <p className="font-bold text-ink">
                  {formatSkuCode(l.productCode)} {l.productName}
                </p>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-extrabold ${
                    l.varianceUnits < 0
                      ? 'bg-danger-soft text-danger'
                      : l.varianceUnits > 0
                        ? 'bg-warn-soft text-warn'
                        : 'bg-ok-soft text-ok'
                  }`}
                >
                  {l.varianceUnits === 0
                    ? 'Exact'
                    : l.varianceUnits < 0
                      ? `Short −${formatUgx(l.shortageValueUgx, false)}`
                      : `Over +${formatUgx(l.overageValueUgx, false)}`}
                </span>
              </div>
              <p className="text-[10px] text-ink-secondary">
                Exp {formatCasesAndOut(l.expectedOffloadUnits, l.unitsPerCaseSnapshot)} · Good{' '}
                {formatCasesAndOut(l.goodUnits, l.unitsPerCaseSnapshot)} · Dmg{' '}
                {formatCasesAndOut(l.damagedUnits, l.unitsPerCaseSnapshot)}
              </p>
              {l.damagedUnits > 0 && l.damageReason && (
                <p className="text-[10px] font-semibold text-warn">
                  Quarantine Reason: {l.damageReason}
                </p>
              )}
            </div>
          ))}
        </div>

        {(settings.salesmanName || offload.note) && (
          <div className="rounded-lg border border-line bg-surface-subtle/60 p-2.5 text-[11px]">
            {settings.salesmanName && (
              <p className="font-bold text-ink">Salesman: {settings.salesmanName}</p>
            )}
            {offload.note && <p className="mt-0.5 text-ink-secondary">Note: {offload.note}</p>}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
