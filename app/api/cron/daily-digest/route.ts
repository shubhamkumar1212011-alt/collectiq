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

    const { data: businesses } = await supabase
      .from('businesses')
      .select('id, business_name, phone');

    const digests = [];

    for (const biz of businesses || []) {
      const { data: todaysInvoices } = await supabase
        .from('invoices')
        .select('amount, status, audit_flags')
        .eq('business_id', biz.id)
        .eq('invoice_date', todayIso);

      const { data: overdueInvoices } = await supabase
        .from('invoices')
        .select('amount, amount_paid')
        .eq('business_id', biz.id)
        .neq('status', 'paid')
        .lt('due_date', todayIso);

      const addedCount = (todaysInvoices || []).length;
      const addedTotal = (todaysInvoices || []).reduce(
        (sum, inv) => sum + Number(inv.amount || 0),
        0
      );
      const alertCount = (todaysInvoices || []).reduce(
        (sum, inv) =>
          sum + (Array.isArray(inv.audit_flags) && inv.audit_flags.length > 0 ? 1 : 0),
        0
      );
      const overdueTotal = (overdueInvoices || []).reduce(
        (sum, inv) => sum + Math.max(0, Number(inv.amount || 0) - Number(inv.amount_paid || 0)),
        0
      );

      if (addedCount === 0 && overdueTotal === 0) continue;

      const message = [
        `📊 *CollectIQ Daily 8 PM Summary — ${biz.business_name || 'Your Business'}*`,
        `• Today's Bills: *${addedCount}* (₹${addedTotal.toLocaleString('en-IN')})`,
        `• Audit Alerts Caught: *${alertCount}*`,
        `• Total Overdue Receivables: *₹${overdueTotal.toLocaleString('en-IN')}*`,
      ].join('\n');

      // Optional WhatsApp Cloud API auto-send if configured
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
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Digest failed' }, { status: 500 });
  }
}
