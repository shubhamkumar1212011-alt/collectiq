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
    const invitedEmail = String(body.email || '').trim().toLowerCase();
    const staffName = String(body.staffName || '').trim() || invitedEmail.split('@')[0];
    const role = String(body.role || 'accountant');

    if (!invitedEmail || !invitedEmail.includes('@')) {
      return NextResponse.json({ error: 'Please enter a valid staff email address.' }, { status: 400 });
    }
    if (!['accountant', 'collector'].includes(role)) {
      return NextResponse.json({ error: 'Role must be Accountant or Field Collector.' }, { status: 400 });
    }
    if (invitedEmail === (user.email || '').toLowerCase()) {
      return NextResponse.json({ error: 'You are already the Owner of this workspace.' }, { status: 400 });
    }

    // Ensure Owner's business row exists
    const defaultBiz = (user.email || 'My Business').split('@')[0];
    await supabase
      .from('businesses')
      .upsert({ id: targetBusinessId, business_name: defaultBiz }, { onConflict: 'id', ignoreDuplicates: true });

    // Ensure Owner is in business_members
    await supabase.from('business_members').upsert(
      {
        business_id: targetBusinessId,
        user_id: user.id,
        invited_email: (user.email || '').toLowerCase(),
        staff_name: 'Owner',
        role: 'owner',
        status: 'active',
      },
      { onConflict: 'business_id,invited_email' }
    );

    const { data: existing } = await supabase
      .from('business_members')
      .select('id')
      .eq('business_id', targetBusinessId)
      .eq('invited_email', invitedEmail)
      .maybeSingle();

    let savedMember;
    if (existing?.id) {
      const { data, error } = await supabase
        .from('business_members')
        .update({ staff_name: staffName, role, status: 'invited' })
        .eq('id', existing.id)
        .eq('business_id', targetBusinessId)
        .select()
        .single();
      if (error) throw error;
      savedMember = data;
    } else {
      const { data, error } = await supabase
        .from('business_members')
        .insert({
          business_id: targetBusinessId,
          invited_email: invitedEmail,
          staff_name: staffName,
          role,
          status: 'invited',
        })
        .select()
        .single();
      if (error) throw error;
      savedMember = data;
    }

    return NextResponse.json({ ok: true, member: savedMember });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Database error while adding staff member.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    }

    const { memberId, businessId } = await req.json();
    if (!memberId) {
      return NextResponse.json({ error: 'Missing member ID' }, { status: 400 });
    }

    const targetBusinessId = String(businessId || user.id).trim();
    const { error } = await supabase
      .from('business_members')
      .update({ status: 'revoked' })
      .eq('id', memberId)
      .eq('business_id', targetBusinessId)
      .neq('role', 'owner');

    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Could not revoke staff member.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
