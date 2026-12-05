import { createClient } from '@/lib/supabase/server';
import { getWorkspaceContext } from '@/lib/workspace';
import CollectIQClient from '../collectiq-client';

export default async function LedgerPage() {
  const ctx = await getWorkspaceContext();
  const supabase = await createClient();

  const [custRes, invRes, promRes, fuRes] = await Promise.all([
    supabase.from('customers').select('*').eq('business_id', ctx.businessId).order('created_at', { ascending: false }),
    supabase.from('invoices').select('*').eq('business_id', ctx.businessId).order('due_date', { ascending: true }),
    supabase.from('payment_promises').select('*').eq('business_id', ctx.businessId).order('promised_date', { ascending: false }),
    supabase.from('follow_ups').select('*').eq('business_id', ctx.businessId).order('sent_at', { ascending: false }),
  ]);

  return (
    <CollectIQClient
      userId={ctx.businessId}
      businessName={ctx.businessName}
      initialUpiId={ctx.upiId}
      initialCustomers={custRes.data || []}
      initialInvoices={invRes.data || []}
      initialPromises={promRes.data || []}
      initialFollowUps={fuRes.data || []}
    />
  );
}
