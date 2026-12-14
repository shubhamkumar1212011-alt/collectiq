import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { cleanText, enforceRateLimit, NO_STORE_HEADERS, verifySameOrigin } from '@/lib/api-guard';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  try {
    if (!verifySameOrigin(req)) {
      return NextResponse.json({ error: 'Invalid request origin' }, { status: 403, headers: NO_STORE_HEADERS });
    }
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    }

    if (!enforceRateLimit(`profile:${user.id}`, 15, 60_000)) {
      return NextResponse.json({ error: 'Too many profile updates. Try again in a minute.' }, { status: 429 });
    }

    const body = await req.json();
    const requestedBizId = cleanText(body.businessId, 64);
    const targetBusinessId = requestedBizId && UUID_RE.test(requestedBizId) ? requestedBizId : user.id;

    // Explicit authorization check: caller must own targetBusinessId
    if (targetBusinessId !== user.id) {
      const { data: membership } = await supabase
        .from('business_members')
        .select('role, status')
        .eq('business_id', targetBusinessId)
        .eq('user_id', user.id)
        .maybeSingle();

      if (!membership || membership.role !== 'owner' || membership.status !== 'active') {
        return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE_HEADERS });
      }
    }

    const businessName = cleanText(body.businessName ?? body.firmName, 120) || 'My Business';
    const ownerName = cleanText(body.ownerName, 100);
    const phone = cleanText(body.phone, 25);
    const upiId = cleanText(body.upiId, 80);

    const { data: updatedRows, error: updateErr } = await supabase
      .from('businesses')
      .update({
        business_name: businessName,
        owner_name: ownerName,
        phone,
        upi_id: upiId,
      })
      .eq('id', targetBusinessId)
      .select('id, business_name, owner_name, phone, upi_id');

    if (updateErr) throw updateErr;

    if (!updatedRows || updatedRows.length === 0) {
      const { error: insertErr } = await supabase.from('businesses').upsert(
        {
          id: targetBusinessId,
          business_name: businessName,
          owner_name: ownerName,
          phone,
          upi_id: upiId,
        },
        { onConflict: 'id' }
      );
      if (insertErr) throw insertErr;
    }

    if (ownerName) {
      await supabase
        .from('business_members')
        .update({ staff_name: ownerName })
        .eq('business_id', targetBusinessId)
        .eq('user_id', user.id);
    }

    return NextResponse.json({
      ok: true,
      profile: { businessId: targetBusinessId, businessName, ownerName, phone, upiId },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to save firm details.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
