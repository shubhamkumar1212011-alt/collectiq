import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function POST(req: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    }

    const body = await req.json();
    const targetBusinessId = String(body.businessId || user.id).trim();
    const rawBizName = String(body.businessName ?? body.firmName ?? '').trim();
    const businessName = rawBizName || 'My Business';
    const ownerName = String(body.ownerName ?? '').trim();
    const phone = String(body.phone ?? '').trim();
    const upiId = String(body.upiId ?? '').trim();

    // Try updating the active workspace first (works even when businessId != user.id)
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

    // Also keep owner's staff_name synced in business_members
    if (ownerName) {
      await supabase
        .from('business_members')
        .update({ staff_name: ownerName })
        .eq('business_id', targetBusinessId)
        .eq('user_id', user.id);
    }

    return NextResponse.json({
      ok: true,
      profile: {
        businessId: targetBusinessId,
        businessName,
        ownerName,
        phone,
        upiId,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to save firm details.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
