import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import CollectIQClient from './collectiq-client';

export const dynamic = 'force-dynamic';

export default async function ProtectedPage() {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect('/auth/login');
  }

  let businessName = user.email?.split('@')[0] || 'My Distribution Business';
  let customers: any[] = [];
  let invoices: any[] = [];
  let promises: any[] = [];
  let followUps: any[] = [];

  try {
    await supabase
      .from('businesses')
      .upsert(
        { id: user.id, business_name: businessName },
        { onConflict: 'id', ignoreDuplicates: true }
      );

    const [bizRes, custRes, invRes, promRes, fuRes] = await Promise.all([
      supabase.from('businesses').select('*').eq('id', user.id).maybeSingle(),
      supabase.from('customers').select('*').order('created_at', { ascending: false }),
      supabase.from('invoices').select('*').order('due_date', { ascending: true }),
      supabase.from('payment_promises').select('*').order('promised_date', { ascending: false }),
      supabase.from('follow_ups').select('*').order('sent_at', { ascending: false }),
    ]);

    if (bizRes.data?.business_name) businessName = bizRes.data.business_name;
    if (custRes.data) customers = custRes.data;
    if (invRes.data) invoices = invRes.data;
    if (promRes.data) promises = promRes.data;
    if (fuRes.data) followUps = fuRes.data;
  } catch (err) {
    console.error('Error loading CollectIQ dashboard data:', err);
  }

  return (
    <CollectIQClient
      userId={user.id}
      businessName={businessName}
      initialCustomers={customers}
      initialInvoices={invoices}
      initialPromises={promises}
      initialFollowUps={followUps}
    />
  );
}
