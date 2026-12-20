import type { SyncQueueItem } from '../types/domain';

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // RFC-4122 v4 fallback for older mobile WebViews
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface SyncQueueSummary {
  pendingCount: number;
  failedCount: number;
  conflictCount: number;
  syncedCount: number;
  totalWaitingCount: number;
}

export function summarizeSyncQueue(items: SyncQueueItem[]): SyncQueueSummary {
  let pendingCount = 0;
  let failedCount = 0;
  let conflictCount = 0;
  let syncedCount = 0;

  for (const item of items) {
    if (item.status === 'pending' || item.status === 'syncing') pendingCount += 1;
    else if (item.status === 'failed') failedCount += 1;
    else if (item.status === 'conflict') conflictCount += 1;
    else if (item.status === 'synced') syncedCount += 1;
  }

  return {
    pendingCount,
    failedCount,
    conflictCount,
    syncedCount,
    totalWaitingCount: pendingCount + failedCount + conflictCount,
  };
}

export interface SyncBatchOutcome {
  syncedIds: string[];
  failed: Array<{ id: string; error: string }>;
  conflicts: Array<{ id: string; note: string }>;
  skippedReason?: string;
}

/**
 * Push pending queued offline transactions to the configured backend endpoint.
 * - If no `endpointUrl` is configured, operates honestly in Local-First Queue mode
 *   without faking remote uploads — queued records remain safe in IndexedDB.
 * - If an endpoint IS configured, sends each UUID-tagged mutation via HTTP POST:
 *     2xx -> marked synced
 *     409 -> marked conflict (manual review)
 *     other / network error -> marked failed (auto-retried on next reconnect)
 */
export async function runSyncBatch(params: {
  items: SyncQueueItem[];
  endpointUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<SyncBatchOutcome> {
  const endpoint = params.endpointUrl?.trim() ?? '';
  if (!endpoint) {
    return {
      syncedIds: [],
      failed: [],
      conflicts: [],
      skippedReason: 'No backend sync endpoint configured. Queue is safely persisted locally.',
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      syncedIds: [],
      failed: [],
      conflicts: [],
      skippedReason: 'Device is offline. Will auto-sync when connectivity returns.',
    };
  }

  const doFetch = params.fetchImpl ?? fetch;
  const targets = params.items.filter(
    (i) => i.status === 'pending' || i.status === 'failed'
  );

  const syncedIds: string[] = [];
  const failed: Array<{ id: string; error: string }> = [];
  const conflicts: Array<{ id: string; note: string }> = [];

  for (const item of targets) {
    try {
      const res = await doFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': item.id,
          'X-Client-Timestamp': item.clientTimestamp,
        },
        body: JSON.stringify({
          id: item.id,
          entityType: item.entityType,
          entityId: item.entityId,
          action: item.action,
          clientTimestamp: item.clientTimestamp,
          payload: item.payload,
        }),
      });

      if (res.ok) {
        syncedIds.push(item.id);
      } else if (res.status === 409) {
        let detail = 'Server record is newer than local change (HTTP 409).';
        try {
          const text = await res.text();
          if (text.trim()) detail = text.slice(0, 180);
        } catch {
          // ignore body read error
        }
        conflicts.push({ id: item.id, note: detail });
      } else {
        failed.push({ id: item.id, error: `HTTP ${res.status} ${res.statusText}` });
      }
    } catch (err) {
      failed.push({
        id: item.id,
        error: err instanceof Error ? err.message : 'Network request failed',
      });
    }
  }

  return { syncedIds, failed, conflicts };
}
