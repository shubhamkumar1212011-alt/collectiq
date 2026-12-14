import Link from 'next/link';

export default function Home() {
  return (
    <div className="min-h-screen bg-[#060A13] text-slate-100 flex flex-col selection:bg-emerald-500 selection:text-slate-950">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'SoftwareApplication',
            name: 'CollectIQ',
            applicationCategory: 'BusinessApplication',
            operatingSystem: 'Web, Android',
            dateCreated: '2026-12-01',
            datePublished: '2026-12-14',
            copyrightYear: 2026,
            author: {
              '@type': 'Person',
              name: 'Shubham Tailor',
              email: 'shubhamkumar1212011@gmail.com',
              url: 'https://shubhamtailor.netlify.app',
              sameAs: ['https://www.linkedin.com/in/shubham-tailor-898695375/'],
            },
          }),
        }}
      />

      {/* Top Official Header */}
      <header className="border-b border-white/10 bg-[#060A13]/85 backdrop-blur-xl sticky top-0 z-30">
        <div className="mx-auto max-w-6xl px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-emerald-400 via-teal-400 to-sky-500 flex items-center justify-center font-black text-slate-950 text-base shadow-lg shadow-emerald-500/20">
              CQ
            </div>
            <div>
              <span className="font-extrabold text-white tracking-tight text-lg">
                Collect<span className="text-emerald-400">IQ</span>
              </span>
              <span className="ml-2.5 hidden sm:inline-block rounded-full bg-emerald-500/10 border border-emerald-400/25 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                B2B Ledger &amp; Stock OS
              </span>
            </div>
          </div>

          <nav className="flex items-center gap-4 text-xs sm:text-sm font-medium text-slate-300">
            <a href="#about" className="hover:text-emerald-300 transition">About</a>
            <a href="#contact" className="hover:text-emerald-300 transition">Contact</a>
            <Link href="/privacy" className="hover:text-emerald-300 transition">Privacy</Link>
            <Link href="/terms" className="hover:text-emerald-300 transition">Terms</Link>
            <Link
              href="/protected"
              className="rounded-xl bg-gradient-to-r from-emerald-400 to-teal-400 px-4 py-2 font-bold text-slate-950 shadow-md shadow-emerald-500/20 hover:brightness-110 transition"
            >
              Open App
            </Link>
          </nav>
        </div>
      </header>

      {/* Hero Section with Fintech Glow */}
      <main className="flex-1 relative overflow-hidden">
        <div className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 h-[380px] w-[760px] rounded-full bg-emerald-500/10 blur-[120px]" />

        <section className="relative mx-auto max-w-5xl px-6 pt-16 pb-12 text-center space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full bg-amber-400/10 border border-amber-400/25 px-4 py-1.5 text-xs font-semibold text-amber-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
            Built for Importers, Wholesalers &amp; Multi-Branch Distributors
          </div>

          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.15]">
            Receivables Recovery, Multi-Currency Stock &amp;{' '}
            <span className="bg-gradient-to-r from-emerald-300 via-teal-300 to-sky-300 bg-clip-text text-transparent">
              FIFO Valuation Engine
            </span>
          </h1>

          <p className="mx-auto max-w-2xl text-base sm:text-lg text-slate-300 leading-relaxed">
            CollectIQ gives wholesale business owners real-time command over overdue credit collections, multi-lot import landed costs across INR, ZMW, USD &amp; AED, POS/ZRA sales syncing, and role-based counter security.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-4 pt-2">
            <Link
              href="/protected"
              className="rounded-xl bg-gradient-to-r from-emerald-400 to-teal-400 px-7 py-3.5 text-sm font-extrabold text-slate-950 shadow-xl shadow-emerald-500/20 hover:brightness-110 transition"
            >
              Launch Workspace Dashboard
            </Link>
            <Link
              href="/auth/login"
              className="rounded-xl border border-white/15 bg-white/5 px-7 py-3.5 text-sm font-semibold text-white hover:bg-white/10 transition"
            >
              Owner / Staff Sign In
            </Link>
          </div>

          {/* Live Enterprise UI Preview Strip */}
          <div className="pt-8">
            <div className="rounded-3xl border border-white/10 bg-[#0B1120]/90 p-5 sm:p-6 shadow-2xl text-left">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-white/10">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" />
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
                  <span className="ml-2 text-xs font-semibold text-slate-400">
                    CollectIQ Live Command Center • Owner View
                  </span>
                </div>
                <span className="rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
                  RLS Encrypted • Offline Sync Ready
                </span>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5 pt-4">
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Overdue Receivables
                  </div>
                  <div className="mt-1 text-xl font-extrabold text-rose-400">₹14,82,500</div>
                  <div className="mt-1 text-[11px] text-slate-400">1-Tap WhatsApp + UPI Recovery</div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    FIFO Stock Value
                  </div>
                  <div className="mt-1 text-xl font-extrabold text-emerald-400">K 1,94,300</div>
                  <div className="mt-1 text-[11px] text-slate-400">Landed Cost + FX Split</div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Low-Stock Reorder
                  </div>
                  <div className="mt-1 text-xl font-extrabold text-amber-300">12 SKUs</div>
                  <div className="mt-1 text-[11px] text-slate-400">1-Click Supplier PO Export</div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Staff Margin Shield
                  </div>
                  <div className="mt-1 text-xl font-extrabold text-sky-300">Active</div>
                  <div className="mt-1 text-[11px] text-slate-400">Cost Masked on Counter Login</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Core Platform Capabilities */}
        <section id="about" className="mx-auto max-w-6xl px-6 py-12 border-t border-white/10">
          <div className="max-w-2xl mb-8">
            <h2 className="text-2xl font-bold text-white">About CollectIQ</h2>
            <p className="mt-2 text-sm text-slate-400 leading-relaxed">
              CollectIQ is an enterprise-grade operational and financial control platform engineered for wholesale traders, spare-parts importers, and multi-godown distributors across India, Zambia, and international trade corridors.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="rounded-2xl border border-white/10 bg-[#0B1120] p-6 space-y-2 hover:border-emerald-400/30 transition">
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                01 • Receivables &amp; Recovery
              </div>
              <h3 className="text-lg font-bold text-white">AI Bill Audit &amp; WhatsApp Recovery</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Import customer ledgers, detect duplicate or overdue invoices automatically, and send instant payment reminders with verified UPI/bank settlement links.
              </p>
            </div>

            <div className="rounded-2xl border border-white/10 bg-[#0B1120] p-6 space-y-2 hover:border-sky-400/30 transition">
              <div className="text-xs font-bold uppercase tracking-wider text-sky-400">
                02 • FIFO Stock &amp; Valuation Engine
              </div>
              <h3 className="text-lg font-bold text-white">Multi-Currency Landed Cost &amp; Lots</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Track every import shipment with FX conversion and freight/duty splits, maintain exact FIFO batch history, scan barcodes, and sync daily ZRA Smart Invoice or Tally sales sheets.
              </p>
            </div>

            <div className="rounded-2xl border border-white/10 bg-[#0B1120] p-6 space-y-2 hover:border-amber-400/30 transition">
              <div className="text-xs font-bold uppercase tracking-wider text-amber-300">
                03 • Enterprise Governance
              </div>
              <h3 className="text-lg font-bold text-white">Tamper-Proof Audit &amp; Staff Masking</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Database-enforced Row-Level Security keeps purchase costs and profit margins hidden from counter staff while recording an immutable audit trail of every stock movement.
              </p>
            </div>
          </div>
        </section>

        {/* Official Contact & Support Section */}
        <section id="contact" className="mx-auto max-w-6xl px-6 py-12 border-t border-white/10">
          <div className="rounded-3xl border border-white/10 bg-gradient-to-br from-[#0B1120] to-[#0D192B] p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-xl">
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                Official Support &amp; Enterprise Onboarding
              </div>
              <h2 className="text-2xl font-bold text-white">Contact CollectIQ</h2>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                Need custom ERP/POS Excel integration, multi-branch onboarding, or data privacy assistance? Reach our founder and engineering support team directly.
              </p>
              <div className="pt-2 space-y-1 text-xs sm:text-sm text-slate-200">
                <div><strong>Founder &amp; Product Lead:</strong> Shubham Tailor</div>
                <div>
                  <strong>Official Email:</strong>{' '}
                  <a href="mailto:shubhamkumar1212011@gmail.com" className="text-emerald-400 hover:underline">
                    shubhamkumar1212011@gmail.com
                  </a>
                </div>
                <div><strong>Operations &amp; Engineering Base:</strong> Bengaluru, Karnataka &amp; Jaipur, Rajasthan, India</div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row md:flex-col gap-3 shrink-0 w-full md:w-auto">
              <a
                href="mailto:shubhamkumar1212011@gmail.com?subject=CollectIQ%20Enterprise%20Inquiry"
                className="rounded-xl bg-gradient-to-r from-emerald-400 to-teal-400 px-5 py-3 text-center text-xs font-extrabold text-slate-950 hover:brightness-110 transition"
              >
                Email Support Team
              </a>
              <Link
                href="/privacy"
                className="rounded-xl border border-white/15 bg-white/5 px-5 py-3 text-center text-xs font-semibold text-slate-200 hover:bg-white/10 transition"
              >
                Privacy &amp; DPDP Policy
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* Official Footer */}
      <footer className="border-t border-white/10 bg-[#050810] py-6 px-6 text-xs text-slate-400">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-4">
          <div>
            © {new Date().getFullYear()} CollectIQ • Engineered by Shubham Tailor. All rights reserved.
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <Link href="/privacy" className="hover:text-white">Privacy Policy</Link>
            <Link href="/terms" className="hover:text-white">Terms of Service</Link>
            <a href="/humans.txt" className="hover:text-white">humans.txt</a>
            <a href="mailto:shubhamkumar1212011@gmail.com" className="hover:text-white">
              shubhamkumar1212011@gmail.com
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
