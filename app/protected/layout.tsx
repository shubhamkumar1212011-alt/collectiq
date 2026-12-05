import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { getWorkspaceContext } from '@/lib/workspace';
import { InstantAppShell } from '@/components/instant-app-shell';

export default async function ProtectedLayout() {
  const ctx = await getWorkspaceContext();
  const supabase = await createClient();

  const [custRes, invRes, promRes, fuRes, membersRes] = await Promise.all([
    supabase.from('customers').select('*').eq('business_id', ctx.businessId).order('created_at', { ascending: false }),
    supabase.from('invoices').select('*').eq('business_id', ctx.businessId).order('due_date', { ascending: true }),
    supabase.from('payment_promises').select('*').eq('business_id', ctx.businessId).order('promised_date', { ascending: false }),
    supabase.from('follow_ups').select('*').eq('business_id', ctx.businessId).order('sent_at', { ascending: false }),
    supabase.from('business_members').select('*').eq('business_id', ctx.businessId).order('created_at', { ascending: true }),
  ]);

  async function inviteStaffAction(formData: FormData) {
    'use server';
    const current = await getWorkspaceContext();
    if (current.role !== 'owner') return;
    const invitedEmail = String(formData.get('email') || '').trim().toLowerCase();
    const staffName = String(formData.get('staffName') || '').trim();
    const role = String(formData.get('role') || 'accountant');
    if (!invitedEmail || !['accountant', 'collector'].includes(role)) return;

    const sb = await createClient();
    await sb.from('business_members').upsert(
      {
        business_id: current.businessId,
        invited_email: invitedEmail,
        staff_name: staffName || invitedEmail.split('@')[0],
        role,
        status: 'invited',
      },
      { onConflict: 'business_id,invited_email' }
    );
    revalidatePath('/protected');
  }

  async function revokeStaffAction(formData: FormData) {
    'use server';
    const current = await getWorkspaceContext();
    if (current.role !== 'owner') return;
    const memberId = String(formData.get('memberId') || '');
    if (!memberId) return;

    const sb = await createClient();
    await sb
      .from('business_members')
      .update({ status: 'revoked' })
      .eq('id', memberId)
      .eq('business_id', current.businessId)
      .neq('role', 'owner');
    revalidatePath('/protected');
  }

  async function saveProfileAction(formData: FormData) {
    'use server';
    const current = await getWorkspaceContext();
    if (current.role !== 'owner') return;
    const businessName = String(formData.get('businessName') || '').trim();
    const ownerName = String(formData.get('ownerName') || '').trim();
    const phone = String(formData.get('phone') || '').trim();
    const upiId = String(formData.get('upiId') || '').trim();

    const sb = await createClient();
    await sb
      .from('businesses')
      .update({
        business_name: businessName || current.businessName,
        owner_name: ownerName,
        phone,
        upi_id: upiId,
      })
      .eq('id', current.businessId);
    revalidatePath('/protected');
  }

  return (
    <InstantAppShell
      ctx={ctx}
      initialCustomers={custRes.data || []}
      initialInvoices={invRes.data || []}
      initialPromises={promRes.data || []}
      initialFollowUps={fuRes.data || []}
      initialMembers={membersRes.data || []}
      inviteStaffAction={inviteStaffAction}
      revokeStaffAction={revokeStaffAction}
      saveProfileAction={saveProfileAction}
    />
  );
}
