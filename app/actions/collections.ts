'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';

export async function saveBusinessUpi(upiId: string, businessName: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Unauthorized');

  const { error } = await supabase
    .from('businesses')
    .update({
      upi_id: upiId.trim(),
      business_name: businessName.trim(),
    })
    .eq('id', user.id);

  if (error) throw new Error(error.message);
  revalidatePath('/protected');
}

export async function recordFieldCollection(params: {
  invoiceId: string;
  paymentMode: 'UPI' | 'CASH' | 'CHEQUE' | 'NEFT';
  utrNumber?: string;
  collectedBy?: string;
  gpsCoords?: string;
}) {
  const supabase = await createClient();
  const { error } = await supabase
    .from('invoices')
    .update({
      status: 'paid',
      payment_mode: params.paymentMode,
      utr_number: params.utrNumber?.trim() || null,
      collected_by: params.collectedBy?.trim() || null,
      gps_coords: params.gpsCoords || null,
    })
    .eq('id', params.invoiceId);

  if (error) throw new Error(error.message);
  revalidatePath('/protected');
}

export async function checkPartyReliability(phone: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_party_reliability', {
    target_phone: phone,
  });
  if (error) return { status: 'UNKNOWN', label: 'Unavailable' };
  return data;
}
