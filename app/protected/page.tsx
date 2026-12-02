import Link from 'next/link';

export default function Home() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center bg-slate-50 px-6 text-center">
      <div className="max-w-lg space-y-6">
        <span className="inline-block rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
          B2B Payment Collection Copilot
        </span>
        <h1 className="text-4xl font-bold tracking-tight text-slate-900">
          CollectIQ
        </h1>
        <p className="text-base text-slate-600">
          Upload your Excel receivables sheet, identify overdue accounts automatically, and send grounded WhatsApp payment reminders in one click.
        </p>
        <div className="flex items-center justify-center gap-4 pt-2">
          <Link
            href="/protected"
            className="rounded-lg bg-slate-900 px-6 py-3 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Open Dashboard
          </Link>
          <Link
            href="/auth/login"
            className="rounded-lg border border-slate-300 bg-white px-6 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-100"
          >
            Manager Sign In
          </Link>
        </div>
      </div>
    </main>
  );
}
