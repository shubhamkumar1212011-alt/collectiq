'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { createClient } from '@/lib/supabase/client';
import { RegionConfig, formatMoney } from '@/lib/region';
import { downloadWorkbookUniversal } from '@/lib/export-xlsx';
import {
  QueuedStockMovement,
  enqueueOfflineStockMovement,
  flushOfflineStockQueue,
  getOfflineStockQueue,
} from '@/lib/offline-stock-queue';

type WorkspaceRole = 'owner' | 'accountant' | 'collector';

export interface InventoryItem {
  id: string;
  business_id: string;
  name: string;
  sku: string;
  category: string;
  unit: string;
  location: string;
  purchase_price: number | null;
  last_purchase_price: number | null;
  selling_price: number;
  current_stock: number;
  min_stock_alert: number;
  specs: Record<string, string>;
  last_restocked_at: string | null;
  last_sold_at: string | null;
  created_at: string;
  updated_at: string;
}

interface InventoryBatch {
  id: string;
  batch_code: string;
  qty_received: number;
  qty_remaining: number;
  unit_cost_local: number;
  source_currency: string;
  source_unit_cost: number | null;
  fx_rate: number;
  supplier_name: string;
  received_at: string;
}

interface StockMovement {
  id: string;
  item_id: string;
  movement_type: 'IN_PURCHASE' | 'OUT_SALE' | 'ADJUSTMENT' | 'RETURN_IN' | 'DAMAGE_OUT';
  qty_delta: number;
  unit_cost_local: number;
  realized_cogs: number;
  source_currency: string;
  source_unit_cost: number | null;
  fx_rate: number;
  unit_sale_price: number | null;
  reference_no: string;
  party_name: string;
  notes: string;
  balance_after: number;
  created_at: string;
  inventory_items?: { name: string; sku: string; unit: string } | null;
}

interface SkippedRowReport {
  rowNumber: number;
  sku: string;
  itemName: string;
  qty: number;
  reason: string;
}

interface ShipmentLineDraft {
  key: string;
  itemId: string;
  qty: string;
  sourceUnitCost: string;
}

interface InventoryPanelProps {
  businessId: string;
  bizName: string;
  userId: string;
  role: WorkspaceRole;
  activeRegion: RegionConfig;
}

function cleanNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (val === null || val === undefined) return fallback;
  const cleaned = String(val).replace(/[^0-9.-]+/g, '');
  const parsed = parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function isLikelyNetworkFailure(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('load failed') ||
    msg.includes('offline')
  );
}

