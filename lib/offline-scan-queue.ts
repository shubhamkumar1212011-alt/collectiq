const QUEUE_KEY = 'collectiq_offline_scan_queue_v1';

export interface QueuedBillScan {
  id: string;
  fileName: string;
  mimeType: string;
  dataUrl: string;
  queuedAt: string;
}

export function getOfflineScanQueue(): QueuedBillScan[] {
  if (typeof window === 'undefined') return [];
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
  } catch {
    return [];
  }
}

export async function enqueueOfflineBillScan(file: File): Promise<number> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file offline'));
    reader.readAsDataURL(file);
  });

  const current = getOfflineScanQueue();
  if (current.length >= 10) throw new Error("Offline queue full (max 10 bills). Please reconnect to sync.");
  current.push({
    id: `off_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    fileName: file.name || 'offline-bill.jpg',
    mimeType: file.type || 'image/jpeg',
    dataUrl,
    queuedAt: new Date().toISOString(),
  });
  localStorage.setItem(QUEUE_KEY, JSON.stringify(current));
  return current.length;
}

export async function flushOfflineScanQueue(): Promise<any[]> {
  const queue = getOfflineScanQueue();
  if (queue.length === 0 || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return [];
  }

  const parsedEntries: any[] = [];
  const remaining: QueuedBillScan[] = [];

  for (const item of queue) {
    try {
      const res = await fetch(item.dataUrl);
      const blob = await res.blob();
      const fd = new FormData();
      fd.append('file', new File([blob], item.fileName, { type: item.mimeType }));

      const apiRes = await fetch('/api/scan-bill', { method: 'POST', body: fd });
      const data = await apiRes.json();
      if (apiRes.ok && Array.isArray(data?.entries)) {
        parsedEntries.push(...data.entries);
      } else {
        remaining.push(item);
      }
    } catch {
      remaining.push(item);
    }
  }

  localStorage.setItem(QUEUE_KEY, JSON.stringify(remaining));
  return parsedEntries;
}
