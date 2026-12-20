import {
  Wifi,
  WifiOff,
  Lock,
  ClipboardEdit,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { formatRouteDate } from '../domain/format';
import type { SyncQueueSummary } from '../domain/sync';
import type { RouteDayStatus } from '../types/domain';

interface AppHeaderProps {
  dayId: string;
  status: RouteDayStatus;
  depotName: string;
  routeLabel: string;
  isOnline: boolean;
  syncSummary: SyncQueueSummary;
  isSyncing: boolean;
  onOpenSync: () => void;
}

export function AppHeader({
  dayId,
  status,
  depotName,
  routeLabel,
  isOnline,
  syncSummary,
  isSyncing,
  onOpenSync,
}: AppHeaderProps) {
  const waiting = syncSummary.totalWaitingCount;
  const hasIssues = syncSummary.conflictCount > 0 || syncSummary.failedCount > 0;

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface">
      <div className="mx-auto flex max-w-lg items-center justify-between gap-2 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <img
            src="/logo.png"
            alt="StockPulse"
            className="h-9 w-9 shrink-0 rounded-lg object-contain"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="truncate text-[15px] font-bold tracking-tight text-ink">
                StockPulse
              </h1>
              {status === 'locked' ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded border border-accent-border bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">
                  <Lock className="h-2.5 w-2.5" strokeWidth={2.4} />
                  Locked
                </span>
              ) : status === 'closed' ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded border border-line bg-surface-subtle px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-secondary">
                  <CheckCircle2 className="h-2.5 w-2.5" strokeWidth={2.4} />
                  Closed
                </span>
              ) : (
                <span className="inline-flex shrink-0 items-center gap-1 rounded border border-line bg-surface-subtle px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-secondary">
                  <ClipboardEdit className="h-2.5 w-2.5" strokeWidth={2.4} />
                  Draft
                </span>
              )}
            </div>
            <p className="truncate text-[11px] font-medium text-ink-muted">
              {formatRouteDate(dayId)} · {routeLabel || depotName}
            </p>
          </div>
        </div>

        {/* Non-intrusive Online/Offline + Pending Sync Queue pill */}
        <button
          type="button"
          onClick={onOpenSync}
          aria-label="Open offline sync status"
          className={`inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold tabular-nums transition-colors ${
            hasIssues
              ? 'border-danger-border bg-danger-soft text-danger'
              : !isOnline
                ? 'border-warn-border bg-warn-soft text-warn'
                : waiting > 0
                  ? 'border-accent-border bg-accent-soft text-accent'
                  : 'border-line bg-surface-subtle text-ink-secondary'
          }`}
        >
          {isSyncing ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" strokeWidth={2.3} />
          ) : isOnline ? (
            <Wifi className="h-3.5 w-3.5" strokeWidth={2.2} />
          ) : (
            <WifiOff className="h-3.5 w-3.5" strokeWidth={2.2} />
          )}
          <span>
            {isOnline ? 'Online' : 'Offline'}
            {waiting > 0 ? ` · ${waiting}` : ''}
          </span>
        </button>
      </div>
    </header>
  );
}
