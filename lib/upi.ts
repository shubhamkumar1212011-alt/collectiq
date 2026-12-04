// lib/upi.ts
export function generateUpiLink(params: {
  upiId: string;
  payeeName: string;
  amount: number;
  invoiceNo: string;
}) {
  const url = new URL('upi://pay');
  url.searchParams.set('pa', params.upiId.trim());
  url.searchParams.set('pn', params.payeeName.trim() || 'CollectIQ');
  url.searchParams.set('am', params.amount.toFixed(2));
  url.searchParams.set('cu', 'INR');
  url.searchParams.set('tn', `Inv ${params.invoiceNo}`);
  return url.toString();
}

export function buildWhatsAppReminderUrl(params: {
  phone: string;
  partyName: string;
  invoiceNo: string;
  amount: number;
  dueDate: string;
  upiId?: string | null;
  businessName?: string | null;
}) {
  const cleanPhone = params.phone.replace(/\D/g, '');
  const formattedPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;

  const payLine = params.upiId
    ? `\n\nPay directly via UPI (₹${params.amount.toLocaleString('en-IN')}):\n${generateUpiLink({
        upiId: params.upiId,
        payeeName: params.businessName || 'CollectIQ',
        amount: params.amount,
        invoiceNo: params.invoiceNo,
      })}`
    : '';

  const message =
    `Hi ${params.partyName},\n` +
    `Gentle reminder from *${params.businessName || 'our team'}*: Invoice *#${params.invoiceNo}* for *₹${params.amount.toLocaleString('en-IN')}* was due on *${params.dueDate}*.` +
    payLine +
    `\n\nPlease share the UTR/screenshot once paid, or reply with a confirmed payment date.`;

  return `https://wa.me/${formattedPhone}?text=${encodeURIComponent(message)}`;
}
