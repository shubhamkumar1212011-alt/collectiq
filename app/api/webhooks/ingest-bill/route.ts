import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { GoogleGenAI } from '@google/genai';
import { runInvoiceAudit } from '@/lib/audit-engine';

export async function POST(req: NextRequest) {
  try {
    // 1. Verify webhook secret header or query param
    const expectedSecret = process.env.INGEST_WEBHOOK_SECRET;
    const providedSecret =
      req.headers.get('x-webhook-secret') ||
      req.nextUrl.searchParams.get('secret');

    if (!expectedSecret || providedSecret !== expectedSecret) {
      return NextResponse.json({ error: 'Invalid webhook secret' }, { status: 401 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
    const geminiKey =
      process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY!;

    if (!supabaseUrl || !serviceRoleKey || !geminiKey) {
      return NextResponse.json(
        { error: 'Missing server environment variables' },
        { status: 500 }
      );
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);
    const body = await req.json();

    // 2. Normalize sender (phone from WhatsApp or email from Resend/Postmark)
    const rawFrom = String(body.from || body.sender || body.From || '').trim();
    const cleanDigits = rawFrom.replace(/\D/g, '').slice(-10);
    const cleanEmail = rawFrom.toLowerCase();

    let businessId: string | null = body.businessId || null;

    if (!businessId && cleanDigits.length === 10) {
      const { data: biz } = await supabase
        .from('businesses')
        .select('id')
        .ilike('phone', `%${cleanDigits}%`)
        .limit(1)
        .maybeSingle();
      businessId = biz?.id || null;
    }

    if (!businessId && cleanEmail.includes('@')) {
      const { data: member } = await supabase
        .from('business_members')
        .select('business_id')
        .ilike('invited_email', cleanEmail)
        .limit(1)
        .maybeSingle();
      businessId = member?.business_id || null;
    }

    if (!businessId) {
      return NextResponse.json(
        { error: 'Sender not mapped to any CollectIQ business', sender: rawFrom },
        { status: 404 }
      );
    }

    // 3. Extract base64 file (either direct base64 attachment or downloadable mediaUrl)
    let base64Data: string = body.base64 || '';
    let mimeType: string = body.mimeType || 'image/jpeg';

    const mediaUrl = body.mediaUrl || body.MediaUrl0 || body.imageUrl;
    if (!base64Data && mediaUrl) {
      const parsedUrl = new URL(mediaUrl);
      if (parsedUrl.protocol !== "https:" || /^(localhost|127.|10.|192.168.|169.254.)/.test(parsedUrl.hostname)) {
        return NextResponse.json({ error: "Blocked unsafe media URL" }, { status: 400 });
      }
      const mediaRes = await fetch(parsedUrl.toString());
      if (!mediaRes.ok) {
        return NextResponse.json({ error: 'Failed to fetch media URL' }, { status: 400 });
      }
      mimeType = mediaRes.headers.get('content-type') || mimeType;
      const arrBuf = await mediaRes.arrayBuffer();
      base64Data = Buffer.from(arrBuf).toString('base64');
    }

    if (!base64Data) {
      return NextResponse.json(
        { error: 'No bill image/PDF payload found' },
        { status: 400 }
      );
    }

    // 4. Parse bill via Gemini Vision
    const ai = new GoogleGenAI({ apiKey: geminiKey, vertexai: false });
    const todayIso = new Date().toISOString().split('T')[0];

    const prompt = `Extract bill details from this forwarded invoice/receipt. Return ONLY valid JSON:
{
  "entries": [
    {
      "partyName": "Vendor or Customer Name",
      "phone": "10-digit phone if present else empty string",
      "invoiceNumber": "Invoice number if present else WA-BILL",
      "amount": 1500,
      "dueDate": "YYYY-MM-DD if written else ${todayIso}",
      "items": [
        { "name": "Item name", "quantity": 1, "unit_price": 500, "gst_amount": 0, "total_amount": 500 }
      ]
    }
  ]
}`;

    const aiRes = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            { inlineData: { data: base64Data, mimeType } },
          ],
        },
      ],
      config: { responseMimeType: 'application/json' },
    });

    const parsed = JSON.parse(
      (aiRes.text || '{"entries":[]}').replace(/```json|```/gi, '').trim()
    );
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];

    const results = [];

    for (const entry of entries) {
      const amount = Number(entry.amount || 0);
      if (amount <= 0) continue;

      const partyName = String(entry.partyName || 'Forwarded Vendor').trim();
      const invoiceNumber = String(entry.invoiceNumber || `AUTO-${Date.now()}`).trim();
      const items = Array.isArray(entry.items) ? entry.items : [];

      // 5. Run deterministic price & math audit + update price baseline
      const auditFlags = await runInvoiceAudit({
        supabase,
        businessId,
        partyName,
        invoiceNumber,
        declaredTotal: amount,
        items,
        updatePriceHistory: true,
      });

      // 6. Find or create party in customers table
      let { data: customer } = await supabase
        .from('customers')
        .select('id')
        .eq('business_id', businessId)
        .ilike('name', partyName)
        .limit(1)
        .maybeSingle();

      if (!customer) {
        const { data: created } = await supabase
          .from('customers')
          .insert({
            business_id: businessId,
            name: partyName,
            phone: entry.phone || null,
          })
          .select('id')
          .single();
        customer = created;
      }

      // 7. Insert invoice with audit_flags
      const { data: inserted } = await supabase
        .from('invoices')
        .insert({
          business_id: businessId,
          customer_id: customer?.id || null,
          invoice_number: invoiceNumber,
          amount,
          amount_paid: 0,
          invoice_date: todayIso,
          due_date: entry.dueDate || todayIso,
          status: 'pending',
          payment_mode: 'auto_ingest',
          audit_flags: auditFlags,
        })
        .select('id')
        .single();

      // 8. Log to audit_logs
      await supabase.from('audit_logs').insert({
        business_id: businessId,
        action_type: auditFlags.length > 0 ? 'INGEST_AUDIT_ALERT' : 'INGEST_BILL_ADDED',
        file_name: invoiceNumber,
        summary: `${partyName} — ₹${amount}${auditFlags.length > 0 ? ` (${auditFlags.length} audit alerts)` : ''}`,
        snapshot: { invoiceId: inserted?.id, auditFlags },
      });

      results.push({
        invoiceId: inserted?.id,
        partyName,
        invoiceNumber,
        amount,
        auditFlags,
      });
    }

    // 9. Build crisp WhatsApp/Email reply summary
    const replyLines = results.map((r) => {
      const alertText =
        r.auditFlags.length > 0
          ? ` ⚠️ Alert: ${r.auditFlags.map((f) => f.message).join('; ')}`
          : ' (Verified Clean)';
      return `✅ ${r.partyName} (#${r.invoiceNumber}) — ₹${r.amount}${alertText}`;
    });

    return NextResponse.json({
      ok: true,
      ingestedCount: results.length,
      replyText:
        replyLines.length > 0
          ? replyLines.join('\n')
          : 'Could not extract readable bill amounts from attachment.',
      results,
    });
  } catch (err: any) {
    console.error('Ingest webhook error:', err);
    return NextResponse.json(
      { error: err?.message || 'Webhook ingestion failed' },
      { status: 500 }
    );
  }
}
