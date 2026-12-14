import Link from 'next/link';

export default function Home() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "SoftwareApplication",
            name: "CollectIQ",
            applicationCategory: "BusinessApplication",
            operatingSystem: "Web, Android",
            dateCreated: "2026-12-01",
            datePublished: "2026-12-14",
            copyrightYear: 2026,
            author: {
              "@type": "Person",
              name: "Shubham Tailor",
              email: "shubhamkumar1212011@gmail.com",
              url: "https://shubhamtailor.netlify.app",
              sameAs: ["https://www.linkedin.com/in/shubham-tailor-898695375/"]
            }
          })
        }}
      />
      {/* Top Official Header */}
      <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur sticky top-0 z-30">
        <div className="mx-auto max-w-6xl px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-emerald-400 to-sky-500 flex items-center justify-center font-black text-slate-950 text-base">
              CQ
            </div>
            <div>
              <span className="font-bold text-white tracking-tight text-lg">CollectIQ</span>
              <span className="ml-2 hidden sm:inline-block rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                Enterprise Ledger &amp; Stock Engine
              </span>
            </div>
          </div>

          <nav className="flex items-center gap-4 text-xs sm:text-sm font-medium text-slate-300">
            <a href="#about" className="hover:text-white transition">About</a>
            <a href="#contact" className="hover:text-white transition">Contact</a>
            <Link href="/privacy" className="hover:text-white transition">Privacy</Link>
            <Link href="/terms" className="hover:text-white transition">Terms</Link>
            <Link
              href="/protected"
              className="rounded-xl bg-emerald-500 px-4 py-2 font-bold text-slate-950 hover:bg-emerald-400 transition"
            >
              Open App
            </Link>
          </nav>
        </div>
      </header>

      {/* Hero Section */}
      <main className="flex-1">
        <section className="mx-auto max-w-5xl px-6 pt-16 pb-14 text-center space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full bg-sky-500/10 border border-sky-500/30 px-4 py-1.5 text-xs font-semibold text-sky-300">
            Built for Importers, Wholesalers &amp; High-Volume Distributors
          </div>

          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-white leading-tight">
            B2B Receivables, Multi-Currency Stock &amp; FIFO Valuation in One Place
          </h1>

          <p className="mx-auto max-w-2xl text-base sm:text-lg text-slate-300 leading-relaxed">
            CollectIQ helps business owners track overdue credit collections, manage multi-lot import inventory across INR, ZMW, USD &amp; AED, sync daily POS/ZRA sales exports, and eliminate counter pilferage with role-based staff security.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-4 pt-2">
            <Link
              href="/protected"
              className="rounded-xl bg-emerald-500 px-7 py-3.5 text-sm font-bold text-slate-950 shadow-lg shadow-emerald-500/20 hover:bg-emerald-400 transition"
            >
              Launch Workspace Dashboard
            </Link>
            <Link
              href="/auth/login"
              className="rounded-xl border border-slate-700 bg-slate-900 px-7 py-3.5 text-sm font-semibold text-white hover:bg-slate-800 transition"
            >
              Owner / Staff Sign In
            </Link>
          </div>
        </section>

        {/* Core Platform Capabilities */}
        <section id="about" className="mx-auto max-w-6xl px-6 py-12 border-t border-slate-800/80">
          <div className="max-w-2xl mb-8">
            <h2 className="text-2xl font-bold text-white">About CollectIQ</h2>
            <p className="mt-2 text-sm text-slate-400 leading-relaxed">
              CollectIQ is an enterprise-grade operational and financial control platform engineered for wholesale traders, spare-parts importers, and multi-godown distributors across India, Zambia, and international trade corridors.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                01 • Receivables &amp; Recovery
              </div>
              <h3 className="text-lg font-bold text-white">AI Bill Audit &amp; WhatsApp Recovery</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Import customer ledgers, detect duplicate or overdue invoices automatically, and send instant payment reminders with verified UPI/bank settlement links.
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-sky-400">
                02 • FIFO Stock &amp; Valuation Engine
              </div>
              <h3 className="text-lg font-bold text-white">Multi-Currency Landed Cost &amp; Lots</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Track every import shipment with FX conversion and freight/duty splits, maintain exact FIFO batch history, scan barcodes, and sync daily ZRA Smart Invoice or Tally sales sheets.
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-indigo-400">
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
        <section id="contact" className="mx-auto max-w-6xl px-6 py-12 border-t border-slate-800/80">
          <div className="rounded-3xl border border-slate-800 bg-slate-900/80 p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-xl">
              <div className="text-xs font-bold uppercase tracking-wider text-sky-400">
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
                className="rounded-xl bg-white px-5 py-3 text-center text-xs font-bold text-slate-950 hover:bg-slate-200 transition"
              >
                Email Support Team
              </a>
              <Link
                href="/privacy"
                className="rounded-xl border border-slate-700 bg-slate-950 px-5 py-3 text-center text-xs font-semibold text-slate-200 hover:bg-slate-800 transition"
              >
                Privacy &amp; DPDP Policy
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* Official Footer */}
      <footer className="border-t border-slate-800/80 bg-slate-950 py-6 px-6 text-xs text-slate-400">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-4">
          <div>
            © {new Date().getFullYear()} CollectIQ • Built by Shubham Tailor. All rights reserved.
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <Link href="/privacy" className="hover:text-white">Privacy Policy</Link>
            <Link href="/terms" className="hover:text-white">Terms of Service</Link>
            <a href="mailto:shubhamkumar1212011@gmail.com" className="hover:text-white">
              shubhamkumar1212011@gmail.com
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
