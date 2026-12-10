import { SupabaseClient } from '@supabase/supabase-js';

export interface ScannedLineItem {
  name: string;
  quantity?: number;
  unit_price?: number;
  taxable_amount?: number;
  gst_amount?: number;
  total_amount?: number;
}

export interface AuditFlag {
  type: 'PRICE_HIKE' | 'MATH_MISMATCH' | 'GST_MISMATCH';
  severity: 'high' | 'medium';
  item?: string;
  message: string;
  expected?: number;
  actual?: number;
  diff_pct?: number;
}

const normalize = (str: string) =>
  str.toLowerCase().replace(/[^a-z0-9]/g, '').trim();

export async function runInvoiceAudit(params: {
  supabase: SupabaseClient;
  businessId: string;
  partyName: string;
  invoiceNumber?: string;
  declaredTotal: number;
  items: ScannedLineItem[];
  updatePriceHistory?: boolean;
}): Promise<AuditFlag[]> {
  const {
    supabase,
    businessId,
    partyName,
    invoiceNumber,
    declaredTotal,
    items = [],
    updatePriceHistory = false,
  } = params;

  const flags: AuditFlag[] = [];
  const normParty = normalize(partyName || 'unknown');
  let calculatedSum = 0;

  for (const item of items) {
    const qty = Number(item.quantity || 1);
    const unitPrice = Number(item.unit_price || 0);
    const gst = Number(item.gst_amount || 0);
    const rowTotal =
      item.total_amount !== undefined
        ? Number(item.total_amount)
        : qty * unitPrice + gst;

    calculatedSum += rowTotal;

    if (unitPrice > 0 && item.total_amount !== undefined) {
      const expectedRow = qty * unitPrice + gst;
      if (Math.abs(expectedRow - rowTotal) > 1) {
        flags.push({
          type: 'MATH_MISMATCH',
          severity: 'high',
          item: item.name,
          expected: Number(expectedRow.toFixed(2)),
          actual: rowTotal,
          message: `${item.name}: ${qty} × ₹${unitPrice} + ₹${gst} GST should be ₹${expectedRow.toFixed(2)}, billed ₹${rowTotal}`,
        });
      }
    }

    if (unitPrice > 0 && item.name) {
      const normItem = normalize(item.name);
      const { data: prev } = await supabase
        .from('vendor_item_prices')
        .select('last_unit_price, last_invoice_number')
        .eq('business_id', businessId)
        .eq('party_name_normalized', normParty)
        .eq('item_name_normalized', normItem)
        .maybeSingle();

      if (prev && Number(prev.last_unit_price) > 0) {
        const oldPrice = Number(prev.last_unit_price);
        const diffPct = ((unitPrice - oldPrice) / oldPrice) * 100;

        if (diffPct > 5) {
          flags.push({
            type: 'PRICE_HIKE',
            severity: 'high',
            item: item.name,
            expected: oldPrice,
            actual: unitPrice,
            diff_pct: Number(diffPct.toFixed(1)),
            message: `${item.name} jumped +${diffPct.toFixed(1)}% (₹${oldPrice} → ₹${unitPrice}) vs previous bill`,
          });
        }
      }

      if (updatePriceHistory) {
        await supabase.from('vendor_item_prices').upsert(
          {
            business_id: businessId,
            party_name_normalized: normParty,
            item_name_normalized: normItem,
            last_unit_price: unitPrice,
            last_invoice_number: invoiceNumber || null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'business_id,party_name_normalized,item_name_normalized' }
        );
      }
    }
  }

  if (items.length > 0 && declaredTotal > 0 && calculatedSum > 0) {
    if (Math.abs(calculatedSum - declaredTotal) > 2) {
      flags.push({
        type: 'MATH_MISMATCH',
        severity: 'high',
        expected: Number(calculatedSum.toFixed(2)),
        actual: declaredTotal,
        message: `Line items sum to ₹${calculatedSum.toFixed(2)}, but invoice total is ₹${declaredTotal}`,
      });
    }
  }

  return flags;
}
