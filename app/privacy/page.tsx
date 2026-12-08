import Link from 'next/link';

export const metadata = {
  title: 'Privacy Policy — CollectIQ',
  description: 'How CollectIQ handles your business ledger, camera scans, and voice input.',
};

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-slate-50 py-10 px-4">
      <div className="mx-auto max-w-3xl rounded-3xl border border-slate-200 bg-white p-6 sm:p-10 shadow-sm space-y-6 text-slate-700">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-indigo-600">CollectIQ Legal &amp; Trust</p>
            <h1 className="text-2xl font-extrabold text-slate-900 mt-1">Privacy Policy</h1>
            <p className="text-xs text-slate-500 mt-1">Last updated: December 2026</p>
          </div>
          <Link
            href="/protected"
            className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            ← Back to App
          </Link>
        </div>

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="text-base font-bold text-slate-900">1. Information We Collect</h2>
          <p>
            CollectIQ helps business owners, shopkeepers, and distributors manage invoices, receivables, payables, and
            payment reminders. We store only the business details, customer ledger entries, invoices, and notes that you
            explicitly create or import into your workspace.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="text-base font-bold text-slate-900">2. Microphone &amp; Voice Assistant Permission</h2>
          <p>
            When you tap <strong>Speak Bill</strong> or <strong>Speak Note</strong>, CollectIQ requests microphone
            access solely to convert your spoken words into text fields (such as party name, amount, due date, or
            dealer notes) using your device&apos;s speech recognition engine.{' '}
            <strong>We do not record, store, or transmit raw audio files to our servers.</strong>
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="text-base font-bold text-slate-900">3. Camera &amp; Photo Library Permission</h2>
          <p>
            When you tap <strong>Scan Bill</strong> or upload a profile logo, CollectIQ requests camera or photo
            access only to extract invoice amounts, party names, and dates from the image you select. Images are
            processed strictly to populate your bill entry and are never used for advertising or third-party profiling.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="text-base font-bold text-slate-900">4. Payments, WhatsApp Links &amp; Data Security</h2>
          <p>
            CollectIQ generates payment links and WhatsApp reminder messages on your behalf using the UPI ID, bank
            details, and business name you configure. We never initiate bank transfers automatically without your action,
            and we never sell or rent your business or customer data to third parties.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="text-base font-bold text-slate-900">5. Your Control &amp; Data Deletion</h2>
          <p>
            You can edit or delete any party, invoice, note, or personal bill at any time directly inside the app, and
            you can revoke Camera, Microphone, or Notification permissions anytime from your browser or device settings.
          </p>
        </section>
      </div>
    </main>
  );
}
