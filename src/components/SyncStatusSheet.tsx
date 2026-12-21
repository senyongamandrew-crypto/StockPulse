import {
  RefreshCw,
  Wifi,
  WifiOff,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  CloudUpload,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { formatDateTime } from '../domain/format';
import type { SyncQueueSummary } from '../domain/sync';
import type { SyncQueueItem } from '../types/domain';

interface SyncStatusSheetProps {
  open: boolean;
  isOnline: boolean;
  isSyncing: boolean;
  syncQueue: SyncQueueItem[];
  syncSummary: SyncQueueSummary;
  syncEndpointUrl: string;
  lastSyncMessage: string | null;
  onClose: () => void;
  onSyncNow: () => Promise<void>;
  onSaveEndpoint: (url: string) => Promise<void>;
  onResolveItem: (id: string, resolution: 'retry_local' | 'mark_synced') => Promise<void>;
  onClearSynced: () => Promise<void>;
}

const ENTITY_LABELS: Record<SyncQueueItem['entityType'], string> = {
  sale: 'Order Receipt',
  void_sale: 'Void Receipt',
  payment_collection: 'Payment Collection',
  shop: 'Shop / GPS Pin',
  visit: 'Route Visit',
  restock: 'Depot Restock',
  product: 'Catalog SKU',
  field_expense: 'Field Expense',
  cash_deposit: 'Bank / Depot Deposit',
  customer_return: 'Customer Return',
  section_offload: 'Section Stock Offload',
  efris_fiscalize: 'EFRIS Tax Submit',
};

export function SyncStatusSheet({
  open,
  isOnline,
  isSyncing,
  syncQueue,
  syncSummary,
  syncEndpointUrl,
  lastSyncMessage,
  onClose,
  onSyncNow,
  onSaveEndpoint,
  onResolveItem,
  onClearSynced,
}: SyncStatusSheetProps) {
  const [endpointDraft, setEndpointDraft] = useState(syncEndpointUrl);

  useEffect(() => {
    if (open) setEndpointDraft(syncEndpointUrl);
  }, [open, syncEndpointUrl]);

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Offline Sync Queue"
      subtitle={
        isOnline
          ? 'Device online · All actions persist immediately in IndexedDB'
          : 'Device offline · Actions queued safely with UUIDs'
      }
      footer={
        <div className="grid grid-cols-[1.5fr_1fr] gap-2">
          <button
            type="button"
            disabled={isSyncing}
            onClick={() => void onSyncNow()}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[14px] font-bold text-surface active:bg-accent-hover disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${isSyncing ? 'animate-spin' : ''}`} />
            {isSyncing ? 'Syncing...' : 'Sync Now'}
          </button>
          <button
            type="button"
            disabled={syncSummary.syncedCount === 0}
            onClick={() => void onClearSynced()}
            className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13px] font-bold text-ink disabled:opacity-40"
          >
            <Trash2 className="h-4 w-4" />
            Clear Synced
          </button>
        </div>
      }
    >
      <div className="space-y-3.5">
        {/* Connection & Queue Counters */}
        <div
          className={`flex items-center justify-between gap-2 rounded-xl border p-3 ${
            !isOnline
              ? 'border-warn-border bg-warn-soft text-warn'
              : syncSummary.conflictCount > 0 || syncSummary.failedCount > 0
                ? 'border-danger-border bg-danger-soft text-danger'
                : 'border-accent-border bg-accent-soft text-accent'
          }`}
        >
          <span className="inline-flex items-center gap-2 text-[13px] font-bold">
            {isOnline ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
            {isOnline ? 'Online' : 'Offline Mode'}
          </span>
          <span className="text-[12px] font-extrabold tabular-nums">
            {syncSummary.totalWaitingCount} waiting · {syncSummary.syncedCount} synced
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1.5 text-center tabular-nums">
          <div className="rounded-lg border border-line bg-surface p-2">
            <p className="text-[15px] font-extrabold text-ink">{syncSummary.pendingCount}</p>
            <p className="text-[10px] font-bold uppercase text-ink-muted">Pending</p>
          </div>
          <div className="rounded-lg border border-line bg-surface p-2">
            <p className="text-[15px] font-extrabold text-danger">{syncSummary.failedCount}</p>
            <p className="text-[10px] font-bold uppercase text-ink-muted">Failed</p>
          </div>
          <div className="rounded-lg border border-line bg-surface p-2">
            <p className="text-[15px] font-extrabold text-warn">{syncSummary.conflictCount}</p>
            <p className="text-[10px] font-bold uppercase text-ink-muted">Conflict</p>
          </div>
          <div className="rounded-lg border border-line bg-surface p-2">
            <p className="text-[15px] font-extrabold text-accent">{syncSummary.syncedCount}</p>
            <p className="text-[10px] font-bold uppercase text-ink-muted">Synced</p>
          </div>
        </div>

        {lastSyncMessage && (
          <p className="rounded-lg border border-line bg-surface-subtle px-3 py-2 text-[12px] font-medium text-ink-secondary">
            {lastSyncMessage}
          </p>
        )}

        {/* Backend Endpoint Adapter Configuration */}
        <div className="space-y-2 rounded-xl border border-line bg-surface-subtle/60 p-3">
          <label
            htmlFor="sync-endpoint"
            className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-muted"
          >
            <CloudUpload className="h-3.5 w-3.5 text-accent" />
            Backend Sync Endpoint (Optional)
          </label>
          <div className="flex gap-2">
            <input
              id="sync-endpoint"
              type="url"
              value={endpointDraft}
              onChange={(e) => setEndpointDraft(e.target.value)}
              placeholder="https://api.example.com/stockpulse/sync"
              className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink focus:border-accent focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void onSaveEndpoint(endpointDraft.trim())}
              className="min-h-[40px] shrink-0 rounded-lg border border-line bg-surface px-3 text-[12px] font-bold text-accent"
            >
              Save
            </button>
          </div>
          <p className="text-[10px] leading-snug text-ink-muted">
            Leave blank for Local-First Queue mode. When connected to a real API endpoint, queued
            UUID-tagged transactions push automatically on reconnect using{' '}
            <code>X-Idempotency-Key</code>. HTTP 409 responses are flagged for conflict review.
          </p>
        </div>

        {/* Queue Items List */}
        {syncQueue.length === 0 ? (
          <div className="rounded-xl border border-line bg-surface p-5 text-center">
            <CheckCircle2 className="mx-auto h-6 w-6 text-accent" />
            <p className="mt-1.5 text-[13px] font-bold text-ink">Sync queue is empty</p>
            <p className="text-[11px] text-ink-muted">
              New orders, payment collections, visits, and GPS shop pins will appear here.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
              Queued Transactions ({syncQueue.length})
            </p>
            {syncQueue.slice(0, 40).map((item) => (
              <article
                key={item.id}
                className="rounded-xl border border-line bg-surface p-2.5 text-[12px]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-bold text-ink">
                      {ENTITY_LABELS[item.entityType] ?? item.entityType}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10px] text-ink-muted">
                      UUID: {item.id.slice(0, 18)}...
                    </p>
                    <p className="text-[10px] text-ink-secondary tabular-nums">
                      {formatDateTime(item.clientTimestamp)}
                      {item.attempts > 0 ? ` · ${item.attempts} attempt(s)` : ''}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                      item.status === 'synced'
                        ? 'border-accent-border bg-accent-soft text-accent'
                        : item.status === 'conflict'
                          ? 'border-warn-border bg-warn-soft text-warn'
                          : item.status === 'failed'
                            ? 'border-danger-border bg-danger-soft text-danger'
                            : 'border-line bg-surface-subtle text-ink-secondary'
                    }`}
                  >
                    {item.status}
                  </span>
                </div>

                {(item.lastError || item.conflictNote) && (
                  <p className="mt-1.5 inline-flex items-start gap-1 rounded border border-danger-border bg-danger-soft px-2 py-1 text-[10px] font-semibold text-danger">
                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                    <span>{item.conflictNote ?? item.lastError}</span>
                  </p>
                )}

                {(item.status === 'conflict' || item.status === 'failed') && (
                  <div className="mt-2 flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => void onResolveItem(item.id, 'retry_local')}
                      className="min-h-[30px] rounded-md border border-line bg-surface-subtle px-2 text-[10px] font-bold text-ink"
                    >
                      Retry Local
                    </button>
                    {item.status === 'conflict' && (
                      <button
                        type="button"
                        onClick={() => void onResolveItem(item.id, 'mark_synced')}
                        className="min-h-[30px] rounded-md border border-accent-border bg-accent-soft px-2 text-[10px] font-bold text-accent"
                      >
                        Keep Server / Clear
                      </button>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
