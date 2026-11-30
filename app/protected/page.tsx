import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import CollectIQClient from './collectiq-client';

export default async function ProtectedPage() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();

  if (error || !user) {
    redirect('/auth/login');
  }
    await supabase
    .from('businesses')
    .upsert(
      { id: user.id, business_name: user.email?.split('@')[0] || 'Shree Balaji Wholesale Agencies' },
      { onConflict: 'id', ignoreDuplicates: true }
    );


  const [{ data: business }, { data: customers }, { data: invoices }, { data: promises }, { data: followUps }] =
    await Promise.all([
      supabase.from('businesses').select('*').eq('id', user.id).single(),
      supabase.from('customers').select('*').order('created_at', { ascending: false }),
      supabase.from('invoices').select('*').order('due_date', { ascending: true }),
      supabase.from('payment_promises').select('*').order('promised_date', { ascending: true }),
      supabase.from('follow_ups').select('*').order('sent_at', { ascending: false }).limit(20),
    ]);

  return (
    <CollectIQClient
      userId={user.id}
      businessName={business?.business_name || 'Shree Balaji Wholesale Agencies'}
      initialCustomers={customers || []}
      initialInvoices={invoices || []}
      initialPromises={promises || []}
      initialFollowUps={followUps || []}
    />
  );
}
