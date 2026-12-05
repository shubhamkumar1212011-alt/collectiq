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
    const businessName = String(body.businessName || '').trim() || 'My Business';
    const ownerName = String(body.ownerName || '').trim();
    const phone = String(body.phone || '').trim();
    const upiId = String(body.upiId || '').trim();

    const { error } = await supabase.from('businesses').upsert(
      {
        id: user.id,
        business_name: businessName,
        owner_name: ownerName,
        phone,
        upi_id: upiId,
      },
      { onConflict: 'id' }
    );

    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to save firm details.' },
      { status: 500 }
    );
  }
}
