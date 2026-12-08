import { NextResponse } from 'next/server';
import { GoogleGenAI, Type } from '@google/genai';
import { createClient } from '@/lib/supabase/server';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  vertexai: false,
});

type CachedReminder = {
  recommendation: string;
  whatsappMessage: string;
  expiresAt: number;
};

const reminderCache = new Map<string, CachedReminder>();
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_CACHE_ENTRIES = 500;

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(ip: string, limit = 30, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(ip);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  return true;
}

export async function POST(req: Request) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (!checkRateLimit(ip, 30, 60_000)) {
    return NextResponse.json(
      { error: 'Too many reminder requests. Please wait a minute and try again.' },
      { status: 429 }
    );
  }
  let body: any = {};
  try {
    // Verify the manager is logged in before calling Gemini
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    body = await req.json();
    const {
      customerName = 'Sir/Madam',
      businessName = 'Valued Partner',
      invoiceNumber = 'Pending Invoice',
      outstanding = 0,
      overdueDays = 0,
      riskReasons = [],
      missedPromises = 0,
    } = body;

    const cacheKey = `${user.id}:${businessName}:${invoiceNumber}:${outstanding}:${overdueDays}:${missedPromises}`;
    const cached = reminderCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return NextResponse.json({
        recommendation: cached.recommendation,
        whatsappMessage: cached.whatsappMessage,
        cached: true,
      });
    }

    const senderBiz = (body.senderBusinessName || body.merchantName || 'our team').trim();
const currencyCode = (body.currency || 'INR').toUpperCase();
const currencySymbol = currencyCode === 'ZMW' ? 'ZK ' : currencyCode === 'USD' ? '$' : '₹';
const isZambia = currencyCode === 'ZMW' || body.region === 'ZM';
const tone = (body.tone || 'polite').toLowerCase();
const langInstruction = tone === 'hinglish'
  ? 'Write the WhatsApp message in natural, respectful Indian Hinglish (e.g., "Namaste Sharma ji, ₹5,000 Inv #01 ka pending hai...").'
  : 'Write the WhatsApp message in polite, clear Indian business English.';

const prompt = `You are a B2B payment collection assistant representing "${senderBiz}".
Never say "from the wholesale team" — always sign off from "${senderBiz}".
Use ONLY the facts provided below. Never invent dates, amounts, or threats.
${langInstruction}

Facts:
- Contact Name: ${customerName}
- Business: ${businessName}
- Invoice Number: ${invoiceNumber}
- Outstanding Amount: ${currencySymbol}${outstanding}
- Overdue Days: ${overdueDays}
- Risk Factors: ${riskReasons.join(', ')}
- Missed Payment Promises: ${missedPromises}`;

    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Gemini timeout')), 6000)
    );

    const response = await Promise.race([
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              recommendation: { type: Type.STRING },
              whatsappMessage: { type: Type.STRING },
            },
            required: ['recommendation', 'whatsappMessage'],
          },
        },
      }),
      timeout,
    ]);

    const raw = (response.text || '').replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(raw);

    if (reminderCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = reminderCache.keys().next().value;
      if (oldestKey) reminderCache.delete(oldestKey);
    }
    reminderCache.set(cacheKey, {
      recommendation: parsed.recommendation,
      whatsappMessage: parsed.whatsappMessage,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });

    
  const upiId = (body.upiId || '').trim();
  const payLink = upiId
    ? `https://collect-i-q.vercel.app/pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(senderBiz)}&am=${encodeURIComponent(String(body.outstanding || ''))}&tn=${encodeURIComponent(String(body.invoiceNumber || 'Invoice'))}&cur=${encodeURIComponent(currencyCode)}`
    : '';
  const appendPayLink = (msg: string) => {
    if (!payLink || msg.includes('/pay?')) return msg;
    return `${msg.trim()}\n\nPay via UPI QR / Copy ID:\n${payLink}`;
  };
  const finalAiMsg = appendPayLink(parsed.whatsappMessage || '');
    return NextResponse.json({
      recommendation: parsed.recommendation,
      whatsappMessage: finalAiMsg,
    });
  } catch (err: any) {
    console.error('Gemini API Fallback:', err?.message);
    const {
      customerName = 'Sir/Madam',
      businessName = 'Valued Partner',
      invoiceNumber = 'Pending Invoice',
      outstanding = 0,
      overdueDays = 0,
      missedPromises = 0,
    } = body;

    const formattedAmt = Number(outstanding).toLocaleString('en-IN');
    const isHighUrgency = missedPromises > 0 || overdueDays >= 15;

    return NextResponse.json({
      recommendation: isHighUrgency
        ? `High-priority follow-up: ${businessName} is overdue by ${overdueDays} days${missedPromises > 0 ? ` with ${missedPromises} missed promise(s)` : ''}. Send a firm WhatsApp reminder and confirm an exact NEFT/UPI date today.`
        : `Standard follow-up: Send a polite WhatsApp reminder to ${businessName} for ₹${formattedAmt} (${overdueDays} days overdue) to lock in a payment commitment.`,
      whatsappMessage: isHighUrgency
        ? `Namaste ${customerName} ji (${businessName}), gentle reminder regarding pending Invoice *${invoiceNumber}* for *₹${formattedAmt}*, which is now *${overdueDays} days overdue*. Kindly confirm by today when we can expect the NEFT/UPI settlement. Thank you.`
        : `Namaste ${customerName} ji (${businessName}), hope business is going well. Sharing a quick reminder for Invoice *${invoiceNumber}* of *₹${formattedAmt}* (overdue by ${overdueDays} days). Please let us know the expected payment date. Thank you.`,
    });
  }
}