export default function InventoryPanel({
  businessId,
  bizName,
  userId,
  role,
  activeRegion,
}: InventoryPanelProps) {
  const canSeeCosts = role === 'owner' || role === 'accountant';
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [offlineQueue, setOfflineQueue] = useState<QueuedStockMovement[]>([]);
  const [isOffline, setIsOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [subView, setSubView] = useState<'catalog' | 'audit'>('catalog');
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'dead'>('all');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [skippedReport, setSkippedReport] = useState<SkippedRowReport[]>([]);

  // Add New Item Modal
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [showAdvancedFields, setShowAdvancedFields] = useState(false);
  const [savingItem, setSavingItem] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSku, setNewSku] = useState('');
  const [newCategory, setNewCategory] = useState('General');
  const [newUnit, setNewUnit] = useState('pcs');
  const [newLocation, setNewLocation] = useState('Main Store');
  const [newPurchasePrice, setNewPurchasePrice] = useState('');
  const [newSellingPrice, setNewSellingPrice] = useState('');
  const [newOpeningStock, setNewOpeningStock] = useState('');
  const [newMinAlert, setNewMinAlert] = useState('5');
  const [newBrand, setNewBrand] = useState('');
  const [newCompatibility, setNewCompatibility] = useState('');

  // Multi-Item Shipment / Bulk Purchase Receiving Modal
  const [shipmentModalOpen, setShipmentModalOpen] = useState(false);
  const [shipSupplier, setShipSupplier] = useState('');
  const [shipRefNo, setShipRefNo] = useState('');
  const [shipCurrency, setShipCurrency] = useState<string>(activeRegion.currency);
  const [shipFxRate, setShipFxRate] = useState('1');
  const [shipLandedExtraPct, setShipLandedExtraPct] = useState('0');
  const [shipLines, setShipLines] = useState<ShipmentLineDraft[]>([
    { key: 'line-1', itemId: '', qty: '1', sourceUnitCost: '' },
  ]);
  const [savingShipment, setSavingShipment] = useState(false);

  // Camera Barcode / QR Scanner Modal
  const [scannerOpen, setScannerOpen] = useState(false);
  const [manualScanCode, setManualScanCode] = useState('');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Printable Rack / Shelf Label Modal
  const [labelItem, setLabelItem] = useState<InventoryItem | null>(null);

  // Stock Movement Modal (+ IN / - OUT / Physical Count)
  const [moveItem, setMoveItem] = useState<InventoryItem | null>(null);
  const [moveType, setMoveType] = useState<'OUT_SALE' | 'IN_PURCHASE' | 'ADJUSTMENT' | 'DAMAGE_OUT'>('OUT_SALE');
  const [moveQty, setMoveQty] = useState('1');
  const [physicalCount, setPhysicalCount] = useState('');
  const [sourceCurrency, setSourceCurrency] = useState<string>(activeRegion.currency);
  const [sourceUnitCost, setSourceUnitCost] = useState('');
  const [fxRate, setFxRate] = useState('1');
  const [moveParty, setMoveParty] = useState('');
  const [moveRef, setMoveRef] = useState('');
  const [moveNotes, setMoveNotes] = useState('');
  const [savingMove, setSavingMove] = useState(false);

  // Lot / Batch Viewer Modal
  const [batchItem, setBatchItem] = useState<InventoryItem | null>(null);
  const [batches, setBatches] = useState<InventoryBatch[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const salesFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSourceCurrency(activeRegion.currency);
    setShipCurrency(activeRegion.currency);
  }, [activeRegion.currency]);

  const refreshOfflineQueueState = useCallback(() => {
    if (!businessId) return;
    setOfflineQueue(getOfflineStockQueue(businessId));
  }, [businessId]);

  const loadInventoryData = useCallback(async () => {
    if (!businessId) return;
    setLoading(true);
    refreshOfflineQueueState();
    try {
      const supabase = createClient();
      const [itemsRes, movRes] = await Promise.all([
        supabase
          .from('inventory_staff_view')
          .select('*')
          .eq('business_id', businessId)
          .order('updated_at', { ascending: false })
          .range(0, 9999),
        supabase
          .from('stock_movements')
          .select('*, inventory_items(name, sku, unit)')
          .eq('business_id', businessId)
          .order('created_at', { ascending: false })
          .limit(100),
      ]);

      if (itemsRes.error) throw itemsRes.error;
      setItems((itemsRes.data as InventoryItem[]) || []);
      if (!movRes.error && movRes.data) {
        setMovements(movRes.data as StockMovement[]);
      }
      setIsOffline(false);
    } catch (err: unknown) {
      if (isLikelyNetworkFailure(err)) {
        setIsOffline(true);
      } else {
        const msg = err instanceof Error ? err.message : 'Could not load inventory.';
        setBanner({ type: 'err', text: msg });
      }
    } finally {
      setLoading(false);
    }
  }, [businessId, refreshOfflineQueueState]);

  const syncOfflineQueueNow = useCallback(async () => {
    if (!businessId) return;
    const pending = getOfflineStockQueue(businessId);
    if (pending.length === 0) return;

    setBusyAction(`Syncing ${pending.length} offline stock update(s)...`);
    try {
      const supabase = createClient();
      const result = await flushOfflineStockQueue(businessId, async (payload) => {
        const { error } = await supabase.from('stock_movements').insert(payload);
        return { error: error ? { message: error.message } : null };
      });
      refreshOfflineQueueState();
      if (result.synced > 0) {
        setBanner({
          type: 'ok',
          text: `Synced ${result.synced} offline stock movement(s) to server.${
            result.failed > 0 ? ` ${result.failed} still pending.` : ''
          }`,
        });
        await loadInventoryData();
      } else if (result.failed > 0 && result.lastError) {
        setBanner({ type: 'err', text: `Offline sync pending: ${result.lastError}` });
      }
    } finally {
      setBusyAction(null);
    }
  }, [businessId, loadInventoryData, refreshOfflineQueueState]);

  useEffect(() => {
    loadInventoryData();
  }, [loadInventoryData]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setIsOffline(!navigator.onLine);
    const onOnline = () => {
      setIsOffline(false);
      syncOfflineQueueNow();
    };
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [syncOfflineQueueNow]);

  // Apply pending offline deltas optimistically on top of server items so counter staff always see live stock
  const effectiveItems = useMemo(() => {
    if (offlineQueue.length === 0) return items;
    const deltaMap = new Map<string, number>();
    for (const q of offlineQueue) {
      deltaMap.set(q.payload.item_id, (deltaMap.get(q.payload.item_id) || 0) + q.payload.qty_delta);
    }
    return items.map((it) => {
      const pendingDelta = deltaMap.get(it.id) || 0;
      if (pendingDelta === 0) return it;
      return {
        ...it,
        current_stock: Math.max(0, Number((Number(it.current_stock || 0) + pendingDelta).toFixed(3))),
      };
    });
  }, [items, offlineQueue]);

  // Stop camera stream cleanly when scanner closes
  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const handleDetectedBarcode = useCallback(
    (rawCode: string) => {
      const clean = rawCode.trim();
      if (!clean) return;
      stopCamera();
      setScannerOpen(false);
      setManualScanCode('');

      const exactMatch = effectiveItems.find(
        (it) =>
          (it.sku || '').trim().toLowerCase() === clean.toLowerCase() ||
          it.name.trim().toLowerCase() === clean.toLowerCase()
      );

      if (exactMatch) {
        setMoveItem(exactMatch);
        setMoveType('OUT_SALE');
        setMoveQty('1');
        setPhysicalCount(String(exactMatch.current_stock));
        setSourceCurrency(activeRegion.currency);
        setSourceUnitCost(
          canSeeCosts && exactMatch.last_purchase_price ? String(exactMatch.last_purchase_price) : ''
        );
        setFxRate('1');
        setMoveParty('');
        setMoveRef('');
        setMoveNotes('Barcode scan');
      } else {
        setSearch(clean);
        setSubView('catalog');
        setBanner({
          type: 'err',
          text: `Scanned "${clean}" — filtered catalog below (or click "+ Add Item / SKU" to register it).`,
        });
      }
    },
    [effectiveItems, stopCamera, activeRegion.currency, canSeeCosts]
  );

  useEffect(() => {
    if (!scannerOpen) {
      stopCamera();
      return;
    }
    let cancelled = false;
    let rafId = 0;

    async function startScanner() {
      setCameraError(null);
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setCameraError('Camera unavailable here. Use USB/Bluetooth barcode scanner or type SKU below.');
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => null);
        }

        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts?: { formats?: string[] }) => {
              detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
            };
          }
        ).BarcodeDetector;

        if (!DetectorCtor) {
          setCameraError('Live optical decode not supported in this browser—type or scan barcode into the box below.');
          return;
        }

        const detector = new DetectorCtor({
          formats: ['qr_code', 'ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e'],
        });

        const tick = async () => {
          if (cancelled || !videoRef.current) return;
          try {
            if (videoRef.current.readyState >= 2) {
              const found = await detector.detect(videoRef.current);
              if (found && found.length > 0 && found[0].rawValue) {
                handleDetectedBarcode(found[0].rawValue);
                return;
              }
            }
          } catch {}
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch {
        setCameraError('Camera permission blocked. Type or scan barcode into the input below.');
      }
    }

    startScanner();
    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      stopCamera();
    };
  }, [scannerOpen, stopCamera, handleDetectedBarcode]);

  // Stock Evaluator KPIs
  const evaluation = useMemo(() => {
    const now = Date.now();
    const thirtyDaysMs = 30 * 86400000;
    let totalCostValue = 0;
    let totalRetailValue = 0;
    let lowStockCount = 0;
    let deadStockCount = 0;
    let deadStockCapital = 0;

    for (const item of effectiveItems) {
      const qty = Number(item.current_stock || 0);
      const avgCost = Number(item.purchase_price || 0);
      const sell = Number(item.selling_price || 0);
      const itemCostVal = qty * avgCost;

      totalCostValue += itemCostVal;
      totalRetailValue += qty * sell;

      if (qty <= Number(item.min_stock_alert || 0)) {
        lowStockCount += 1;
      }

      const lastActivity = item.last_sold_at || item.last_restocked_at || item.created_at;
      const ageMs = lastActivity ? now - new Date(lastActivity).getTime() : 0;
      if (qty > 0 && ageMs > thirtyDaysMs) {
        deadStockCount += 1;
        deadStockCapital += itemCostVal;
      }
    }

    const projectedProfit = Math.max(0, totalRetailValue - totalCostValue);
    return {
      totalSkus: effectiveItems.length,
      totalCostValue,
      totalRetailValue,
      projectedProfit,
      lowStockCount,
      deadStockCount,
      deadStockCapital,
    };
  }, [effectiveItems]);

  const lowStockItems = useMemo(
    () => effectiveItems.filter((it) => Number(it.current_stock || 0) <= Number(it.min_stock_alert || 0)),
    [effectiveItems]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = Date.now();
    const thirtyDaysMs = 30 * 86400000;

    return effectiveItems.filter((item) => {
      if (stockFilter === 'low' && Number(item.current_stock) > Number(item.min_stock_alert)) {
        return false;
      }
      if (stockFilter === 'dead') {
        const lastActivity = item.last_sold_at || item.last_restocked_at || item.created_at;
        const ageMs = lastActivity ? now - new Date(lastActivity).getTime() : 0;
        if (Number(item.current_stock) <= 0 || ageMs <= thirtyDaysMs) return false;
      }
      if (!q) return true;
      const specsStr = Object.values(item.specs || {}).join(' ').toLowerCase();
      return (
        item.name.toLowerCase().includes(q) ||
        (item.sku || '').toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q) ||
        (item.location || '').toLowerCase().includes(q) ||
        specsStr.includes(q)
      );
    });
  }, [effectiveItems, search, stockFilter]);

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSeeCosts || !newName.trim() || savingItem) return;
    setSavingItem(true);
    setBanner(null);

    try {
      const trimmedSku = newSku.trim();
      if (
        trimmedSku &&
        effectiveItems.some((it) => (it.sku || '').trim().toLowerCase() === trimmedSku.toLowerCase())
      ) {
        throw new Error(
          `SKU "${trimmedSku}" already exists in your catalog. Use "+ IN" or "Receive Shipment" to add a new lot.`
        );
      }

      const supabase = createClient();
      const openingQty = Math.max(0, cleanNumber(newOpeningStock, 0));
      const unitCost = Math.max(0, cleanNumber(newPurchasePrice, 0));
      const sellPrice = Math.max(0, cleanNumber(newSellingPrice, 0));
      const minAlert = Math.max(0, cleanNumber(newMinAlert, 5));

      const specs: Record<string, string> = {};
      if (newBrand.trim()) specs.brand = newBrand.trim();
      if (newCompatibility.trim()) specs.compatibility = newCompatibility.trim();

      const { data: created, error } = await supabase
        .from('inventory_items')
        .insert({
          business_id: businessId,
          name: newName.trim(),
          sku: trimmedSku,
          category: newCategory.trim() || 'General',
          unit: newUnit.trim() || 'pcs',
          location: newLocation.trim() || 'Main Store',
          purchase_price: unitCost,
          last_purchase_price: unitCost,
          selling_price: sellPrice,
          current_stock: 0,
          min_stock_alert: minAlert,
          specs,
          created_by: userId,
        })
        .select('id')
        .single();

      if (error) throw error;

      if (openingQty > 0 && created?.id) {
        const { error: movErr } = await supabase.from('stock_movements').insert({
          business_id: businessId,
          item_id: created.id,
          movement_type: 'IN_PURCHASE',
          qty_delta: openingQty,
          unit_cost_local: unitCost,
          source_currency: activeRegion.currency,
          source_unit_cost: unitCost,
          fx_rate: 1,
          reference_no: 'OPENING-STOCK',
          notes: 'Initial opening inventory',
          created_by: userId,
        });
        if (movErr) throw movErr;
      }

      setNewName('');
      setNewSku('');
      setNewPurchasePrice('');
      setNewSellingPrice('');
      setNewOpeningStock('');
      setNewBrand('');
      setNewCompatibility('');
      setItemModalOpen(false);
      setBanner({ type: 'ok', text: 'Item added to stock catalog.' });
      await loadInventoryData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to create item.';
      setBanner({ type: 'err', text: msg });
    } finally {
      setSavingItem(false);
    }
  };

  // Multi-Item Shipment / Bulk Purchase Receiving Handler
  const handleSaveShipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSeeCosts || savingShipment) return;
    setSavingShipment(true);
    setBanner(null);

    try {
      const validLines = shipLines.filter((l) => l.itemId && cleanNumber(l.qty, 0) > 0);
      if (validLines.length === 0) {
        throw new Error('Select at least one item with quantity greater than 0.');
      }

      const fx = Math.max(0.000001, cleanNumber(shipFxRate, 1));
      const extraMultiplier = 1 + Math.max(0, cleanNumber(shipLandedExtraPct, 0)) / 100;
      const effectiveFx = Number((fx * extraMultiplier).toFixed(6));
      const supabase = createClient();

      let processed = 0;
      for (const line of validLines) {
        const matched = effectiveItems.find((it) => it.id === line.itemId);
        if (!matched) continue;
        const qty = Math.abs(cleanNumber(line.qty, 0));
        const rawUnitCost = Math.max(0, cleanNumber(line.sourceUnitCost, 0));
        const landedLocalCost =
          rawUnitCost > 0
            ? Number((rawUnitCost * effectiveFx).toFixed(2))
            : Number(matched.purchase_price || 0);

        const { error } = await supabase.from('stock_movements').insert({
          business_id: businessId,
          item_id: matched.id,
          movement_type: 'IN_PURCHASE',
          qty_delta: qty,
          unit_cost_local: landedLocalCost,
          source_currency: shipCurrency || activeRegion.currency,
          source_unit_cost: rawUnitCost > 0 ? rawUnitCost : landedLocalCost,
          fx_rate: effectiveFx,
          party_name: shipSupplier.trim(),
          reference_no: shipRefNo.trim() || `SHIP-${new Date().toISOString().slice(0, 10)}`,
          notes:
            cleanNumber(shipLandedExtraPct, 0) > 0
              ? `Shipment incl. +${shipLandedExtraPct}% freight/duty`
              : 'Bulk shipment receipt',
          created_by: userId,
        });

        if (error) throw error;
        processed += 1;
      }

      setShipmentModalOpen(false);
      setShipSupplier('');
      setShipRefNo('');
      setShipLandedExtraPct('0');
      setShipLines([{ key: 'line-1', itemId: '', qty: '1', sourceUnitCost: '' }]);
      setBanner({
        type: 'ok',
        text: `Shipment received: ${processed} item lot(s) added & Weighted Average Landed Cost updated.`,
      });
      await loadInventoryData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Shipment receiving failed.';
      setBanner({ type: 'err', text: msg });
    } finally {
      setSavingShipment(false);
    }
  };

  const openMovementModal = (
    item: InventoryItem,
    defaultType: 'OUT_SALE' | 'IN_PURCHASE' | 'ADJUSTMENT' | 'DAMAGE_OUT'
  ) => {
    setMoveItem(item);
    setMoveType(defaultType);
    setMoveQty('1');
    setPhysicalCount(String(item.current_stock));
    setSourceCurrency(activeRegion.currency);
    setSourceUnitCost(
      canSeeCosts && item.last_purchase_price ? String(item.last_purchase_price) : ''
    );
    setFxRate('1');
    setMoveParty('');
    setMoveRef('');
    setMoveNotes('');
  };

  const handleRecordMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveItem || savingMove) return;
    setSavingMove(true);
    setBanner(null);

    let delta = 0;
    if (moveType === 'ADJUSTMENT') {
      const target = Math.max(0, cleanNumber(physicalCount, Number(moveItem.current_stock)));
      delta = Number((target - Number(moveItem.current_stock)).toFixed(3));
      if (delta === 0) {
        setMoveItem(null);
        setSavingMove(false);
        return;
      }
    } else {
      const rawQty = Math.abs(cleanNumber(moveQty, 0));
      if (rawQty <= 0) {
        setBanner({ type: 'err', text: 'Quantity must be greater than 0.' });
        setSavingMove(false);
        return;
      }
      if (moveType !== 'IN_PURCHASE' && rawQty > Number(moveItem.current_stock)) {
        setBanner({
          type: 'err',
          text: `Insufficient stock: only ${moveItem.current_stock} ${moveItem.unit} available.`,
        });
        setSavingMove(false);
        return;
      }
      delta = moveType === 'IN_PURCHASE' ? rawQty : -rawQty;
    }

    const parsedFx = Math.max(0.000001, cleanNumber(fxRate, 1));
    const parsedSourceCost = Math.max(0, cleanNumber(sourceUnitCost, 0));
    const localUnitCost =
      moveType === 'IN_PURCHASE' && canSeeCosts && parsedSourceCost > 0
        ? Number((parsedSourceCost * parsedFx).toFixed(2))
        : Number(moveItem.purchase_price || 0);

    const payload: QueuedStockMovement['payload'] = {
      business_id: businessId,
      item_id: moveItem.id,
      movement_type: moveType,
      qty_delta: delta,
      unit_cost_local: localUnitCost,
      source_currency: sourceCurrency || activeRegion.currency,
      source_unit_cost: moveType === 'IN_PURCHASE' && canSeeCosts ? parsedSourceCost : null,
      fx_rate: moveType === 'IN_PURCHASE' ? parsedFx : 1,
      unit_sale_price: moveType === 'OUT_SALE' ? Number(moveItem.selling_price || 0) : null,
      reference_no: moveRef.trim(),
      party_name: moveParty.trim(),
      notes: moveNotes.trim(),
      created_by: userId,
    };

    try {
      if (isOffline) {
        throw new Error('Offline mode active');
      }
      const supabase = createClient();
      const { error } = await supabase.from('stock_movements').insert(payload);
      if (error) throw error;

      setMoveItem(null);
      setBanner({
        type: 'ok',
        text: `Stock updated for ${moveItem.name} (${delta > 0 ? `+${delta}` : delta} ${moveItem.unit}).`,
      });
      await loadInventoryData();
    } catch (err: unknown) {
      if (isLikelyNetworkFailure(err)) {
        enqueueOfflineStockMovement({
          queueId: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          queuedAt: new Date().toISOString(),
          itemName: moveItem.name,
          unit: moveItem.unit,
          payload,
        });
        refreshOfflineQueueState();
        setMoveItem(null);
        setBanner({
          type: 'ok',
          text: `Saved offline for ${moveItem.name} (${delta > 0 ? `+${delta}` : delta} ${moveItem.unit}). Will auto-sync when internet returns.`,
        });
      } else {
        const msg = err instanceof Error ? err.message : 'Stock update failed.';
        setBanner({ type: 'err', text: msg });
      }
    } finally {
      setSavingMove(false);
    }
  };

  const openBatchViewer = async (item: InventoryItem) => {
    if (!canSeeCosts) return;
    setBatchItem(item);
    setLoadingBatches(true);
    setBatches([]);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('inventory_batches')
        .select('*')
        .eq('item_id', item.id)
        .order('received_at', { ascending: false });
      if (error) throw error;
      setBatches((data as InventoryBatch[]) || []);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not load lot history.';
      setBanner({ type: 'err', text: msg });
    } finally {
      setLoadingBatches(false);
    }
  };

  const handleSyncSalesExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || busyAction) return;

    setBusyAction('Syncing daily sales sheet...');
    setBanner(null);
    setSkippedReport([]);

    try {
      const buf = await file.arrayBuffer();
      const fileHash = await computeSha256Hex(buf);
      const supabase = createClient();

      const { data: existingSync } = await supabase
        .from('inventory_sync_logs')
        .select('id, synced_at, file_name')
        .eq('business_id', businessId)
        .eq('file_hash', fileHash)
        .maybeSingle();

      if (existingSync) {
        throw new Error(
          `Duplicate file blocked: "${file.name}" was already synced on ${new Date(
            existingSync.synced_at
          ).toLocaleString()}.`
        );
      }

      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet);

      if (rawRows.length === 0) {
        throw new Error('Uploaded sales sheet is empty.');
      }

      const bySku = new Map<string, InventoryItem>();
      const byName = new Map<string, InventoryItem>();
      for (const it of effectiveItems) {
        if (it.sku && it.sku.trim()) bySku.set(it.sku.trim().toLowerCase(), it);
        byName.set(it.name.trim().toLowerCase(), it);
      }

      let deductedCount = 0;
      const skipped: SkippedRowReport[] = [];

      for (let idx = 0; idx < Math.min(rawRows.length, 2000); idx += 1) {
        const row = rawRows[idx];
        const rowNum = idx + 2;
        const skuVal = String(
          row['SKU / Part Code'] || row['SKU'] || row['Part Code'] || row['Item Code'] || ''
        ).trim();
        const nameVal = String(
          row['Item Name'] || row['Description'] || row['Name'] || row['Product'] || ''
        ).trim();
        const soldQty = Math.abs(
          cleanNumber(row['Qty'] ?? row['Quantity'] ?? row['Sold Qty'] ?? row['Units'], 0)
        );
        const invNo = String(
          row['Invoice No'] || row['Invoice Number'] || row['Receipt No'] || 'POS-SYNC'
        ).trim();

        if (!skuVal && !nameVal && soldQty === 0) continue;

        if (soldQty <= 0) {
          skipped.push({
            rowNumber: rowNum,
            sku: skuVal,
            itemName: nameVal,
            qty: soldQty,
            reason: 'Invalid or zero quantity',
          });
          continue;
        }

        const matched =
          (skuVal ? bySku.get(skuVal.toLowerCase()) : undefined) ||
          (nameVal ? byName.get(nameVal.toLowerCase()) : undefined);

        if (!matched) {
          skipped.push({
            rowNumber: rowNum,
            sku: skuVal,
            itemName: nameVal,
            qty: soldQty,
            reason: 'SKU / Item Name not found in catalog',
          });
          continue;
        }

        const { error } = await supabase.from('stock_movements').insert({
          business_id: businessId,
          item_id: matched.id,
          movement_type: 'OUT_SALE',
          qty_delta: -soldQty,
          unit_cost_local: Number(matched.purchase_price || 0),
          source_currency: activeRegion.currency,
          fx_rate: 1,
          unit_sale_price: Number(matched.selling_price || 0),
          reference_no: invNo,
          notes: `Synced from ${file.name}`,
          created_by: userId,
        });

        if (error) {
          skipped.push({
            rowNumber: rowNum,
            sku: matched.sku || skuVal,
            itemName: matched.name,
            qty: soldQty,
            reason: error.message,
          });
        } else {
          deductedCount += 1;
        }
      }

      if (deductedCount > 0) {
        await supabase.from('inventory_sync_logs').insert({
          business_id: businessId,
          file_hash: fileHash,
          file_name: file.name,
          rows_processed: deductedCount,
          synced_by: userId,
        });
      }

      setSkippedReport(skipped);
      setBanner({
        type: deductedCount > 0 ? 'ok' : 'err',
        text: `Sales Sync: ${deductedCount} line(s) deducted via FIFO${
          skipped.length > 0 ? ` • ${skipped.length} row(s) skipped` : ''
        }.`,
      });
      await loadInventoryData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Sales sheet sync failed.';
      setBanner({ type: 'err', text: msg });
    } finally {
      setBusyAction(null);
    }
  };

  const handleBulkExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canSeeCosts || busyAction) return;

    setBusyAction('Importing & validating SKUs...');
    setBanner(null);
    setSkippedReport([]);

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet);

      if (rawRows.length === 0) {
        throw new Error('Uploaded spreadsheet has no rows.');
      }

      const supabase = createClient();
      const bySku = new Map<string, InventoryItem>();
      for (const it of effectiveItems) {
        if (it.sku && it.sku.trim()) bySku.set(it.sku.trim().toLowerCase(), it);
      }

      let createdCount = 0;
      let restockedCount = 0;
      const skipped: SkippedRowReport[] = [];

      for (let idx = 0; idx < Math.min(rawRows.length, 2000); idx += 1) {
        const row = rawRows[idx];
        const rowNum = idx + 2;
        const name = String(row['Item Name'] || row['Name'] || row['item_name'] || '').trim();
        const sku = String(row['SKU / Part Code'] || row['SKU'] || row['sku'] || '').trim();
        const category = String(row['Category'] || row['category'] || 'General').trim();
        const location = String(row['Location / Rack'] || row['Location'] || 'Main Store').trim();
        const unit = String(row['Unit'] || row['unit'] || 'pcs').trim();
        const qty = Math.max(0, cleanNumber(row['Opening Stock'] ?? row['Current Stock'] ?? row['Qty'], 0));
        const minAlert = Math.max(0, cleanNumber(row['Min Alert Level'] ?? row['Min Stock'], 5));
        const cost = Math.max(0, cleanNumber(row['Purchase Cost'] ?? row['Weighted Avg Cost'], 0));
        const sell = Math.max(0, cleanNumber(row['Selling Price'], 0));
        const brand = String(row['Brand'] || '').trim();
        const compatibility = String(row['Compatibility'] || '').trim();

        if (!name && !sku) continue;

        const existing = sku ? bySku.get(sku.toLowerCase()) : undefined;

        if (existing) {
          if (sell > 0 || location !== 'Main Store') {
            await supabase
              .from('inventory_items')
              .update({
                selling_price: sell > 0 ? sell : existing.selling_price,
                location: location || existing.location,
                updated_at: new Date().toISOString(),
              })
              .eq('id', existing.id);
          }
          if (qty > 0) {
            const { error: movErr } = await supabase.from('stock_movements').insert({
              business_id: businessId,
              item_id: existing.id,
              movement_type: 'IN_PURCHASE',
              qty_delta: qty,
              unit_cost_local: cost > 0 ? cost : Number(existing.purchase_price || 0),
              source_currency: activeRegion.currency,
              source_unit_cost: cost > 0 ? cost : Number(existing.purchase_price || 0),
              fx_rate: 1,
              reference_no: 'BULK-LOT-IN',
              notes: `Lot added via ${file.name}`,
              created_by: userId,
            });
            if (movErr) {
              skipped.push({ rowNumber: rowNum, sku, itemName: name, qty, reason: movErr.message });
              continue;
            }
          }
          restockedCount += 1;
          continue;
        }

        if (!name) {
          skipped.push({
            rowNumber: rowNum,
            sku,
            itemName: '',
            qty,
            reason: 'Missing Item Name for new SKU',
          });
          continue;
        }

        const specs: Record<string, string> = {};
        if (brand) specs.brand = brand;
        if (compatibility) specs.compatibility = compatibility;

        const { data: created, error } = await supabase
          .from('inventory_items')
          .insert({
            business_id: businessId,
            name,
            sku,
            category,
            location,
            unit,
            purchase_price: cost,
            last_purchase_price: cost,
            selling_price: sell,
            current_stock: 0,
            min_stock_alert: minAlert,
            specs,
            created_by: userId,
          })
          .select('*')
          .single();

        if (error || !created) {
          skipped.push({
            rowNumber: rowNum,
            sku,
            itemName: name,
            qty,
            reason: error?.message || 'Insert failed',
          });
          continue;
        }

        if (sku) bySku.set(sku.toLowerCase(), created as InventoryItem);
        createdCount += 1;

        if (qty > 0) {
          await supabase.from('stock_movements').insert({
            business_id: businessId,
            item_id: created.id,
            movement_type: 'IN_PURCHASE',
            qty_delta: qty,
            unit_cost_local: cost,
            source_currency: activeRegion.currency,
            source_unit_cost: cost,
            fx_rate: 1,
            reference_no: 'BULK-IMPORT',
            notes: `Imported from ${file.name}`,
            created_by: userId,
          });
        }
      }

      setSkippedReport(skipped);
      setBanner({
        type: 'ok',
        text: `Bulk Import: ${createdCount} new SKUs created, ${restockedCount} existing SKUs restocked${
          skipped.length > 0 ? ` • ${skipped.length} skipped` : ''
        }.`,
      });
      await loadInventoryData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Bulk import failed.';
      setBanner({ type: 'err', text: msg });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSkippedReport = async () => {
    if (skippedReport.length === 0) return;
    const rows = skippedReport.map((r) => ({
      'Excel Row #': r.rowNumber,
      'SKU / Part Code': r.sku,
      'Item Name': r.itemName,
      Qty: r.qty,
      'Skip Reason': r.reason,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Skipped_Rows');
    await downloadWorkbookUniversal(wb, `CollectIQ_Skipped_Rows_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleExportStockExcel = async () => {
    if (effectiveItems.length === 0) {
      setBanner({ type: 'err', text: 'No inventory items to export yet.' });
      return;
    }

    const rows = effectiveItems.map((item) => {
      const qty = Number(item.current_stock || 0);
      const avgCost = Number(item.purchase_price || 0);
      const sell = Number(item.selling_price || 0);
      const base: Record<string, string | number> = {
        'Item Name': item.name,
        'SKU / Part Code': item.sku || '',
        Category: item.category || 'General',
        'Location / Rack': item.location || 'Main Store',
        Unit: item.unit,
        'Current Stock': qty,
        'Min Alert Level': Number(item.min_stock_alert || 0),
        'Stock Status': qty <= Number(item.min_stock_alert || 0) ? 'LOW STOCK' : 'Healthy',
        'Selling Price': sell,
      };
      if (canSeeCosts) {
        base['Weighted Avg Cost'] = avgCost;
        base['Last Lot Cost'] = Number(item.last_purchase_price || 0);
        base['Total Stock Valuation'] = Number((qty * avgCost).toFixed(2));
        base['Expected Retail Value'] = Number((qty * sell).toFixed(2));
      }
      if (item.specs?.brand) base['Brand'] = item.specs.brand;
      if (item.specs?.compatibility) base['Compatibility / Notes'] = item.specs.compatibility;
      return base;
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Stock_Valuation');
    const dateTag = new Date().toISOString().slice(0, 10);
    await downloadWorkbookUniversal(wb, `CollectIQ_Stock_${dateTag}.xlsx`);
  };

  // Consolidated Low-Stock Reorder Export (Excel + Bulk WhatsApp Supplier Order)
  const handleExportConsolidatedReorderExcel = async () => {
    if (lowStockItems.length === 0) {
      setBanner({ type: 'ok', text: 'All items are above minimum stock levels!' });
      return;
    }
    const rows = lowStockItems.map((item) => {
      const current = Number(item.current_stock || 0);
      const minLevel = Number(item.min_stock_alert || 5);
      const suggestedOrderQty = Math.max(minLevel * 2 - current, minLevel, 5);
      const row: Record<string, string | number> = {
        'Item Name': item.name,
        'SKU / Part Code': item.sku || '',
        Category: item.category || 'General',
        'Location / Rack': item.location || 'Main Store',
        Unit: item.unit,
        'Current Stock': current,
        'Min Alert Level': minLevel,
        'Suggested Order Qty': suggestedOrderQty,
      };
      if (canSeeCosts) {
        row['Last Lot Cost'] = Number(item.last_purchase_price || item.purchase_price || 0);
        row['Est. Reorder Budget'] = Number(
          (suggestedOrderQty * Number(item.last_purchase_price || item.purchase_price || 0)).toFixed(2)
        );
      }
      if (item.specs?.brand) row['Brand'] = item.specs.brand;
      return row;
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Low_Stock_Reorder');
    await downloadWorkbookUniversal(wb, `CollectIQ_Reorder_List_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleBulkWhatsAppReorder = () => {
    if (lowStockItems.length === 0) return;
    const topLines = lowStockItems.slice(0, 25).map((item, idx) => {
      const current = Number(item.current_stock || 0);
      const minLevel = Number(item.min_stock_alert || 5);
      const orderQty = Math.max(minLevel * 2 - current, minLevel, 5);
      return `${idx + 1}. *${item.name}*${item.sku ? ` (${item.sku})` : ''} — Order: *${orderQty} ${item.unit}* (In stock: ${current})`;
    });
    const text = `Hello, Purchase Reorder List from *${bizName}* (${lowStockItems.length} items):\n\n${topLines.join(
      '\n'
    )}\n\nPlease confirm availability & best rates.`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  const handleDownloadSampleTemplate = async () => {
    const sample = [
      {
        'Item Name': 'Heavy Duty Brake Pad Set',
        'SKU / Part Code': 'BP-04465-0K',
        Category: 'Brakes',
        'Location / Rack': 'Rack A-2',
        Unit: 'set',
        'Opening Stock': 25,
        'Min Alert Level': 6,
        'Purchase Cost': 320,
        'Selling Price': 480,
        Brand: 'OEM Japan',
        Compatibility: 'Hilux / Fortuner',
      },
      {
        'Item Name': 'PVC Insulated Copper Wire 2.5mm',
        'SKU / Part Code': 'CW-25-90M',
        Category: 'Electrical',
        'Location / Rack': 'Godam B-1',
        Unit: 'coil',
        'Opening Stock': 40,
        'Min Alert Level': 10,
        'Purchase Cost': 1450,
        'Selling Price': 1790,
        Brand: 'Havells',
        Compatibility: '90m Roll',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Inventory_Template');
    await downloadWorkbookUniversal(wb, 'CollectIQ_Inventory_Template.xlsx');
  };

  const openWhatsAppReorder = (item: InventoryItem) => {
    const suggestedQty = Math.max(Number(item.min_stock_alert || 5) * 2, 10);
    const text = `Hello, Reorder Request from *${bizName}*:\n• Item: *${item.name}*${
      item.sku ? `\n• SKU / Code: *${item.sku}*` : ''
    }\n• Current Stock: ${item.current_stock} ${item.unit}\n• Required Qty: *${suggestedQty} ${
      item.unit
    }*\nPlease share availability & best rate.`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  return (
    <main className="mx-auto max-w-5xl px-4 py-5 space-y-5 text-slate-900 dark:text-slate-100">
      {/* Offline / Pending Sync Status Bar */}
      {(isOffline || offlineQueue.length > 0) && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-950/50 px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-amber-900 dark:text-amber-200">
            {isOffline
              ? 'Offline Counter Mode — Daily stock updates are saved safely on this device.'
              : `${offlineQueue.length} offline stock update(s) ready to sync to cloud.`}
          </div>
          {!isOffline && offlineQueue.length > 0 && (
            <button
              type="button"
              onClick={syncOfflineQueueNow}
              className="rounded-xl bg-amber-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-amber-700"
            >
              Sync Now ({offlineQueue.length})
            </button>
          )}
        </div>
      )}

      {/* Header & Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Stock &amp; Valuation Engine</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Daily stock counter, FIFO lot tracking &amp; real-time valuation for <strong>{bizName}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="rounded-xl bg-slate-900 dark:bg-sky-500 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800 dark:hover:bg-sky-400"
          >
            Scan Barcode
          </button>

          <button
            type="button"
            disabled={!!busyAction}
            onClick={() => salesFileInputRef.current?.click()}
            className="rounded-xl border border-emerald-200 dark:border-emerald-700/60 bg-emerald-50 dark:bg-emerald-950/60 px-3 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 disabled:opacity-50"
          >
            Sync Sales Sheet
          </button>
          <input
            ref={salesFileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleSyncSalesExcel}
            className="hidden"
          />

          <button
            type="button"
            onClick={handleExportStockExcel}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50"
          >
            Export Excel
          </button>

          {canSeeCosts && (
            <>
              <button
                type="button"
                onClick={() => setShipmentModalOpen(true)}
                className="rounded-xl border border-sky-200 dark:border-sky-700/60 bg-sky-50 dark:bg-sky-950/60 px-3 py-2 text-xs font-bold text-sky-800 dark:text-sky-300 hover:bg-sky-100"
              >
                Receive Shipment / Bill
              </button>
              <button
                type="button"
                onClick={handleDownloadSampleTemplate}
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50"
              >
                Template
              </button>
              <button
                type="button"
                disabled={!!busyAction}
                onClick={() => fileInputRef.current?.click()}
                className="rounded-xl border border-indigo-200 dark:border-indigo-700/60 bg-indigo-50 dark:bg-indigo-950/60 px-3 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 disabled:opacity-50"
              >
                Bulk Upload
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleBulkExcelImport}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => setItemModalOpen(true)}
                className="rounded-xl bg-slate-900 dark:bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-slate-800"
              >
                + Add Item / SKU
              </button>
            </>
          )}
        </div>
      </div>

      {busyAction && (
        <div className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/60 px-3.5 py-2.5 text-xs font-semibold text-indigo-800 dark:text-indigo-200">
          {busyAction}
        </div>
      )}

      {banner && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium flex flex-wrap items-center justify-between gap-2 ${
            banner.type === 'ok'
              ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200'
              : 'border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{banner.text}</span>
          {skippedReport.length > 0 && (
            <button
              type="button"
              onClick={handleDownloadSkippedReport}
              className="rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-bold text-slate-800 dark:text-slate-100"
            >
              Download Skipped Rows ({skippedReport.length})
            </button>
          )}
        </div>
      )}

      {/* Stock Evaluator Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {canSeeCosts ? 'Stock Valuation (Cost)' : 'Active SKUs'}
          </div>
          <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white">
            {canSeeCosts
              ? formatMoney(evaluation.totalCostValue, activeRegion)
              : `${evaluation.totalSkus} Items`}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {canSeeCosts
              ? `Across ${evaluation.totalSkus} SKUs (Weighted Avg)`
              : 'Cost hidden for staff role'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {canSeeCosts ? 'Retail Value / Margin' : 'Retail Stock Value'}
          </div>
          <div className="mt-1 text-lg font-extrabold text-emerald-700 dark:text-emerald-400">
            {formatMoney(evaluation.totalRetailValue, activeRegion)}
          </div>
          <div className="mt-0.5 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
            {canSeeCosts
              ? `Est. Profit: ${formatMoney(evaluation.projectedProfit, activeRegion)}`
              : 'At current selling prices'}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setStockFilter(stockFilter === 'low' ? 'all' : 'low')}
          className={`text-left rounded-2xl border p-3.5 shadow-xs transition ${
            stockFilter === 'low'
              ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/50'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-amber-300'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
            Low Stock Alerts
          </div>
          <div className="mt-1 text-lg font-extrabold text-amber-700 dark:text-amber-300">
            {evaluation.lowStockCount} Items
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {stockFilter === 'low' ? 'Showing low stock (tap to reset)' : 'Tap to filter reorder list'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStockFilter(stockFilter === 'dead' ? 'all' : 'dead')}
          className={`text-left rounded-2xl border p-3.5 shadow-xs transition ${
            stockFilter === 'dead'
              ? 'border-rose-400 bg-rose-50 dark:bg-rose-950/50'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-rose-300'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400">
            Slow / Dead Stock (30d+)
          </div>
          <div className="mt-1 text-lg font-extrabold text-rose-700 dark:text-rose-300">
            {canSeeCosts
              ? formatMoney(evaluation.deadStockCapital, activeRegion)
              : `${evaluation.deadStockCount} Items`}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {evaluation.deadStockCount} unmoved SKUs
          </div>
        </button>
      </div>

      {/* Consolidated Low-Stock Reorder Action Bar */}
      {lowStockItems.length > 0 && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-semibold text-amber-900 dark:text-amber-200">
            {lowStockItems.length} item(s) are at or below minimum reorder level.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportConsolidatedReorderExcel}
              className="rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100"
            >
              Download Reorder Sheet
            </button>
            <button
              type="button"
              onClick={handleBulkWhatsAppReorder}
              className="rounded-xl bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-700"
            >
              WhatsApp Full Reorder List
            </button>
          </div>
        </div>
      )}

      {/* Sub-navigation & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 p-1">
          <button
            type="button"
            onClick={() => setSubView('catalog')}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              subView === 'catalog'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Daily Stock Counter ({effectiveItems.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('audit')}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              subView === 'audit'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Immutable Audit Log ({movements.length})
          </button>
        </div>

        {subView === 'catalog' && (
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search item, SKU/part code, rack, brand, vehicle..."
            className="w-full sm:w-80 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-slate-900 dark:focus:border-sky-400 focus:outline-none"
          />
        )}
      </div>

      {/* VIEW 1: DAILY STOCK CATALOG */}
      {subView === 'catalog' && (
        <div className="space-y-2.5">
          {loading ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500">
              Loading stock catalog...
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center space-y-2">
              <div className="text-sm font-bold text-slate-800 dark:text-slate-200">No stock items found</div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Add your first SKU manually or upload your existing Excel/CSV stock sheet to start tracking daily stock &amp; valuation.
              </p>
            </div>
          ) : (
            filteredItems.map((item) => {
              const qty = Number(item.current_stock || 0);
              const isLow = qty <= Number(item.min_stock_alert || 0);
              const avgCost = Number(item.purchase_price || 0);
              const lastCost = Number(item.last_purchase_price || 0);
              const costChanged = canSeeCosts && lastCost > 0 && Math.abs(lastCost - avgCost) >= 0.01;

              return (
                <div
                  key={item.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-slate-900 dark:text-white truncate">{item.name}</span>
                      {item.sku && (
                        <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          {item.sku}
                        </span>
                      )}
                      <span className="rounded-md bg-sky-50 dark:bg-sky-950/70 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                        {item.location || 'Main Store'}
                      </span>
                      {isLow && (
                        <button
                          type="button"
                          onClick={() => openWhatsAppReorder(item)}
                          className="rounded-full bg-amber-100 dark:bg-amber-900/60 px-2.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-200"
                        >
                          LOW STOCK • Reorder ↗
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                      <span>
                        Sell: <strong>{formatMoney(item.selling_price, activeRegion)}</strong> / {item.unit}
                      </span>
                      {canSeeCosts && (
                        <>
                          <span>
                            Avg Cost: <strong>{formatMoney(avgCost, activeRegion)}</strong>
                          </span>
                          {costChanged && (
                            <span className="text-indigo-600 dark:text-indigo-400 font-medium">
                              Last Lot: {formatMoney(lastCost, activeRegion)}
                            </span>
                          )}
                          <span className="text-slate-500 dark:text-slate-400">
                            Stock Val: <strong>{formatMoney(qty * avgCost, activeRegion)}</strong>
                          </span>
                        </>
                      )}
                      {item.specs?.brand && <span>Brand: {item.specs.brand}</span>}
                      {item.specs?.compatibility && (
                        <span className="text-slate-500 dark:text-slate-400">Fits: {item.specs.compatibility}</span>
                      )}
                    </div>
                  </div>

                  {/* Right Controls: Live Qty + Fast 1-Tap Buttons */}
                  <div className="flex flex-wrap items-center justify-between sm:justify-end gap-1.5 shrink-0 border-t sm:border-t-0 pt-2.5 sm:pt-0 border-slate-100 dark:border-slate-800">
                    <div className="text-right mr-1">
                      <div
                        className={`text-base font-extrabold ${
                          isLow ? 'text-amber-700 dark:text-amber-400' : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {qty} <span className="text-xs font-medium text-slate-500">{item.unit}</span>
                      </div>
                      <div className="text-[10px] text-slate-400">Min: {item.min_stock_alert}</div>
                    </div>

                    <button
                      type="button"
                      onClick={() => openMovementModal(item, 'OUT_SALE')}
                      className="rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/60 px-2.5 py-1.5 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100"
                    >
                      − Sale
                    </button>

                    <button
                      type="button"
                      onClick={() => openMovementModal(item, 'IN_PURCHASE')}
                      className="rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/60 px-2.5 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100"
                    >
                      + IN
                    </button>

                    <button
                      type="button"
                      onClick={() => setLabelItem(item)}
                      className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-200 hover:bg-slate-50"
                    >
                      Label
                    </button>

                    {canSeeCosts && (
                      <>
                        <button
                          type="button"
                          onClick={() => openMovementModal(item, 'ADJUSTMENT')}
                          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100"
                        >
                          Count
                        </button>
                        <button
                          type="button"
                          onClick={() => openBatchViewer(item)}
                          className="rounded-xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50 dark:bg-indigo-950/60 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100"
                        >
                          Lots
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* VIEW 2: IMMUTABLE DOUBLE-ENTRY AUDIT LOG */}
      {subView === 'audit' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
          <div className="border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-4 py-2.5 text-[11px] font-semibold text-slate-500">
            Tamper-Proof Ledger — Past movements cannot be edited or deleted at database level.
          </div>
          {movements.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">No stock movements recorded yet.</div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {movements.map((m) => (
                <div key={m.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      {m.inventory_items?.name || 'Item'}{' '}
                      {m.inventory_items?.sku ? `(${m.inventory_items.sku})` : ''}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {new Date(m.created_at).toLocaleString()} • {m.movement_type}
                      {m.reference_no ? ` • Ref: ${m.reference_no}` : ''}
                      {m.party_name ? ` • Party: ${m.party_name}` : ''}
                      {m.notes ? ` • ${m.notes}` : ''}
                    </div>
                  </div>
                  <div className="text-right">
                    <div
                      className={`font-extrabold ${
                        Number(m.qty_delta) > 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {Number(m.qty_delta) > 0 ? `+${m.qty_delta}` : m.qty_delta}{' '}
                      {m.inventory_items?.unit || ''}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Bal: {m.balance_after}
                      {canSeeCosts && m.unit_cost_local > 0
                        ? ` • Cost: ${formatMoney(m.unit_cost_local, activeRegion)}`
                        : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: ADD NEW SKU / ITEM */}
      {itemModalOpen && canSeeCosts && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleCreateItem}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Add New Stock Item</h2>
              <button
                type="button"
                onClick={() => setItemModalOpen(false)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="font-semibold text-slate-700 dark:text-slate-300">Item Name *</label>
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g., Oil Filter / Basmati Rice 25kg / Copper Wire"
                  className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">SKU / Part Code (Optional)</label>
                <input
                  value={newSku}
                  onChange={(e) => setNewSku(e.target.value)}
                  placeholder="e.g., 90915-YZZD2"
                  className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">Unit</label>
                <select
                  value={newUnit}
                  onChange={(e) => setNewUnit(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="pcs">pcs</option>
                  <option value="set">set</option>
                  <option value="box">box</option>
                  <option value="kg">kg</option>
                  <option value="ltr">ltr</option>
                  <option value="bag">bag</option>
                  <option value="coil">coil</option>
                  <option value="mtr">mtr</option>
                </select>
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">
                  Purchase / Landed Cost ({activeRegion.currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={newPurchasePrice}
                  onChange={(e) => setNewPurchasePrice(e.target.value)}
                  placeholder="0.00"
                  className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">
                  Selling Price ({activeRegion.currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={newSellingPrice}
                  onChange={(e) => setNewSellingPrice(e.target.value)}
                  placeholder="0.00"
                  className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">Opening Stock Qty</label>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  value={newOpeningStock}
                  onChange={(e) => setNewOpeningStock(e.target.value)}
                  placeholder="0"
                  className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">Low Stock Alert Limit</label>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  value={newMinAlert}
                  onChange={(e) => setNewMinAlert(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowAdvancedFields(!showAdvancedFields)}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              {showAdvancedFields
                ? '− Hide Rack / Brand / Compatibility Details'
                : '+ Add Rack Location, Brand, or Vehicle/Model Compatibility (Optional)'}
            </button>

            {showAdvancedFields && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl bg-slate-50 dark:bg-slate-950 p-3 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">Rack / Godam Location</label>
                  <input
                    value={newLocation}
                    onChange={(e) => setNewLocation(e.target.value)}
                    placeholder="e.g., Rack B-4 / Godam 2"
                    className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">Category</label>
                  <input
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    placeholder="e.g., Brakes / Electrical / Grocery"
                    className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">Brand / Manufacturer</label>
                  <input
                    value={newBrand}
                    onChange={(e) => setNewBrand(e.target.value)}
                    placeholder="e.g., Denso / Bosch / Tata"
                    className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">Compatibility / Variant</label>
                  <input
                    value={newCompatibility}
                    onChange={(e) => setNewCompatibility(e.target.value)}
                    placeholder="e.g., Hilux 2.8 / Size XL"
                    className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setItemModalOpen(false)}
                className="rounded-xl bg-slate-100 dark:bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingItem}
                className="rounded-xl bg-slate-900 dark:bg-emerald-600 px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {savingItem ? 'Saving...' : 'Save Item'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 2: DAILY STOCK UPDATE (+ IN / - OUT / PHYSICAL COUNT) */}
      {moveItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleRecordMovement}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">{moveItem.name}</h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Current Stock: <strong>{moveItem.current_stock} {moveItem.unit}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMoveItem(null)}
                className="font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-950 p-1">
              <button
                type="button"
                onClick={() => setMoveType('OUT_SALE')}
                className={`rounded-lg py-1.5 font-bold ${
                  moveType === 'OUT_SALE' ? 'bg-rose-600 text-white' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                − Sale OUT
              </button>
              <button
                type="button"
                onClick={() => setMoveType('IN_PURCHASE')}
                className={`rounded-lg py-1.5 font-bold ${
                  moveType === 'IN_PURCHASE' ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                + Stock IN
              </button>
              {canSeeCosts && (
                <button
                  type="button"
                  onClick={() => setMoveType('ADJUSTMENT')}
                  className={`rounded-lg py-1.5 font-bold ${
                    moveType === 'ADJUSTMENT' ? 'bg-slate-900 dark:bg-sky-600 text-white' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Daily Count
                </button>
              )}
            </div>

            {moveType === 'ADJUSTMENT' ? (
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">
                  Actual Physical Count in Shop ({moveItem.unit})
                </label>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  required
                  value={physicalCount}
                  onChange={(e) => setPhysicalCount(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-bold"
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Difference will be logged permanently in the audit trail.
                </p>
              </div>
            ) : (
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">
                  Quantity ({moveItem.unit})
                </label>
                <input
                  type="number"
                  step="0.001"
                  min="0.001"
                  required
                  value={moveQty}
                  onChange={(e) => setMoveQty(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-bold"
                />
              </div>
            )}

            {moveType === 'IN_PURCHASE' && canSeeCosts && (
              <div className="rounded-xl border border-indigo-100 dark:border-indigo-800/60 bg-indigo-50/60 dark:bg-indigo-950/40 p-3 space-y-2.5">
                <div className="font-bold text-indigo-900 dark:text-indigo-200">
                  New Lot / Shipment Landed Cost (Auto-updates Weighted Avg)
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">Currency</label>
                    <select
                      value={sourceCurrency}
                      onChange={(e) => {
                        setSourceCurrency(e.target.value);
                        if (e.target.value === activeRegion.currency) setFxRate('1');
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
                    >
                      <option value={activeRegion.currency}>{activeRegion.currency}</option>
                      <option value="USD">USD</option>
                      <option value="AED">AED</option>
                      <option value="INR">INR</option>
                      <option value="ZMW">ZMW</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">Unit Cost</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={sourceUnitCost}
                      onChange={(e) => setSourceUnitCost(e.target.value)}
                      placeholder="0.00"
                      className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      FX → {activeRegion.currency}
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      min="0.0001"
                      value={fxRate}
                      onChange={(e) => setFxRate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
                    />
                  </div>
                </div>
                {Number(sourceUnitCost) > 0 && (
                  <div className="text-[11px] text-indigo-800 dark:text-indigo-300 font-medium">
                    Landed Unit Cost:{' '}
                    <strong>
                      {formatMoney(Number(sourceUnitCost) * Number(fxRate || 1), activeRegion)}
                    </strong>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">
                  {moveType === 'IN_PURCHASE' ? 'Supplier (Optional)' : 'Customer (Optional)'}
                </label>
                <input
                  value={moveParty}
                  onChange={(e) => setMoveParty(e.target.value)}
                  placeholder="Party name"
                  className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">Bill / Lot Ref (Optional)</label>
                <input
                  value={moveRef}
                  onChange={(e) => setMoveRef(e.target.value)}
                  placeholder="INV / Container #"
                  className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setMoveItem(null)}
                className="rounded-xl bg-slate-100 dark:bg-slate-800 px-4 py-2 font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingMove}
                className="rounded-xl bg-slate-900 dark:bg-emerald-600 px-5 py-2 font-bold text-white disabled:opacity-50"
              >
                {savingMove ? 'Recording...' : 'Confirm Stock Update'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 3: LOT-WISE FIFO BATCH VIEWER (OWNER / ACCOUNTANT ONLY) */}
      {batchItem && canSeeCosts && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4 text-xs max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">Lot-Wise Batch History (FIFO)</h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {batchItem.name} • Weighted Avg Cost:{' '}
                  <strong>{formatMoney(Number(batchItem.purchase_price || 0), activeRegion)}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBatchItem(null)}
                className="font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                Close
              </button>
            </div>

            {loadingBatches ? (
              <div className="py-6 text-center text-slate-500">Loading lots...</div>
            ) : batches.length === 0 ? (
              <div className="py-6 text-center text-slate-500">No purchase lots recorded yet.</div>
            ) : (
              <div className="space-y-2">
                {batches.map((b) => (
                  <div
                    key={b.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">
                        {b.batch_code} {b.supplier_name ? `• ${b.supplier_name}` : ''}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Received: {new Date(b.received_at).toLocaleDateString()} • Orig:{' '}
                        {b.source_unit_cost ?? b.unit_cost_local} {b.source_currency} (FX {b.fx_rate})
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-extrabold text-slate-900 dark:text-white">
                        {formatMoney(b.unit_cost_local, activeRegion)} / {batchItem.unit}
                      </div>
                      <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        {b.qty_remaining} / {b.qty_received} left
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL 4: MULTI-ITEM SHIPMENT / BULK PURCHASE RECEIVING */}
      {shipmentModalOpen && canSeeCosts && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveShipment}
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4 text-xs max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Receive Shipment / Multi-Item Purchase Bill
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Enter supplier currency, FX rate &amp; freight/customs duty % once—landed cost is computed for every lot.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShipmentModalOpen(false)}
                className="font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 p-3">
              <div className="col-span-2">
                <label className="font-semibold text-slate-700 dark:text-slate-300">Supplier / Exporter</label>
                <input
                  value={shipSupplier}
                  onChange={(e) => setShipSupplier(e.target.value)}
                  placeholder="e.g., Al Futtaim Auto Dubai"
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">Container / Bill #</label>
                <input
                  value={shipRefNo}
                  onChange={(e) => setShipRefNo(e.target.value)}
                  placeholder="CNT-904"
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">Currency &amp; FX</label>
                <div className="mt-1 flex gap-1">
                  <select
                    value={shipCurrency}
                    onChange={(e) => {
                      setShipCurrency(e.target.value);
                      if (e.target.value === activeRegion.currency) setShipFxRate('1');
                    }}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1.5"
                  >
                    <option value={activeRegion.currency}>{activeRegion.currency}</option>
                    <option value="USD">USD</option>
                    <option value="AED">AED</option>
                    <option value="INR">INR</option>
                    <option value="ZMW">ZMW</option>
                  </select>
                  <input
                    type="number"
                    step="0.0001"
                    min="0.0001"
                    value={shipFxRate}
                    onChange={(e) => setShipFxRate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
                  />
                </div>
              </div>
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300">Freight/Duty +%</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={shipLandedExtraPct}
                  onChange={(e) => setShipLandedExtraPct(e.target.value)}
                  placeholder="0"
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                />
              </div>
            </div>

            <div className="space-y-2">
              {shipLines.map((line, idx) => {
                const unitForeign = cleanNumber(line.sourceUnitCost, 0);
                const landedLocal =
                  unitForeign *
                  Math.max(0.000001, cleanNumber(shipFxRate, 1)) *
                  (1 + Math.max(0, cleanNumber(shipLandedExtraPct, 0)) / 100);

                return (
                  <div key={line.key} className="grid grid-cols-12 gap-2 items-center">
                    <div className="col-span-6">
                      <select
                        value={line.itemId}
                        onChange={(e) => {
                          const next = [...shipLines];
                          next[idx] = { ...line, itemId: e.target.value };
                          setShipLines(next);
                        }}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
                      >
                        <option value="">-- Select SKU / Item --</option>
                        {effectiveItems.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.sku ? `[${it.sku}] ` : ''}{it.name} (Stock: {it.current_stock})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-2">
                      <input
                        type="number"
                        step="0.001"
                        min="0.001"
                        value={line.qty}
                        onChange={(e) => {
                          const next = [...shipLines];
                          next[idx] = { ...line, qty: e.target.value };
                          setShipLines(next);
                        }}
                        placeholder="Qty"
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
                      />
                    </div>
                    <div className="col-span-3">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={line.sourceUnitCost}
                        onChange={(e) => {
                          const next = [...shipLines];
                          next[idx] = { ...line, sourceUnitCost: e.target.value };
                          setShipLines(next);
                        }}
                        placeholder={`Rate (${shipCurrency})`}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
                      />
                      {unitForeign > 0 && (
                        <div className="text-[10px] text-indigo-700 dark:text-indigo-300 mt-0.5">
                          Landed: {formatMoney(landedLocal, activeRegion)}
                        </div>
                      )}
                    </div>
                    <div className="col-span-1 text-right">
                      {shipLines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setShipLines(shipLines.filter((_, i) => i !== idx))}
                          className="text-rose-600 font-bold px-1.5 py-1"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() =>
                  setShipLines([
                    ...shipLines,
                    { key: `line-${Date.now()}-${shipLines.length}`, itemId: '', qty: '1', sourceUnitCost: '' },
                  ])
                }
                className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-3 py-1.5 font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50"
              >
                + Add Another Line Item
              </button>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShipmentModalOpen(false)}
                className="rounded-xl bg-slate-100 dark:bg-slate-800 px-4 py-2 font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingShipment}
                className="rounded-xl bg-slate-900 dark:bg-emerald-600 px-5 py-2 font-bold text-white disabled:opacity-50"
              >
                {savingShipment ? 'Receiving Lots...' : 'Post All Lots to Stock'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 5: CAMERA BARCODE / QR SCANNER */}
      {scannerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Scan Item Barcode / SKU</h2>
              <button
                type="button"
                onClick={() => setScannerOpen(false)}
                className="font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="overflow-hidden rounded-xl bg-slate-950 aspect-video relative flex items-center justify-center">
              <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
              <div className="pointer-events-none absolute inset-6 rounded-xl border-2 border-emerald-400/80" />
            </div>

            {cameraError && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 p-2.5 text-[11px] text-amber-800 dark:text-amber-200">
                {cameraError}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleDetectedBarcode(manualScanCode);
              }}
              className="flex gap-2"
            >
              <input
                autoFocus
                value={manualScanCode}
                onChange={(e) => setManualScanCode(e.target.value)}
                placeholder="Or scan with USB scanner / type SKU code..."
                className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
              <button
                type="submit"
                className="rounded-xl bg-slate-900 dark:bg-sky-500 px-4 py-2 font-bold text-white"
              >
                Lookup
              </button>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 6: PRINTABLE SHELF / RACK LABEL */}
      {labelItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Shelf / Box SKU Label</h2>
              <button
                type="button"
                onClick={() => setLabelItem(null)}
                className="font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="rounded-xl border-2 border-dashed border-slate-400 p-4 text-center space-y-1.5 bg-white text-slate-900">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                {bizName} • {labelItem.location || 'Main Store'}
              </div>
              <div className="text-base font-extrabold text-slate-900">{labelItem.name}</div>
              {labelItem.sku && (
                <div className="inline-block rounded bg-slate-900 px-3 py-1 font-mono text-sm font-bold tracking-widest text-white">
                  {labelItem.sku}
                </div>
              )}
              <div className="pt-1 text-sm font-bold text-slate-800">
                MRP / Price: {formatMoney(labelItem.selling_price, activeRegion)} / {labelItem.unit}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLabelItem(null)}
                className="rounded-xl bg-slate-100 dark:bg-slate-800 px-4 py-2 font-semibold text-slate-700 dark:text-slate-200"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="rounded-xl bg-slate-900 dark:bg-emerald-600 px-5 py-2 font-bold text-white"
              >
                Print Label
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
