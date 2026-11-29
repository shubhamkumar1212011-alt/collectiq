'use client';

import React, { useState, useMemo } from 'react';
import { createClient } from '@/lib/supabase/client';
import {
  Customer,
  Invoice,
  PromiseRecord,
  formatINR,
  getOverdueDays,
  calculateCustomerRisk,
} from '@/lib/collections';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  IndianRupee,
  Plus,
  Send,
  Sparkles,
  Users,
} from 'lucide-react';

interface FollowUp {
  id: string;
  customer_id: string;
  invoice_id?: string | null;
  message_text: string;
  sent_at: string;
}

interface Props {
  userId: string;
  businessName: string;
  initialCustomers: Customer[];
  initialInvoices: Invoice[];
  initialPromises: PromiseRecord[];
  initialFollowUps: FollowUp[];
}

export default function CollectIQClient({
  userId,
  businessName,
  initialCustomers,
  initialInvoices,
  initialPromises,
  initialFollowUps,
}: Props) {
  const supabase = createClient();

  const [tab, setTab] = useState<'dashboard' | 'invoices' | 'customers' | 'promises'>('dashboard');
  const [customers, setCustomers] = useState<Customer[]>(initialCustomers);
  const [invoices, setInvoices] = useState<Invoice[]>(initialInvoices);
  const [promises, setPromises] = useState<PromiseRecord[]>(initialPromises);
  const [followUps, setFollowUps] = useState<FollowUp[]>(initialFollowUps);

  // AI Draft Modal State
  const [aiLoadingId, setAiLoadingId] = useState<string | null>(null);
  const [activeDraft, setActiveDraft] = useState<{
    customer: Customer;
    invoice: Invoice;
    recommendation: string;
    message: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Forms State
  const [newCustomer, setNewCustomer] = useState({ name: '', business_name: '', phone: '', address: '', payment_terms_days: 15 });
  const [newInvoice, setNewInvoice] = useState({ customer_id: initialCustomers[0]?.id || '', invoice_number: '', amount: '', due_date: '' });
  const [newPromise, setNewPromise] = useState({ customer_id: initialCustomers[0]?.id || '', promised_date: '', promised_amount: '', notes: '' });
  const [payingInvoice, setPayingInvoice] = useState<Invoice | null>(null);
  const [payAmount, setPayAmount] = useState('');

  // Enriched Customer Intelligence
  const customerSummaries = useMemo(() => {
    return customers
      .map((c) => {
        const cInvoices = invoices.filter((i) => i.customer_id === c.id);
        const cPromises = promises.filter((p) => p.customer_id === c.id);
        const outstanding = cInvoices.reduce((acc, inv) => acc + Math.max(0, Number(inv.amount) - Number(inv.amount_paid)), 0);
        const overdueAmount = cInvoices.reduce((acc, inv) => {
          const out = Math.max(0, Number(inv.amount) - Number(inv.amount_paid));
          return acc + (getOverdueDays(inv.due_date, out) > 0 ? out : 0);
        }, 0);
        const risk = calculateCustomerRisk(cInvoices, cPromises);
        const primaryUnpaid = cInvoices
          .filter((inv) => Number(inv.amount) - Number(inv.amount_paid) > 0)
          .sort((a, b) => new Date(a.due_date).getTime() - new Date(b.due_date).getTime())[0];

        return { customer: c, invoices: cInvoices, promises: cPromises, outstanding, overdueAmount, risk, primaryUnpaid };
      })
      .sort((a, b) => b.risk.score - a.risk.score || b.overdueAmount - a.overdueAmount);
  }, [customers, invoices, promises]);

  // Top KPIs
  const totalOutstanding = customerSummaries.reduce((sum, c) => sum + c.outstanding, 0);
  const totalOverdue = customerSummaries.reduce((sum, c) => sum + c.overdueAmount, 0);
  const customersOwing = customerSummaries.filter((c) => c.outstanding > 0).length;
  const followUpsNeeded = customerSummaries.filter((c) => c.risk.level !== 'Low' || c.overdueAmount > 0).length;

  // Generate AI Reminder
  async function handleGenerateAI(summary: (typeof customerSummaries)[0]) {
    if (!summary.primaryUnpaid) return;
    setAiLoadingId(summary.customer.id);
    const inv = summary.primaryUnpaid;
    const out = Number(inv.amount) - Number(inv.amount_paid);
    const overdueDays = getOverdueDays(inv.due_date, out);
    const missedCount = summary.promises.filter((p) => p.status === 'missed').length;

    try {
      const res = await fetch('/api/generate-reminder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: summary.customer.name,
          businessName: summary.customer.business_name,
          invoiceNumber: inv.invoice_number,
          outstanding: out,
          overdueDays,
          riskReasons: summary.risk.reasons,
          missedPromises: missedCount,
        }),
      });
            const text = await res.text();
      const data = text ? JSON.parse(text) : {};

      if (data.whatsappMessage) {
        setActiveDraft({
          customer: summary.customer,
          invoice: inv,
          recommendation: data.recommendation,
          message: data.whatsappMessage,
        });
      } else {
        alert(data.error || 'AI generation failed');
      }
    } finally {
      setAiLoadingId(null);
    }
  }

  async function handleLogAndOpenWhatsApp() {
    if (!activeDraft) return;
    const { data } = await supabase
      .from('follow_ups')
      .insert({
        business_id: userId,
        customer_id: activeDraft.customer.id,
        invoice_id: activeDraft.invoice.id,
        channel: 'whatsapp',
        message_text: activeDraft.message,
      })
      .select()
      .single();

    if (data) setFollowUps([data, ...followUps]);
    const cleanPhone = activeDraft.customer.phone.replace(/\D/g, '');
    window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(activeDraft.message)}`, '_blank');
  }

    async function handleAddCustomer(e: React.FormEvent) {
    e.preventDefault();
    const { data, error } = await supabase
      .from('customers')
      .insert({ ...newCustomer, business_id: userId })
      .select()
      .single();
    if (!error && data) {
      setCustomers([data, ...customers]);
      setNewCustomer({ name: '', business_name: '', phone: '', address: '', payment_terms_days: 15 });
    }
  }


  async function handleAddInvoice(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(newInvoice.amount);
    if (!newInvoice.customer_id || !amt) return;
    const { data, error } = await supabase
      .from('invoices')
      .insert({
        business_id: userId,
        customer_id: newInvoice.customer_id,
        invoice_number: newInvoice.invoice_number,
        amount: amt,
        amount_paid: 0,
        invoice_date: new Date().toISOString().split('T')[0],
        due_date: newInvoice.due_date,
        status: 'unpaid',
      })
      .select()
      .single();
    if (!error && data) {
      setInvoices([...invoices, data]);
      setNewInvoice({ ...newInvoice, invoice_number: '', amount: '', due_date: '' });
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payingInvoice) return;
    const paid = Number(payAmount);
    if (paid <= 0) return;

    await supabase.from('payments').insert({
      business_id: userId,
      invoice_id: payingInvoice.id,
      amount: paid,
    });

    const newPaidTotal = Number(payingInvoice.amount_paid) + paid;
    const newStatus = newPaidTotal >= Number(payingInvoice.amount) ? 'paid' : 'partial';

    const { data } = await supabase
      .from('invoices')
      .update({ amount_paid: newPaidTotal, status: newStatus })
      .eq('id', payingInvoice.id)
      .select()
      .single();

    if (data) {
      setInvoices(invoices.map((inv) => (inv.id === data.id ? data : inv)));
    }
    setPayingInvoice(null);
    setPayAmount('');
  }

  async function handleAddPromise(e: React.FormEvent) {
    e.preventDefault();
    const { data } = await supabase
      .from('payment_promises')
      .insert({
        business_id: userId,
        customer_id: newPromise.customer_id,
        promised_date: newPromise.promised_date,
        promised_amount: Number(newPromise.promised_amount),
        notes: newPromise.notes,
        status: 'pending',
      })
      .select()
      .single();
    if (data) {
      setPromises([...promises, data]);
      setNewPromise({ ...newPromise, promised_date: '', promised_amount: '', notes: '' });
    }
  }

  async function updatePromiseStatus(id: string, status: 'fulfilled' | 'missed') {
    const { data } = await supabase
      .from('payment_promises')
      .update({ status })
      .eq('id', id)
      .select()
      .single();
    if (data) setPromises(promises.map((p) => (p.id === id ? data : p)));
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Navy Bar */}
      <header className="bg-slate-900 text-white px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-bold text-xl tracking-tight text-white">CollectIQ</span>
            <span className="text-xs bg-amber-500/20 text-amber-300 border border-amber-400/30 px-2 py-0.5 rounded">
              Pilot MVP
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">{businessName}</p>
        </div>

        <nav className="flex gap-2 text-sm">
          {(['dashboard', 'invoices', 'customers', 'promises'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 rounded-md capitalize font-medium transition ${
                tab === t ? 'bg-white text-slate-900' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              {t}
            </button>
          ))}
        </nav>
      </header>

      <main className="max-w-6xl mx-auto p-4 md:p-6 space-y-6">
        {/* KPI Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>TOTAL OUTSTANDING</span>
              <IndianRupee className="w-4 h-4 text-slate-400" />
            </div>
            <p className="text-2xl font-bold mt-2 text-slate-900">{formatINR(totalOutstanding)}</p>
          </div>

          <div className="bg-white p-4 rounded-xl border border-red-200 shadow-sm">
            <div className="flex items-center justify-between text-red-600 text-xs font-medium">
              <span>TOTAL OVERDUE</span>
              <AlertTriangle className="w-4 h-4" />
            </div>
            <p className="text-2xl font-bold mt-2 text-red-600">{formatINR(totalOverdue)}</p>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>CUSTOMERS OWING</span>
              <Users className="w-4 h-4 text-slate-400" />
            </div>
            <p className="text-2xl font-bold mt-2 text-slate-900">{customersOwing}</p>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>FOLLOW-UPS TODAY</span>
              <Clock className="w-4 h-4 text-amber-500" />
            </div>
            <p className="text-2xl font-bold mt-2 text-slate-900">{followUpsNeeded}</p>
          </div>
        </div>

        {/* DASHBOARD TAB */}
        {tab === 'dashboard' && (
          <div className="grid md:grid-cols-3 gap-6">
            {/* Priority Table */}
            <div className="md:col-span-2 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex justify-between items-center">
                <h2 className="font-semibold text-slate-900">Customers Requiring Attention</h2>
                <span className="text-xs text-slate-500">Rule-based risk indicators</span>
              </div>
              <div className="divide-y divide-slate-100">
                {customerSummaries.map((item) => (
                  <div key={item.customer.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">{item.customer.business_name}</span>
                        <span
                          className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                            item.risk.level === 'High'
                              ? 'bg-red-100 text-red-700'
                              : item.risk.level === 'Medium'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {item.risk.level} Risk
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {item.customer.name} • {item.risk.reasons.join(' • ')}
                      </p>
                    </div>

                    <div className="flex items-center gap-3 self-end sm:self-center">
                      <div className="text-right">
                        <p className="font-bold text-slate-900">{formatINR(item.outstanding)}</p>
                        {item.overdueAmount > 0 && (
                          <p className="text-xs text-red-600">{formatINR(item.overdueAmount)} overdue</p>
                        )}
                      </div>

                      {item.primaryUnpaid && (
                        <button
                          onClick={() => handleGenerateAI(item)}
                          disabled={aiLoadingId === item.customer.id}
                          className="inline-flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium px-3 py-2 rounded-lg transition disabled:opacity-50"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                          {aiLoadingId === item.customer.id ? 'Drafting...' : 'AI Follow-up'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* AI Draft & Action Panel */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
              <h2 className="font-semibold text-slate-900 flex items-center gap-2">
                <Send className="w-4 h-4 text-slate-700" />
                AI Collection Assistant
              </h2>

              {!activeDraft ? (
                <div className="text-sm text-slate-500 bg-slate-50 p-4 rounded-lg border border-dashed border-slate-200">
                  Click <strong>AI Follow-up</strong> next to any customer on the left to generate a personalized WhatsApp reminder and collection strategy.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="bg-amber-50 border border-amber-200 p-3 rounded-lg text-xs text-amber-900">
                    <strong>AI Advice:</strong> {activeDraft.recommendation}
                  </div>

                  <div>
                    <label className="text-xs font-medium text-slate-600 block mb-1">
                      WhatsApp Draft for {activeDraft.customer.business_name} (Edit before sending)
                    </label>
                    <textarea
                      rows={6}
                      value={activeDraft.message}
                      onChange={(e) => setActiveDraft({ ...activeDraft, message: e.target.value })}
                      className="w-full text-sm border border-slate-300 rounded-lg p-2.5 focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  <div className="flex gap-2">
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(activeDraft.message);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      }}
                      className="flex-1 inline-flex justify-center items-center gap-1.5 border border-slate-300 hover:bg-slate-50 text-xs font-medium py-2 rounded-lg"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copied ? 'Copied!' : 'Copy'}
                    </button>

                    <button
                      onClick={handleLogAndOpenWhatsApp}
                      className="flex-1 inline-flex justify-center items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium py-2 rounded-lg"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Send on WhatsApp
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400">Human approval required. Clicking Send logs this follow-up.</p>
                </div>
              )}

              {followUps.length > 0 && (
                <div className="pt-3 border-t border-slate-100">
                  <p className="text-xs font-medium text-slate-500 mb-2">Recent Follow-ups ({followUps.length})</p>
                  <div className="space-y-2 max-h-40 overflow-y-auto">
                    {followUps.slice(0, 4).map((f) => {
                      const c = customers.find((cust) => cust.id === f.customer_id);
                      return (
                        <div key={f.id} className="text-xs bg-slate-50 p-2 rounded border border-slate-100">
                          <span className="font-medium">{c?.business_name || 'Customer'}</span>
                          <p className="text-slate-500 truncate">{f.message_text}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* INVOICES TAB */}
        {tab === 'invoices' && (
          <div className="space-y-6">
            <form onSubmit={handleAddInvoice} className="bg-white p-4 rounded-xl border border-slate-200 grid sm:grid-cols-5 gap-3 items-end">
              <div>
                <label className="text-xs font-medium text-slate-600">Customer</label>
                <select
                  value={newInvoice.customer_id}
                  onChange={(e) => setNewInvoice({ ...newInvoice, customer_id: e.target.value })}
                  className="w-full mt-1 border border-slate-300 rounded-lg p-2 text-sm"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.business_name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Invoice #</label>
                <input
                  required
                  placeholder="INV-2026-004"
                  value={newInvoice.invoice_number}
                  onChange={(e) => setNewInvoice({ ...newInvoice, invoice_number: e.target.value })}
                  className="w-full mt-1 border border-slate-300 rounded-lg p-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Amount (₹)</label>
                <input
                  required
                  type="number"
                  placeholder="50000"
                  value={newInvoice.amount}
                  onChange={(e) => setNewInvoice({ ...newInvoice, amount: e.target.value })}
                  className="w-full mt-1 border border-slate-300 rounded-lg p-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Due Date</label>
                <input
                  required
                  type="date"
                  value={newInvoice.due_date}
                  onChange={(e) => setNewInvoice({ ...newInvoice, due_date: e.target.value })}
                  className="w-full mt-1 border border-slate-300 rounded-lg p-2 text-sm"
                />
              </div>
              <button type="submit" className="bg-slate-900 text-white text-sm font-medium py-2 px-4 rounded-lg inline-flex items-center justify-center gap-1">
                <Plus className="w-4 h-4" /> Add Invoice
              </button>
            </form>

            {payingInvoice && (
              <form onSubmit={handleRecordPayment} className="bg-emerald-50 border border-emerald-200 p-4 rounded-xl flex flex-wrap items-center gap-3">
                <span className="text-sm font-medium">
                  Record payment for <strong>{payingInvoice.invoice_number}</strong> (Balance: {formatINR(Number(payingInvoice.amount) - Number(payingInvoice.amount_paid))}):
                </span>
                <input
                  type="number"
                  required
                  placeholder="Amount received (₹)"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="border border-emerald-300 rounded-lg px-3 py-1.5 text-sm bg-white"
                />
                <button type="submit" className="bg-emerald-700 text-white text-xs font-medium px-3 py-2 rounded-lg">Save Payment</button>
                <button type="button" onClick={() => setPayingInvoice(null)} className="text-xs text-slate-600 underline">Cancel</button>
              </form>
            )}

            <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 uppercase border-b">
                  <tr>
                    <th className="px-4 py-3">Invoice</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Total</th>
                    <th className="px-4 py-3">Outstanding</th>
                    <th className="px-4 py-3">Due Date</th>
                    <th className="px-4 py-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {invoices.map((inv) => {
                    const cust = customers.find((c) => c.id === inv.customer_id);
                    const out = Math.max(0, Number(inv.amount) - Number(inv.amount_paid));
                    const days = getOverdueDays(inv.due_date, out);
                    return (
                      <tr key={inv.id}>
                        <td className="px-4 py-3 font-medium">{inv.invoice_number}</td>
                        <td className="px-4 py-3">{cust?.business_name}</td>
                        <td className="px-4 py-3">{formatINR(Number(inv.amount))}</td>
                        <td className="px-4 py-3 font-semibold">{formatINR(out)}</td>
                        <td className="px-4 py-3">
                          {inv.due_date}{' '}
                          {days > 0 && <span className="text-xs text-red-600 font-medium">({days}d overdue)</span>}
                        </td>
                        <td className="px-4 py-3">
                          {out > 0 ? (
                            <button
                              onClick={() => setPayingInvoice(inv)}
                              className="text-xs bg-slate-100 hover:bg-slate-200 px-2.5 py-1 rounded font-medium"
                            >
                              Record Payment
                            </button>
                          ) : (
                            <span className="text-xs text-emerald-600 font-medium inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Paid
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* CUSTOMERS TAB */}
        {tab === 'customers' && (
          <div className="space-y-6">
            <form onSubmit={handleAddCustomer} className="bg-white p-4 rounded-xl border border-slate-200 grid sm:grid-cols-5 gap-3 items-end">
              <div>
                <label className="text-xs font-medium text-slate-600">Shop / Business Name</label>
                <input required placeholder="Laxmi Hardware" value={newCustomer.business_name} onChange={(e) => setNewCustomer({ ...newCustomer, business_name: e.target.value })} className="w-full mt-1 border border-slate-300 rounded-lg p-2 text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Owner / Contact Name</label>
                <input required placeholder="Ramesh Verma" value={newCustomer.name} onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} className="w-full mt-1 border border-slate-300 rounded-lg p-2 text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">WhatsApp (with 91)</label>
                <input required placeholder="919876543210" value={newCustomer.phone} onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })} className="w-full mt-1 border border-slate-300 rounded-lg p-2 text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Area / City</label>
                <input placeholder="KR Market, Bengaluru" value={newCustomer.address} onChange={(e) => setNewCustomer({ ...newCustomer, address: e.target.value })} className="w-full mt-1 border border-slate-300 rounded-lg p-2 text-sm" />
              </div>
              <button type="submit" className="bg-slate-900 text-white text-sm font-medium py-2 px-4 rounded-lg inline-flex items-center justify-center gap-1">
                <Plus className="w-4 h-4" /> Add Customer
              </button>
            </form>

            <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-4">
              {customers.map((c) => (
                <div key={c.id} className="bg-white p-4 rounded-xl border border-slate-200 space-y-1">
                  <h3 className="font-semibold text-slate-900">{c.business_name}</h3>
                  <p className="text-xs text-slate-600">{c.name} • +{c.phone}</p>
                  {c.address && <p className="text-xs text-slate-400">{c.address}</p>}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* PROMISES TAB */}
        {tab === 'promises' && (
          <div className="space-y-6">
            <form onSubmit={handleAddPromise} className="bg-white p-4 rounded-xl border border-slate-200 grid sm:grid-cols-5 gap-3 items-end">
              <div>
                <label className="text-xs font-medium text-slate-600">Customer</label>
                <select value={newPromise.customer_id} onChange={(e) => setNewPromise({ ...newPromise, customer_id: e.target.value })} className="w-full mt-1 border border-slate-300 rounded-lg p-2 text-sm">
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.business_name}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Promised Amount (₹)</label>
                <input required type="number" placeholder="25000" value={newPromise.promised_amount} onChange={(e) => setNewPromise({ ...newPromise, promised_amount: e.target.value })} className="w-full mt-1 border border-slate-300 rounded-lg p-2 text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Promised Date</label>
                <input required type="date" value={newPromise.promised_date} onChange={(e) => setNewPromise({ ...newPromise, promised_date: e.target.value })} className="w-full mt-1 border border-slate-300 rounded-lg p-2 text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Notes</label>
                <input placeholder="Said NEFT after 5 PM" value={newPromise.notes} onChange={(e) => setNewPromise({ ...newPromise, notes: e.target.value })} className="w-full mt-1 border border-slate-300 rounded-lg p-2 text-sm" />
              </div>
              <button type="submit" className="bg-slate-900 text-white text-sm font-medium py-2 px-4 rounded-lg">Log Promise</button>
            </form>

            <div className="bg-white rounded-xl border border-slate-200 divide-y">
              {promises.map((p) => {
                const cust = customers.find((c) => c.id === p.customer_id);
                return (
                  <div key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-sm">
                        {cust?.business_name} promised <strong>{formatINR(Number(p.promised_amount))}</strong> by <strong>{p.promised_date}</strong>
                      </p>
                      {p.notes && <p className="text-xs text-slate-500">{p.notes}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`text-xs px-2 py-0.5 rounded capitalize font-medium ${
                        p.status === 'fulfilled' ? 'bg-emerald-100 text-emerald-700' : p.status === 'missed' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'
                      }`}>
                        {p.status}
                      </span>
                      {p.status === 'pending' && (
                        <>
                          <button onClick={() => updatePromiseStatus(p.id, 'fulfilled')} className="text-xs border px-2 py-1 rounded hover:bg-emerald-50">Mark Fulfilled</button>
                          <button onClick={() => updatePromiseStatus(p.id, 'missed')} className="text-xs border px-2 py-1 rounded hover:bg-red-50">Mark Missed</button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

