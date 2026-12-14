import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { cleanText, enforceRateLimit, NO_STORE_HEADERS, verifySameOrigin } from '@/lib/api-guard';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function verifyOwner(supabase: Awaited<ReturnType<typeof createClient>>, userId: string, targetBusinessId: string) {
  if (targetBusinessId === userId) return true;
  const { data } = await supabase
    .from('business_members')
    .select('role, status')
    .eq('business_id', targetBusinessId)
    .eq('user_id', userId)
    .maybeSingle();
  return Boolean(data && data.role === 'owner' && data.status === 'active');
}

export async function POST(req: Request) {
  try {
    if (!verifySameOrigin(req)) {
      return NextResponse.json({ error: 'Invalid request origin' }, { status: 403, headers: NO_STORE_HEADERS });
    }
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    if (!enforceRateLimit(`team:${user.id}`, 15, 60_000)) {
      return NextResponse.json({ error: 'Too many team requests. Please wait a minute.' }, { status: 429 });
    }

    const body = await req.json();
    const requestedBizId = cleanText(body.businessId, 64);
    const targetBusinessId = requestedBizId && UUID_RE.test(requestedBizId) ? requestedBizId : user.id;

    if (!(await verifyOwner(supabase, user.id, targetBusinessId))) {
      return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE_HEADERS });
    }

    const invitedEmail = cleanText(body.email, 160).toLowerCase();
    const staffName = cleanText(body.staffName, 80) || invitedEmail.split('@')[0];
    const role = cleanText(body.role, 32) || 'accountant';

    if (!EMAIL_RE.test(invitedEmail)) {
      return NextResponse.json({ error: 'Please enter a valid staff email address.' }, { status: 400 });
    }
    if (!['accountant', 'collector'].includes(role)) {
      return NextResponse.json({ error: 'Role must be Accountant or Field Collector.' }, { status: 400 });
    }
    if (invitedEmail === (user.email || '').toLowerCase()) {
      return NextResponse.json({ error: 'You are already the Owner of this workspace.' }, { status: 400 });
    }

    const defaultBiz = cleanText((user.email || 'My Business').split('@')[0], 80);
    await supabase
      .from('businesses')
      .upsert({ id: targetBusinessId, business_name: defaultBiz }, { onConflict: 'id', ignoreDuplicates: true });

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

    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    if (!enforceRateLimit(`team-patch:${user.id}`, 20, 60_000)) {
      return NextResponse.json({ error: 'Too many requests.' }, { status: 429 });
    }

    const body = await req.json();
    const memberId = cleanText(body.memberId, 64);
    if (!UUID_RE.test(memberId)) {
      return NextResponse.json({ error: 'Invalid member ID' }, { status: 400 });
    }

    const requestedBizId = cleanText(body.businessId, 64);
    const targetBusinessId = requestedBizId && UUID_RE.test(requestedBizId) ? requestedBizId : user.id;

    if (!(await verifyOwner(supabase, user.id, targetBusinessId))) {
      return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE_HEADERS });
    }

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
