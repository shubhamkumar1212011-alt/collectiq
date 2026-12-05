export default function PrivacyPolicyPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 text-slate-800 space-y-6">
      <h1 className="text-3xl font-bold text-slate-900">CollectIQ Privacy Policy</h1>
      <p className="text-sm text-slate-500">Last updated: December 5, 2026</p>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-slate-900">1. Information We Collect</h2>
        <p>
          CollectIQ collects business account details (email, business name, UPI ID) and accounts
          receivable ledger records (customer names, phone numbers, invoice numbers, due dates,
          and payment statuses) that you upload or enter.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-slate-900">2. How We Use Data</h2>
        <p>
          Data is used solely to display your receivables dashboard, parse uploaded PDF/Excel
          ledgers, generate WhatsApp payment reminders with UPI links, and calculate anonymized
          payment reliability indicators. We never sell your data.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-slate-900">3. Security &amp; Deletion</h2>
        <p>
          All traffic uses HTTPS/TLS and Supabase Row-Level Security (RLS). You may delete your
          account and all ledger records anytime from the dashboard or by contacting
          support@collectiq.in.
        </p>
      </section>
    </main>
  );
}
