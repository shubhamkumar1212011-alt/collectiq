import { NextResponse } from 'next/server';
import { GoogleGenAI, Type } from '@google/genai';
import { createClient } from '@/lib/supabase/server';

const pdfRateLimit = new Map<string, number[]>();

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  vertexai: false,
});

export async function POST(req: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const now = Date.now();
    const recent = (pdfRateLimit.get(user.id) || []).filter((t) => now - t < 10 * 60 * 1000);
    if (recent.length >= 10) {
      return NextResponse.json(
        { error: 'Too many PDF uploads. Please wait a few minutes and try again.' },
        { status: 429 }
      );
    }
    recent.push(now);
    pdfRateLimit.set(user.id, recent);

    const formData = await req.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json({ error: 'No PDF file uploaded' }, { status: 400 });
    }
        const headerBytes = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    const magic = String.fromCharCode(...headerBytes);
    if (magic !== "%PDF-") {
      return NextResponse.json({ error: "Invalid file format. Only genuine PDF documents are allowed." }, { status: 400 });
    }
    if (file.size > 5 * 1024 * 1024) {
      return NextResponse.json(
        { error: 'PDF file exceeds the 5 MB size limit' },
        { status: 413 }
      );
    }


    const arrayBuffer = await file.arrayBuffer();
    const base64Data = Buffer.from(arrayBuffer).toString('base64');

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: [
        {
          inlineData: {
            mimeType: 'application/pdf',
            data: base64Data,
          },
        },
        `Extract all pending customer invoices / bills receivable from this Indian B2B accounting ledger or invoice PDF (TallyPrime Bills Receivable, Busy, Marg ERP, Zoho Books, Vyapar, or tax invoices).
Rules:
- Return one object per pending invoice/bill.
- Ignore grand total rows, opening/closing summary footers, or zero-balance settled bills.
- Format due_date as YYYY-MM-DD (if only invoice date is present, add 15 days; if missing, use today's date).
- Extract Indian 10-digit mobile/WhatsApp phone number if shown anywhere for that party, else return empty string.
- Return numeric amount (pending/closing balance if partially paid, otherwise total invoice amount).`,
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              business_name: { type: Type.STRING },
              contact_name: { type: Type.STRING },
              phone: { type: Type.STRING },
              invoice_number: { type: Type.STRING },
              due_date: { type: Type.STRING },
              amount: { type: Type.NUMBER },
              amount_paid: { type: Type.NUMBER },
            },
            required: ['business_name', 'invoice_number', 'due_date', 'amount'],
          },
        },
      },
    });

    const rows = JSON.parse(response.text || '[]');
    return NextResponse.json({ rows });
  } catch (err: any) {
    console.error('PDF parse error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to parse PDF ledger' },
      { status: 500 }
    );
  }
}