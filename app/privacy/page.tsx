import Link from 'next/link';

export const metadata = {
  title: 'Privacy Policy — CollectIQ',
  description: 'How CollectIQ protects your business ledger, voice inputs, and payment data.',
};

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-800 bg-slate-900/90 p-6 sm:p-8 shadow-2xl space-y-6">
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-5">
          <div>
            <span className="inline-block rounded-full bg-sky-500/10 border border-sky-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-sky-400">
              CollectIQ Legal &amp; Security
            </span>
            <h1 className="text-2xl font-extrabold text-white mt-2">Privacy Policy</h1>
            <p className="text-xs text-slate-400 mt-1">Effective Date: December 2026</p>
          </div>
          <Link
            href="/protected"
            className="shrink-0 rounded-xl bg-white px-4 py-2 text-xs font-bold text-slate-950 hover:bg-slate-200 transition"
          >
            ← Back to App
          </Link>
        </div>

        <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
          <h2 className="text-base font-bold text-white">1. Data Ownership &amp; Isolation</h2>
          <p>
            Every customer record, invoice, bill photo scan, and personal expense entry you create belongs strictly to your workspace. CollectIQ enforces PostgreSQL Row-Level Security (RLS) so no other merchant or unauthorized user can view or access your records.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
          <h2 className="text-base font-bold text-white">2. Microphone &amp; Voice Typing</h2>
          <p>
            When you tap the microphone icon next to a field, your browser&apos;s native speech engine converts your voice into text directly inside that input box. <strong className="text-white">CollectIQ never records, uploads, or stores raw audio files on any server.</strong>
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
          <h2 className="text-base font-bold text-white">3. Bill &amp; Khata Photo Scanning</h2>
          <p>
            Photos uploaded via Scan Bill Photo are compressed on your device and processed transiently over encrypted TLS 1.3 solely to extract party names, invoice numbers, dates, and amounts. Images are not retained after extraction.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
          <h2 className="text-base font-bold text-white">4. Account Deletion &amp; Data Export</h2>
          <p>
            You can export your complete ledger as CSV or permanently delete your account and all associated data anytime from <strong className="text-white">Settings → Delete Account &amp; Data</strong>.
          </p>
        </section>
      </div>
    </div>
  );
}
