import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { getWorkspaceContext } from '@/lib/workspace';

export default async function OverviewPage() {
  const ctx = await getWorkspaceContext();
  const supabase = await createClient();

  const [custRes, invRes, membersRes] = await Promise.all([
    supabase.from('customers').select('id, name, phone').eq('business_id', ctx.businessId),
    supabase.from('invoices').select('*').eq('business_id', ctx.businessId),
    supabase.from('business_members').select('id, role, status').eq('business_id', ctx.businessId).eq('status', 'active'),
  ]);

  const customers = custRes.data || [];
  const invoices = invRes.data || [];
  const activeStaff = membersRes.data || [];

  const today = new Date().toISOString().split('T')[0];
  let totalOutstanding = 0;
  let overdueAmount = 0;
  let overdueCount = 0;

  for (const inv of invoices) {
    const balance = Math.max(0, Number(inv.amount || 0) - Number(inv.amount_paid || 0));
    if (inv.status !== 'paid' && balance > 0) {
      totalOutstanding += balance;
      if (inv.due_date && inv.due_date < today) {
        overdueAmount += balance;
        overdueCount += 1;
      }
    }
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Welcome back, {ctx.role === 'owner' ? ctx.ownerName || 'Owner' : ctx.userEmail}
          </h1>
          <p className="text-sm text-slate-600">
            Workspace: <strong>{ctx.businessName}</strong> · Access Level:{' '}
            <span className="uppercase font-semibold">{ctx.role}</span>
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            href="/protected/ledger"
            className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Open Party Ledger &amp; Reminders →
          </Link>
          {ctx.role === 'owner' && (
            <Link
              href="/protected/team"
              className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100"
            >
              + Add Accountant / Collector
            </Link>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase text-slate-500">Total Outstanding</p>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            ₹{totalOutstanding.toLocaleString('en-IN')}
          </p>
        </div>
        <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-5 shadow-sm">
          <p className="text-xs font-medium uppercase text-rose-700">Overdue Receivables</p>
          <p className="mt-2 text-2xl font-bold text-rose-700">
            ₹{overdueAmount.toLocaleString('en-IN')}
          </p>
          <p className="mt-1 text-xs text-rose-600">{overdueCount} overdue bills</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase text-slate-500">Active Parties</p>
          <p className="mt-2 text-2xl font-bold text-slate-900">{customers.length}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase text-slate-500">Active Team Members</p>
          <p className="mt-2 text-2xl font-bold text-slate-900">{activeStaff.length}</p>
          <p className="mt-1 text-xs text-slate-500">Owner + Staff accounts</p>
        </div>
      </div>

      {/* Role Capabilities Summary */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Your Role Permissions</h2>
        {ctx.role === 'owner' && (
          <p className="text-sm text-slate-600">
            As <strong>Owner (Main Head)</strong>, you have unrestricted access to all party ledgers,
            Tally/PDF imports, staff invitations, UPI payment settings, and record deletion.
          </p>
        )}
        {ctx.role === 'accountant' && (
          <p className="text-sm text-slate-600">
            As <strong>Accountant</strong>, you can upload Tally/PDF ledgers, add invoices, send
            WhatsApp payment reminders, and record payments. Business UPI ID changes and record
            deletions are locked to the Owner.
          </p>
        )}
        {ctx.role === 'collector' && (
          <p className="text-sm text-slate-600">
            As <strong>Field Collector</strong>, you can view assigned recovery parties, send
            payment reminders, and log collected payments &amp; UTRs.
          </p>
        )}
      </div>
    </main>
  );
}
