'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Check, Copy, ExternalLink, QrCode, ShieldCheck } from 'lucide-react';

function PayContent() {
  const params = useSearchParams();
  const pa = (params.get('pa') || '').trim();
  const pn = (params.get('pn') || 'Merchant').trim();
  const am = (params.get('am') || '').trim();
  const tn = (params.get('tn') || 'Invoice Payment').trim();

  const [copiedUpi, setCopiedUpi] = useState(false);
  const [copiedAmt, setCopiedAmt] = useState(false);

  if (!pa) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl bg-white border border-slate-200 p-6 text-center shadow-sm">
          <p className="text-base font-semibold text-slate-900">Invalid Payment Link</p>
          <p className="text-sm text-slate-500 mt-1">UPI ID is missing from this payment link.</p>
        </div>
      </div>
    );
  }

  const curParam = ((typeof window !== 'undefined' ? (new URLSearchParams(window.location.search).get('cur') || new URLSearchParams(window.location.search).get('cu')) : 'INR') || 'INR').toUpperCase();
  const isUpi = curParam === 'INR' && pa.includes('@');
  const displayAmt = am
    ? curParam === 'ZMW'
      ? `ZK ${Number(am).toLocaleString('en-US')}`
      : curParam === 'USD'
      ? `$${Number(am).toLocaleString('en-US')}`
      : `₹${Number(am).toLocaleString('en-IN')}`
    : '';

  const upiUri = `upi://pay?pa=${encodeURIComponent(pa)}&pn=${encodeURIComponent(pn)}${
    am && Number(am) > 0 ? `&am=${encodeURIComponent(am)}` : ''
  }&cu=INR&tn=${encodeURIComponent(tn)}`;

  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=260x260&margin=12&data=${encodeURIComponent(
    upiUri
  )}`;

  const copyText = async (val: string, kind: 'upi' | 'amt') => {
    try {
      await navigator.clipboard.writeText(val);
      if (kind === 'upi') {
        setCopiedUpi(true);
        setTimeout(() => setCopiedUpi(false), 2000);
      } else {
        setCopiedAmt(true);
        setTimeout(() => setCopiedAmt(false), 2000);
      }
    } catch {}
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-900 via-slate-900 to-slate-800 flex items-center justify-center p-4">
      <div className="max-w-md w-full rounded-3xl bg-white shadow-2xl overflow-hidden border border-slate-200">
        <div className="bg-emerald-600 px-6 py-5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider bg-white/15 px-2.5 py-1 rounded-full">
              Verified UPI Payment
            </span>
            <ShieldCheck className="h-5 w-5 text-emerald-100" />
          </div>
          <h1 className="text-xl font-bold mt-3 truncate">{pn}</h1>
          <p className="text-xs text-emerald-100 mt-0.5 truncate">Ref: {tn}</p>
        </div>

        <div className="p-6 space-y-5">
          {am && Number(am) > 0 && (
            <div className="rounded-2xl bg-slate-50 border border-slate-200 px-4 py-3 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500">Amount Payable</p>
                <p className="text-2xl font-extrabold text-slate-900">
                  {displayAmt}
                </p>
              </div>
              <button
                type="button"
                onClick={() => copyText(am, 'amt')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                {copiedAmt ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedAmt ? 'Copied' : 'Copy Amt'}
              </button>
            </div>
          )}

          <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-200 bg-white p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 mb-2">
              <QrCode className="h-4 w-4 text-emerald-600" />
              Scan QR with GPay, PhonePe, Paytm or BHIM
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={qrUrl}
              alt="UPI Payment QR Code"
              width={220}
              height={220}
              className="rounded-xl border border-slate-100"
            />
            <p className="text-[11px] text-slate-500 mt-2 text-center">
              Screenshot &amp; upload in any UPI app if paying on the same phone
            </p>
          </div>

          <div className="rounded-2xl bg-slate-50 border border-slate-200 px-4 py-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-slate-500">{isUpi ? 'UPI ID (Tap to Copy & Pay)' : 'Payment Handle / Account (Tap to Copy)'}</p>
              <p className="text-sm font-bold text-slate-900 truncate">{pa}</p>
            </div>
            <button
              type="button"
              onClick={() => copyText(pa, 'upi')}
              className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              {copiedUpi ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedUpi ? 'Copied!' : isUpi ? 'Copy UPI ID' : 'Copy Payment ID'}
            </button>
          </div>

          <a
            href={upiUri}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50"
          >
            <ExternalLink className="h-4 w-4" />
            Try Direct UPI App Open
          </a>
        </div>
      </div>
    </div>
  );
}

export default function PayPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-900 flex items-center justify-center text-white text-sm">Loading payment details...</div>}>
      <PayContent />
    </Suspense>
  );
}
