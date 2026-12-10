import { runInvoiceAudit } from '@/lib/audit-engine';
import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { createClient } from '@/lib/supabase/server';

const scanRateLimit = new Map<string, number[]>();
const ALLOWED_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

export async function POST(req: Request) {
  try {
    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: 'Scan service key missing on server. Add GEMINI_API_KEY in Vercel env.' },
        { status: 500 }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const now = Date.now();
    const recent = (scanRateLimit.get(user.id) || []).filter((t) => now - t < 10 * 60 * 1000);
    if (recent.length >= 20) {
      return NextResponse.json({ error: 'Too many photo scans. Please wait a few minutes.' }, { status: 429 });
    }
    recent.push(now);
    scanRateLimit.set(user.id, recent);

    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    if (!file) return NextResponse.json({ error: 'No photo uploaded' }, { status: 400 });

    const mime = (file.type || 'image/jpeg').toLowerCase();
    if (file.type && !ALLOWED_MIMES.has(mime)) {
      return NextResponse.json(
        { error: 'Unsupported file format. Please click or upload a JPG/PNG photo.' },
        { status: 400 }
      );
    }
    if (file.size > 8 * 1024 * 1024) {
      return NextResponse.json({ error: 'Photo is too large. Please retry.' }, { status: 400 });
    }

    const bytes = await file.arrayBuffer();
    const base64Data = Buffer.from(bytes).toString('base64');
    const todayIso = new Date().toISOString().split('T')[0];

    const ai = new GoogleGenAI({ apiKey, vertexai: false });

    const prompt = `You are an expert Indian shopkeeper khata & invoice OCR parser.
Inspect this photo carefully. It may contain:
1) A SINGLE printed/handwritten bill or receipt, OR
2) A NOTEBOOK / KHATA REGISTER PAGE with MULTIPLE lines/rows where each line has a different party/customer name and amount (e.g. "Ramesh 4500", "Mahavir Hardware - 12,000", etc.).

Differentiate EVERY distinct line/bill entry into its own object in the "entries" array.
Return ONLY valid JSON in this exact format:
{
  "entries": [
    {
      "partyName": "Customer or Party Name",
      "phone": "10-digit phone number if written, else empty string",
      "invoiceNumber": "Bill/Invoice number if written, else BILL-01, BILL-02...",
      "amount": 1500,
      "dueDate": "YYYY-MM-DD if written, else ${todayIso}",
      "items": [
        { "name": "Item name if itemized bill", "quantity": 1, "unit_price": 500, "gst_amount": 0, "total_amount": 500 }
      ]
    }
  ]
}
Rules:
- Separate every line/row of a notebook or register into distinct entries; do NOT merge different people into one entry.
- If it is a single bill with multiple line items for ONE customer, return 1 entry with the Grand Total / Net Payable amount.
- Read rotated, sideways, or upside-down handwritten register pages and printed bills carefully.
- Extract EVERY row/entry with:
  - "party_name": exact customer/vendor/shop name (e.g., "Shayam trader" — never leave blank if any name is written).
  - "amount": clean positive number without currency symbols or commas (e.g., 5000).
  - "invoice_number": bill/inv number if written (e.g., "2201"), otherwise "".
  - "due_date": convert any written date (like 12/12/26 or 12-12-2026) into strict ISO format "YYYY-MM-DD" (e.g., "2026-12-12").
- If no clear party/amount is readable, return {"entries": []}.`;

    const models = ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-pro'];
    let response: any = null;
    let lastErr: any = null;
    // 503_RETRY_ADDED: try each model with brief backoff if 503 high-demand occurs
    const attempts = ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-pro'];
    for (let idx = 0; idx < attempts.length; idx++) {
      const model = attempts[idx];
      if (idx >= models.length) {
        await new Promise((r) => setTimeout(r, 450));
      }
      try {
        response = await ai.models.generateContent({
          model,
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            { inlineData: { mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime, data: base64Data } },
          ],
        },
      ],
      config: { responseMimeType: 'application/json' },
    });
        if (response?.text) break;
      } catch (e: any) {
        lastErr = e;
      }
    }
    if (!response) throw lastErr || new Error('All OCR models busy. Please retry.');

    const rawText = (response.text || '{"entries":[]}').replace(/```json|```/gi, '').trim();
    const parsed = JSON.parse(rawText);
    const entries = Array.isArray(parsed.entries)
      ? parsed.entries
          .filter((e: any) => e && (e.partyName || Number(e.amount) > 0))
          .map((e: any, i: number) => ({
            partyName: String(e.partyName || e.party_name || `Party ${i + 1}`).trim(),
        party_name: String(e.partyName || e.party_name || '').trim(),
            phone: String(e.phone || '').trim(),
            invoiceNumber: String(e.invoiceNumber || e.invoice_number || `BILL-${String(i + 1).padStart(2, '0')}`).trim(),
        invoice_number: String(e.invoiceNumber || e.invoice_number || '').trim(),
            amount: Number(String(e.amount || 0).replace(/[^0-9.]/g, '')) || 0,
            dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(e.dueDate || e.due_date || '')) ? String(e.dueDate || e.due_date) : todayIso,
        due_date: /^\d{4}-\d{2}-\d{2}$/.test(String(e.dueDate || e.due_date || '')) ? String(e.dueDate || e.due_date) : todayIso,
          }))
          .filter((e: any) => e.amount > 0)
      : [];

    const { data: membership } = await supabase
      .from("business_members")
      .select("business_id")
      .eq("user_id", user.id)
      .limit(1)
      .maybeSingle();

    const auditedEntries = await Promise.all(
      entries.map(async (entry: any, idx: number) => {
        const rawItems = Array.isArray(parsed.entries?.[idx]?.items) ? parsed.entries[idx].items : [];
        if (!membership?.business_id) return { ...entry, items: rawItems, audit_flags: [] };
        try {
          const audit_flags = await runInvoiceAudit({
            supabase,
            businessId: membership.business_id,
            partyName: entry.partyName || entry.party_name || "",
            invoiceNumber: entry.invoiceNumber || entry.invoice_number,
            declaredTotal: Number(entry.amount || 0),
            items: rawItems,
            updatePriceHistory: false,
          });
          return { ...entry, items: rawItems, audit_flags };
        } catch {
          return { ...entry, items: rawItems, audit_flags: [] };
        }
      })
    );

    return NextResponse.json({ entries: auditedEntries });
  } catch (err: any) {
    console.error('Scan bill error:', err?.message || err);
    return NextResponse.json(
      { error: err?.message ? `Scan failed: ${err.message}` : 'Could not read photo clearly. Try a brighter close-up.' },
      { status: 500 }
    );
  }
}
