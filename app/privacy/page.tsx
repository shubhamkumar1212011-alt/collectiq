import Link from 'next/link';

export const metadata = {
  title: 'Privacy Policy & Data Protection | CollectIQ',
  description: 'Official Privacy Policy, DPDP Act 2023 compliance, and Google Play Data Safety disclosure for CollectIQ.',
};

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-200 py-10 px-5">
      <div className="mx-auto max-w-3xl space-y-8">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-6">
          <div className="space-y-2">
            <span className="inline-block rounded-full bg-sky-500/10 border border-sky-500/30 px-3 py-1 text-xs font-semibold text-sky-400">
              CollectIQ Legal &amp; DPDP Compliance
            </span>
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
              Privacy Policy &amp; Data Protection Notice
            </h1>
            <p className="text-xs text-slate-400">
              Effective Date: December 2026 • Compliant with India Digital Personal Data Protection (DPDP) Act, 2023 &amp; Google Play Data Safety Standards
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 hover:bg-slate-700 px-3.5 py-2 text-xs font-semibold text-white transition"
          >
            &larr; Back to Home
          </Link>
        </div>

        {/* Intro */}
        <p className="text-sm text-slate-300 leading-relaxed">
          CollectIQ (&ldquo;we&rdquo;, &ldquo;our&rdquo;, or &ldquo;us&rdquo;), operated by Shubham Tailor, provides the CollectIQ web and mobile B2B receivables ledger, invoice auditing, and stock valuation platform. This Privacy Policy explains what information we collect, why we collect it, how we isolate and protect your commercial records, and your rights as a Data Principal.
        </p>

        {/* Sections */}
        <div className="space-y-6 text-sm text-slate-300 leading-relaxed">
          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">1. Information We Collect</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Account &amp; Business Profile Data:</strong> Owner name, business/firm name, email address, phone number, and optional settlement identifiers (such as UPI ID) configured in your workspace profile.
              </li>
              <li>
                <strong>Ledger, Invoice &amp; Inventory Records:</strong> Customer/supplier names, invoice amounts, due dates, payment promises, SKU catalogs, FIFO purchase lots, and stock movement audit logs uploaded or entered by authorized workspace members.
              </li>
              <li>
                <strong>Device &amp; Camera Permissions (Optional):</strong> Camera access is used strictly on-device when you explicitly scan paper bills or item barcodes/QR codes. Local browser storage is used solely for offline queue resilience and fast workspace caching.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">2. How We Use &amp; Protect Your Data</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Strict Multi-Tenant Isolation (RLS):</strong> Every business workspace is protected by database-level Row-Level Security (RLS) policies in Supabase so no third party or unauthorized tenant can view your ledgers, supplier costs, or margins.
              </li>
              <li>
                <strong>Role-Based Cost Masking:</strong> Purchase costs and profit margins are restricted to Owner and Accountant roles and hidden from Counter/Field Staff accounts.
              </li>
              <li>
                <strong>Zero Data Resale:</strong> We never sell, rent, or monetize your customer lists, supplier pricing, or financial ledgers to advertisers or data brokers.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">3. Data Retention &amp; Your Rights</h2>
            <p>
              You retain 100% ownership of your business records. You may export your full ledger and stock valuation in Excel/JSON format at any time from your dashboard, or request permanent account and workspace deletion by contacting our Grievance &amp; Data Protection Officer below.
            </p>
          </section>

          <section className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
            <h2 className="text-base font-bold text-white">4. Official Contact &amp; Grievance Officer</h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              For privacy inquiries, data export/deletion requests, or security disclosures under the DPDP Act 2023:
            </p>
            <ul className="text-xs text-slate-200 space-y-1 pt-1">
              <li><strong>Product &amp; Grievance Contact:</strong> Shubham Tailor</li>
              <li>
                <strong>Support Email:</strong>{' '}
                <a href="mailto:shubhamkumar1212011@gmail.com" className="text-sky-400 hover:underline">
                  shubhamkumar1212011@gmail.com
                </a>
              </li>
              <li><strong>Jurisdiction &amp; Operations:</strong> Bengaluru, Karnataka &amp; Jaipur, Rajasthan, India</li>
            </ul>
          </section>
        </div>

        <div className="border-t border-slate-800 pt-5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
          <span>CollectIQ Official Legal Notice</span>
          <div className="flex gap-4">
            <Link href="/terms" className="text-sky-400 hover:underline">Terms of Service</Link>
            <Link href="/" className="text-sky-400 hover:underline">Home</Link>
          </div>
        </div>
      </div>
    </main>
  );
}
