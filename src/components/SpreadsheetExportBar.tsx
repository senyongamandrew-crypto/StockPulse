import { FileSpreadsheet, FileText, TableProperties } from 'lucide-react';
import { useState } from 'react';
import { copyTextToClipboard } from '../domain/report';
import {
  exportSpreadsheetFile,
  toTsvString,
  type ExportDataset,
} from '../domain/spreadsheetExport';

interface SpreadsheetExportBarProps {
  dataset: ExportDataset;
  /** Optional subtitle explaining sheets/formulas */
  hint?: string;
  onToast: (msg: string, tone?: 'default' | 'ok' | 'warn') => void;
  /** Use compact spacing when inside drawers/headers */
  compact?: boolean;
}

export function SpreadsheetExportBar({
  dataset,
  hint,
  onToast,
  compact = false,
}: SpreadsheetExportBarProps) {
  const [busyFormat, setBusyFormat] = useState<'xlsx' | 'csv' | 'tsv' | null>(null);

  const handleFile = async (format: 'xlsx' | 'csv') => {
    setBusyFormat(format);
    try {
      const result = await exportSpreadsheetFile(dataset, format);
      if (!result.ok) {
        onToast(result.error, 'warn');
        return;
      }
      if (result.method === 'cancelled') return;
      const label = format === 'xlsx' ? 'Excel (.xlsx)' : 'CSV (.csv)';
      onToast(
        result.method === 'download'
          ? `${label} downloaded.`
          : `${label} ready to share.`,
        'ok'
      );
    } finally {
      setBusyFormat(null);
    }
  };

  const handleCopyTsv = async () => {
    setBusyFormat('tsv');
    try {
      const primary = dataset.sheets[0];
      const tsv = toTsvString(primary.headers, primary.rows);
      const ok = await copyTextToClipboard(tsv);
      onToast(
        ok
          ? 'Table copied (TSV) — paste into Google Sheets or Excel!'
          : 'Could not copy table automatically.',
        ok ? 'ok' : 'warn'
      );
    } finally {
      setBusyFormat(null);
    }
  };

  const btnH = compact ? 'min-h-[38px]' : 'min-h-[42px]';

  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          disabled={busyFormat !== null}
          onClick={() => void handleFile('xlsx')}
          className={`inline-flex ${btnH} items-center justify-center gap-1.5 rounded-xl bg-accent px-2.5 text-[12px] font-bold text-surface active:bg-accent-hover disabled:opacity-60`}
        >
          <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
          {busyFormat === 'xlsx' ? 'Building...' : 'Excel (.xlsx)'}
        </button>

        <button
          type="button"
          disabled={busyFormat !== null}
          onClick={() => void handleFile('csv')}
          className={`inline-flex ${btnH} items-center justify-center gap-1.5 rounded-xl border border-accent-border bg-accent-soft px-2.5 text-[12px] font-bold text-accent active:bg-accent/15 disabled:opacity-60`}
        >
          <FileText className="h-3.5 w-3.5 shrink-0" />
          {busyFormat === 'csv' ? 'Building...' : 'CSV (.csv)'}
        </button>
      </div>

      <button
        type="button"
        disabled={busyFormat !== null}
        onClick={() => void handleCopyTsv()}
        className={`inline-flex ${btnH} w-full items-center justify-center gap-1.5 rounded-xl border border-line-strong bg-surface px-3 text-[12px] font-bold text-ink active:bg-surface-subtle disabled:opacity-60`}
      >
        <TableProperties className="h-3.5 w-3.5 shrink-0 text-accent" />
        {busyFormat === 'tsv' ? 'Copying...' : 'Copy Table (Sheets/Excel)'}
      </button>

      {hint && <p className="text-center text-[10px] font-medium text-ink-muted">{hint}</p>}
    </div>
  );
}
