import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';

export type WorkspaceRole = 'owner' | 'accountant' | 'collector';

export interface WorkspaceContext {
  userId: string;
  userEmail: string;
  businessId: string;
  businessName: string;
  ownerName: string;
  phone: string;
  upiId: string;
  role: WorkspaceRole;
}

export const getWorkspaceContext = cache(async (): Promise<WorkspaceContext> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/auth/login');
  }

  const email = (user.email || '').toLowerCase();

  const { data: memberships } = await supabase
    .from('business_members')
    .select('*')
    .or(`user_id.eq.${user.id},invited_email.eq.${email}`)
    .neq('status', 'revoked')
    .order('created_at', { ascending: true });

  let activeMember = memberships?.[0];

  if (activeMember && (!activeMember.user_id || activeMember.status === 'invited')) {
    const { data: activated } = await supabase
      .from('business_members')
      .update({ user_id: user.id, status: 'active' })
      .eq('id', activeMember.id)
      .select()
      .single();
    if (activated) activeMember = activated;
  }

  let businessId = activeMember?.business_id || user.id;
  let role: WorkspaceRole = (activeMember?.role as WorkspaceRole) || 'owner';
  const defaultBizName = email.split('@')[0] || 'My Distribution Business';

  if (!activeMember) {
    await Promise.all([
      supabase
        .from('businesses')
        .upsert({ id: user.id, business_name: defaultBizName }, { onConflict: 'id', ignoreDuplicates: true }),
      supabase.from('business_members').upsert(
        {
          business_id: user.id,
          user_id: user.id,
          invited_email: email,
          staff_name: 'Owner',
          role: 'owner',
          status: 'active',
        },
        { onConflict: 'business_id,invited_email' }
      ),
    ]);
    businessId = user.id;
    role = 'owner';
  }

  const { data: biz } = await supabase
    .from('businesses')
    .select('*')
    .eq('id', businessId)
    .maybeSingle();

  return {
    userId: user.id,
    userEmail: email,
    businessId,
    businessName: biz?.business_name || defaultBizName,
    ownerName: biz?.owner_name || '',
    phone: biz?.phone || '',
    upiId: biz?.upi_id || '',
    role,
  };
});
