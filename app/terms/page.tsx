import Link from 'next/link';

export const metadata = {
  title: 'Terms of Service | CollectIQ',
  description: 'Official Terms of Service and Acceptable Use Agreement for CollectIQ.',
};

export default function TermsOfServicePage() {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-200 py-10 px-5">
      <div className="mx-auto max-w-3xl space-y-8">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-6">
          <div className="space-y-2">
            <span className="inline-block rounded-full bg-emerald-500/10 border border-emerald-500/30 px-3 py-1 text-xs font-semibold text-emerald-400">
              CollectIQ Official Agreement
            </span>
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
              Terms of Service
            </h1>
            <p className="text-xs text-slate-400">
              Effective Date: December 2026 • Applicable to Web &amp; Mobile Workspaces
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 hover:bg-slate-700 px-3.5 py-2 text-xs font-semibold text-white transition"
          >
            &larr; Back to Home
          </Link>
        </div>

        <div className="space-y-6 text-sm text-slate-300 leading-relaxed">
          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">1. Acceptance &amp; Scope of Service</h2>
            <p>
              By accessing or using CollectIQ, you agree to these Terms of Service. CollectIQ provides software tools for B2B credit ledger tracking, invoice auditing, payment reminders, and FIFO stock valuation. CollectIQ is an operational management software platform and is not a bank, payment aggregator, or statutory tax-filing portal.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">2. Workspace Administration &amp; Staff Access</h2>
            <p>
              Workspace Owners are responsible for managing team invitations, assigning roles (Owner, Accountant, Collector/Counter Staff), and verifying statutory tax compliance (such as GST in India or ZRA Smart Invoice in Zambia) through their respective official government portals.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">3. Data Ownership &amp; Integrity</h2>
            <p>
              All business ledgers, customer lists, SKU records, and stock logs entered into CollectIQ remain the exclusive property of the respective business owner. To preserve financial audit integrity, stock movement logs are append-only and cannot be retroactively altered.
            </p>
          </section>

          <section className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
            <h2 className="text-base font-bold text-white">4. Official Support &amp; Legal Contact</h2>
            <ul className="text-xs text-slate-200 space-y-1">
              <li><strong>Founder &amp; Operator:</strong> Shubham Tailor</li>
              <li>
                <strong>Official Contact Email:</strong>{' '}
                <a href="mailto:shubhamkumar1212011@gmail.com" className="text-emerald-400 hover:underline">
                  shubhamkumar1212011@gmail.com
                </a>
              </li>
              <li><strong>Location:</strong> Bengaluru, Karnataka &amp; Jaipur, Rajasthan, India</li>
            </ul>
          </section>
        </div>

        <div className="border-t border-slate-800 pt-5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
          <span>© {new Date().getFullYear()} CollectIQ</span>
          <div className="flex gap-4">
            <Link href="/privacy" className="text-emerald-400 hover:underline">Privacy Policy</Link>
            <Link href="/" className="text-emerald-400 hover:underline">Home</Link>
          </div>
        </div>
      </div>
    </main>
  );
}
