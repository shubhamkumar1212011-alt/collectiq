import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { createClient } from '@/lib/supabase/server';

const scanRateLimit = new Map<string, number[]>();
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  vertexai: false,
});

export async function POST(req: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    // Rate limit: max 15 photo scans per 10 minutes per user
    const now = Date.now();
    const recent = (scanRateLimit.get(user.id) || []).filter((t) => now - t < 10 * 60 * 1000);
    if (recent.length >= 15) {
      return NextResponse.json({ error: 'Too many photo scans. Please wait a few minutes.' }, { status: 429 });
    }
    recent.push(now);
    scanRateLimit.set(user.id, recent);

    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    if (!file) return NextResponse.json({ error: 'No photo uploaded' }, { status: 400 });
    if (file.type && !ALLOWED_MIMES.has(file.type.toLowerCase())) {
      return NextResponse.json({ error: 'Invalid file format. Please upload a JPG, PNG, or WEBP photo.' }, { status: 400 });
    }
    if (file.size > 6 * 1024 * 1024) {
      return NextResponse.json({ error: 'Photo must be under 6 MB' }, { status: 400 });
    }

    const bytes = await file.arrayBuffer();
    const base64Data = Buffer.from(bytes).toString('base64');
    const mimeType = file.type || 'image/jpeg';

    const prompt = `Extract all customer receivable entries / bills from this photo (handwritten notebook, khata register, or printed invoice).
Return ONLY valid JSON in this exact format:
{
  "entries": [
    {
      "partyName": "Customer or Shop Name",
      "phone": "Phone number if visible or empty string",
      "invoiceNumber": "Bill/Invoice number if visible or BILL-01",
      "amount": 1500,
      "dueDate": "YYYY-MM-DD or today's date if not written"
    }
  ]
}
Rules:
- Extract every visible customer/party row with a positive numeric amount.
- Strip currency symbols (₹, ZK, $, Rs, K) so amount is a clean number.
- If no clear entries exist, return {"entries": []}.`;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            { inlineData: { mimeType, data: base64Data } },
          ],
        },
      ],
      config: { responseMimeType: 'application/json' },
    });

    const rawText = response.text || '{"entries":[]}';
    const parsed = JSON.parse(rawText);
    return NextResponse.json({ entries: Array.isArray(parsed.entries) ? parsed.entries : [] });
  } catch (err: any) {
    console.error('Scan bill error:', err?.message);
    return NextResponse.json({ error: 'Could not read photo clearly. Try a brighter close-up.' }, { status: 500 });
  }
}
