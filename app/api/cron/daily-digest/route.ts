import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export async function GET(req: NextRequest) {
  try {
    const authHeader = req.headers.get('authorization');
    const cronSecret = process.env.CRON_SECRET || process.env.INGEST_WEBHOOK_SECRET;
    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json({ error: 'Missing Supabase credentials' }, { status: 500 });
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);
    const todayIso = new Date().toISOString().split('T')[0];
    const dayStartIso = `${todayIso}T00:00:00.000Z`;

    const { data: businesses } = await supabase
      .from('businesses')
      .select('id, business_name, phone');

    const digests = [];

    for (const biz of businesses || []) {
      const [todaysInvRes, overdueInvRes, stockItemsRes, todaysMovRes] = await Promise.all([
        supabase
          .from('invoices')
          .select('amount, status, audit_flags')
          .eq('business_id', biz.id)
          .eq('invoice_date', todayIso),
        supabase
          .from('invoices')
          .select('amount, amount_paid')
          .eq('business_id', biz.id)
          .neq('status', 'paid')
          .lt('due_date', todayIso),
        supabase
          .from('inventory_items')
          .select('current_stock, purchase_price, min_stock_alert')
          .eq('business_id', biz.id)
          .eq('is_active', true),
        supabase
          .from('stock_movements')
          .select('movement_type, qty_delta, unit_cost_local, realized_cogs, unit_sale_price')
          .eq('business_id', biz.id)
          .gte('created_at', dayStartIso),
      ]);

      const todaysInvoices = todaysInvRes.data || [];
      const overdueInvoices = overdueInvRes.data || [];
      const stockItems = stockItemsRes.data || [];
      const todaysMovements = todaysMovRes.data || [];

      const addedCount = todaysInvoices.length;
      const addedTotal = todaysInvoices.reduce((sum, inv) => sum + Number(inv.amount || 0), 0);
      const alertCount = todaysInvoices.reduce(
        (sum, inv) => sum + (Array.isArray(inv.audit_flags) && inv.audit_flags.length > 0 ? 1 : 0),
        0
      );
      const overdueTotal = overdueInvoices.reduce(
        (sum, inv) => sum + Math.max(0, Number(inv.amount || 0) - Number(inv.amount_paid || 0)),
        0
      );

      // Inventory Closing Metrics
      const totalStockVal = stockItems.reduce(
        (sum, it) => sum + Number(it.current_stock || 0) * Number(it.purchase_price || 0),
        0
      );
      const lowStockCount = stockItems.filter(
        (it) => Number(it.current_stock || 0) <= Number(it.min_stock_alert || 0)
      ).length;

      let todaySalesRevenue = 0;
      let todaySalesCogs = 0;
      let manualAdjustments = 0;

      for (const m of todaysMovements) {
        if (m.movement_type === 'OUT_SALE') {
          const soldUnits = Math.abs(Number(m.qty_delta || 0));
          todaySalesRevenue += soldUnits * Number(m.unit_sale_price || 0);
          todaySalesCogs += Number(m.realized_cogs || 0);
        } else if (m.movement_type === 'ADJUSTMENT' || m.movement_type === 'DAMAGE_OUT') {
          manualAdjustments += 1;
        }
      }

      if (
        addedCount === 0 &&
        overdueTotal === 0 &&
        todaysMovements.length === 0 &&
        lowStockCount === 0
      ) {
        continue;
      }

      const lines = [
        `📊 *CollectIQ Daily Closing Summary – ${biz.business_name || 'Your Business'}*`,
        `• Today's Bills: *${addedCount}* (${addedTotal.toLocaleString('en-US')})`,
        `• Invoice Audit Alerts: *${alertCount}*`,
        `• Overdue Receivables: *${overdueTotal.toLocaleString('en-US')}*`,
      ];

      if (stockItems.length > 0 || todaysMovements.length > 0) {
        const estProfit = Math.max(0, todaySalesRevenue - todaySalesCogs);
        lines.push(
          `📦 *Stock & Godam Closing:*`,
          `• Today Stock Sales: *${todaySalesRevenue.toLocaleString('en-US')}* (FIFO Profit: *${estProfit.toLocaleString('en-US')}*)`,
          `• Closing Godam Value: *${totalStockVal.toLocaleString('en-US')}* (${lowStockCount} Low Stock)`,
          `• Manual Stock Adjustments Today: *${manualAdjustments}*`
        );
      }

      const message = lines.join('\n');

      const waToken = process.env.WHATSAPP_CLOUD_TOKEN;
      const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
      if (waToken && waPhoneId && biz.phone) {
        const toDigits = String(biz.phone).replace(/\D/g, '');
        const formattedPhone = toDigits.length === 10 ? `91${toDigits}` : toDigits;
        await fetch(`https://graph.facebook.com/v20.0/${waPhoneId}/messages`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${waToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: formattedPhone,
            type: 'text',
            text: { body: message },
          }),
        }).catch(() => null);
      }

      digests.push({ businessId: biz.id, phone: biz.phone, message });
    }

    return NextResponse.json({ ok: true, sent: digests.length, digests });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Digest failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
