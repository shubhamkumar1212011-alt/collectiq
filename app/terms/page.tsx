import Link from 'next/link';

export const metadata = {
  title: 'Terms of Service — CollectIQ',
  description: 'Terms of Service for CollectIQ B2B Payment Collection & Ledger Software.',
};

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-slate-50 py-10 px-4 text-slate-800">
      <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-10 shadow-sm space-y-6">
        <div className="border-b border-slate-100 pb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">CollectIQ Terms of Service</h1>
            <p className="text-xs text-slate-500 mt-1">Effective Date: December 2026</p>
          </div>
          <Link href="/" className="text-xs font-semibold text-indigo-600 hover:underline">
            ← Back to App
          </Link>
        </div>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-slate-900">1. Service Scope</h2>
          <p className="text-sm leading-relaxed">
            CollectIQ provides B2B accounts receivable tracking, invoice digitization, payment link generation, and WhatsApp reminder workflows for merchants and businesses. CollectIQ is a software workflow tool and does not act as a bank, payment aggregator, or debt collection agency; all funds settle directly into your designated UPI ID, Mobile Money wallet, or bank account.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-slate-900">2. Merchant Responsibilities</h2>
          <ul className="list-disc pl-5 text-sm space-y-1">
            <li>You confirm that you have legitimate business relationships with the customers whose contact details and invoices you upload.</li>
            <li>You agree to review AI-extracted entries from uploaded photos/PDFs before relying on them for accounting or statutory notices.</li>
            <li>You agree not to send unlawful, abusive, or deceptive communications through reminder templates.</li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-slate-900">3. Founding Member Free Access &amp; Subscription Plans</h2>
          <p className="text-sm leading-relaxed">
            Early users receive 90 days of Founding Member free access to all Pro features. Following the 90-day promotional period, continued Pro access is billed at standard regional rates (₹119/month in India or ZK 99/month in Zambia), with core ledger export remaining accessible at all times.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-slate-900">4. Privacy &amp; Contact</h2>
          <p className="text-sm leading-relaxed">
            Your use of CollectIQ is governed by our{' '}
            <Link href="/privacy" className="font-semibold text-indigo-600 underline">
              Privacy Policy
            </Link>. Questions may be directed to{' '}
            <a href="mailto:support@collectiq.app" className="font-semibold text-indigo-600 underline">
              support@collectiq.app
            </a>.
          </p>
        </section>
      </div>
    </main>
  );
}
