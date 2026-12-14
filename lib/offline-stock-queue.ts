export interface QueuedStockMovement {
  queueId: string;
  queuedAt: string;
  itemName: string;
  unit: string;
  payload: {
    business_id: string;
    item_id: string;
    movement_type: 'IN_PURCHASE' | 'OUT_SALE' | 'ADJUSTMENT' | 'RETURN_IN' | 'DAMAGE_OUT';
    qty_delta: number;
    unit_cost_local: number;
    source_currency: string;
    source_unit_cost: number | null;
    fx_rate: number;
    unit_sale_price: number | null;
    reference_no: string;
    party_name: string;
    notes: string;
    created_by: string;
  };
}

const STORAGE_KEY = 'collectiq_offline_stock_queue_v1';

export function getOfflineStockQueue(businessId?: string): QueuedStockMovement[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return businessId
      ? parsed.filter((entry: QueuedStockMovement) => entry?.payload?.business_id === businessId)
      : parsed;
  } catch {
    return [];
  }
}

export function enqueueOfflineStockMovement(entry: QueuedStockMovement): void {
  if (typeof window === 'undefined') return;
  const all = getOfflineStockQueue();
  all.push(entry);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}

export async function flushOfflineStockQueue(
  businessId: string,
  insertFn: (payload: QueuedStockMovement['payload']) => Promise<{ error: { message: string } | null }>
): Promise<{ synced: number; failed: number; lastError: string | null }> {
  if (typeof window === 'undefined') return { synced: 0, failed: 0, lastError: null };
  const all = getOfflineStockQueue();
  if (all.length === 0) return { synced: 0, failed: 0, lastError: null };

  const remaining: QueuedStockMovement[] = [];
  let synced = 0;
  let failed = 0;
  let lastError: string | null = null;

  for (const entry of all) {
    if (entry.payload.business_id !== businessId) {
      remaining.push(entry);
      continue;
    }
    try {
      const { error } = await insertFn(entry.payload);
      if (error) {
        failed += 1;
        lastError = error.message;
        remaining.push(entry);
      } else {
        synced += 1;
      }
    } catch (err: unknown) {
      failed += 1;
      lastError = err instanceof Error ? err.message : 'Network error';
      remaining.push(entry);
    }
  }

  localStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
  return { synced, failed, lastError };
}
