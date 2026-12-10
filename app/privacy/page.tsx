import Link from 'next/link';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy — CollectIQ',
  description:
    'Comprehensive Privacy Policy & DPDP Act 2023 Data Protection Notice for CollectIQ Smart Payment Recovery & Ledger.',
};

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-[#070b14] text-slate-200 py-10 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto rounded-2xl border border-slate-800 bg-[#0d1322] p-6 sm:p-10 shadow-2xl space-y-8">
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
              Effective Date: December 2026 &bull; Compliant with India Digital Personal Data Protection (DPDP) Act, 2023 &amp; Google Play Data Safety Standards
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 hover:bg-slate-700 px-3.5 py-2 text-xs font-semibold text-white transition"
          >
            &larr; Back to App
          </Link>
        </div>

        {/* Intro */}
        <p className="text-sm text-slate-300 leading-relaxed">
          CollectIQ (&ldquo;we&rdquo;, &ldquo;our&rdquo;, or &ldquo;us&rdquo;) operates the CollectIQ web and mobile B2B ledger, invoice scanning, and payment recovery platform. This Privacy Policy explains what information we collect, why we collect it, how we protect your business records, and your rights as a Data Principal under applicable Indian and international data protection laws.
        </p>

        {/* Sections */}
        <div className="space-y-6 text-sm text-slate-300 leading-relaxed">
          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">1. Information We Collect</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong className="text-white">Account &amp; Business Profile Data:</strong> Name, email address, phone number, business/firm name, GSTIN (optional), UPI ID (optional), and explicit consent timestamps recorded during account registration.
              </li>
              <li>
                <strong className="text-white">Merchant Ledger &amp; Transaction Records:</strong> Customer/vendor names, phone numbers, invoice numbers, line items, due dates, payment modes, partial/full payment logs, and audit flag notes created or imported by you or your authorized staff.
              </li>
              <li>
                <strong className="text-white">Team &amp; Staff Access Data:</strong> Email addresses and role assignments (Owner, Manager, Staff) for workspace collaborators invited by you.
              </li>
              <li>
                <strong className="text-white">Technical &amp; Offline Sync Data:</strong> Essential authentication session cookies, error diagnostics, and temporary local device cache (for offline bill scanning until internet connectivity resumes).
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">2. How We Use Your Data</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>To maintain your digital khata, receivable/payable balances, and CA/Tally-compatible GST registers.</li>
              <li>To detect invoice arithmetic mismatches, duplicate bill numbers, and sudden supplier unit-price hikes using your own workspace&apos;s historical item price baseline.</li>
              <li>To generate payment reminder drafts (WhatsApp/UPI links) initiated directly by you.</li>
              <li>To authenticate your account, enforce role-based access control, and prevent fraud or unauthorized access.</li>
            </ul>
            <p className="text-xs text-slate-400 pt-1">
              <strong className="text-white">Zero Data Selling:</strong> CollectIQ never sells, rents, or trades your business ledger, customer contact lists, or pricing data to advertisers, lenders, or data brokers.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">3. AI Bill Scanning, Forwarded Bills &amp; Voice Typing</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong className="text-white">Bill &amp; Khata Photo Scanning:</strong> Images/PDFs uploaded via Scan Bill or forwarded via authorized webhook channels are compressed and transmitted over encrypted TLS 1.3 to extract structured invoice fields. Raw bill images are processed transiently and are not stored permanently on our servers after extraction.
              </li>
              <li>
                <strong className="text-white">Microphone &amp; Voice Dictation:</strong> Voice dictation uses your device/browser speech recognition engine to convert speech into text inside form fields. <strong className="text-white">CollectIQ never records, uploads, or stores raw audio files.</strong>
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">4. Device Permissions (Android &amp; Web)</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li><strong className="text-white">Camera / Photos:</strong> Used solely when you tap Scan Bill to capture or select an invoice image.</li>
              <li><strong className="text-white">Microphone:</strong> Used solely when you tap the mic icon for hands-free invoice entry.</li>
              <li><strong className="text-white">Storage / Share Sheet:</strong> Used solely when you export CSV/GST reports or PDF receipts to share with your CA or customers.</li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">5. Trusted Infrastructure &amp; Sub-Processors</h2>
            <p>
              We partner with enterprise-grade infrastructure providers bound by strict data processing agreements:
            </p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li><strong className="text-white">Supabase (PostgreSQL &amp; Auth):</strong> Encrypted database hosting, authentication, and Row-Level Security (RLS) tenant isolation.</li>
              <li><strong className="text-white">Google Gemini API:</strong> Transient OCR and structured extraction of uploaded invoice documents (zero model training on paid API inputs).</li>
              <li><strong className="text-white">Vercel:</strong> Edge application hosting and HTTPS/TLS termination.</li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">6. Data Security &amp; Workspace Isolation</h2>
            <p>
              Every customer record, invoice, price-history benchmark, and audit log belongs strictly to your workspace. CollectIQ enforces PostgreSQL <strong className="text-white">Row-Level Security (RLS)</strong> policies, encrypted connections (HTTPS/TLS), and strict webhook authentication so no other merchant or unauthorized party can access your records.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">7. Data Retention &amp; Account Deletion</h2>
            <p>
              We retain your ledger records only as long as your account remains active so you can access historical party balances and supplier price trends. You may export your complete ledger and CA GST register as CSV at any time, or permanently erase your account and all associated database records immediately from <strong className="text-white">Settings &rarr; Delete Account &amp; Data</strong>.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-white">8. Your Rights Under the DPDP Act, 2023</h2>
            <p>
              As a Data Principal, you have the right to: (a) access and export a summary of all personal and business data held in your workspace; (b) correct or update inaccurate customer, invoice, or profile records; (c) withdraw consent and permanently delete your account; and (d) nominate an individual to exercise your rights in the event of incapacity.
            </p>
          </section>

          <section className="space-y-2 border-t border-slate-800 pt-5">
            <h2 className="text-base font-bold text-white">9. Grievance Officer &amp; Contact</h2>
            <p>
              For privacy inquiries, data access requests, or grievance redressal under the Information Technology Act, 2000 and DPDP Act, 2023, contact our Grievance Officer:
            </p>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-xs text-slate-300 space-y-1">
              <p><strong className="text-white">Grievance Officer:</strong> Shubham Tailor (Founder, CollectIQ)</p>
              <p><strong className="text-white">Location:</strong> Bengaluru, Karnataka, India</p>
              <p><strong className="text-white">Support &amp; Privacy Desk:</strong> Available via in-app Settings &rarr; Privacy &amp; Data Controls (Response time: within 48 hours)</p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
