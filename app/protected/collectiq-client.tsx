'use client';

import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { createClient } from '@/lib/supabase/client';

type Customer = {
  id: string;
  business_name: string;
  contact_name: string;
  phone: string;
  credit_limit?: number;
};

type Invoice = {
  id: string;
  customer_id: string;
  invoice_number: string;
  amount: number;
  amount_paid: number;
  due_date: string;
  status: string;
};

type PaymentPromise = {
  id: string;
  customer_id: string;
  invoice_id?: string | null;
  promised_date: string;
  promised_amount?: number;
  status: string;
};

type FollowUp = {
  id: string;
  customer_id: string;
  message_text: string;
  sent_at?: string;
  created_at?: string;
};

interface Props {
  userId: string;
  businessName: string;
  initialCustomers: Customer[];
  initialInvoices: Invoice[];
  initialPromises: PaymentPromise[];
  initialFollowUps: FollowUp[];
}

function normalizeIndianPhone(raw: unknown): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.startsWith('0') && digits.length === 11) return `91${digits.slice(1)}`;
  return digits;
}

function parseExcelDate(val: unknown): string {
  if (!val) return new Date().toISOString().slice(0, 10);
  if (typeof val === 'number') {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed) {
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return `${parsed.y}-${m}-${d}`;
    }
  }
  const str = String(val).trim();
  const dmy = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const dt = new Date(str);
  if (!isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [currentBusinessName, setCurrentBusinessName] = useState(businessName);
  const [customers, setCustomers] = useState<Customer[]>(initialCustomers);
  const [invoices, setInvoices] = useState<Invoice[]>(initialInvoices);
  const [promises, setPromises] = useState<PaymentPromise[]>(initialPromises);
  const [followUps, setFollowUps] = useState<FollowUp[]>(initialFollowUps);

  const [searchQuery, setSearchQuery] = useState('');
  const [riskFilter, setRiskFilter] = useState<'ALL' | 'HIGH' | 'MEDIUM' | 'LOW'>('ALL');
  const [importing, setImporting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [activeDraft, setActiveDraft] = useState<{
    customer: Customer;
    recommendation: string;
    whatsappMessage: string;
  } | null>(null);

  const [paymentModal, setPaymentModal] = useState<{ customer: Customer; invoice: Invoice } | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');

  const [promiseModal, setPromiseModal] = useState<{ customer: Customer; invoice?: Invoice } | null>(null);
  const [promiseDate, setPromiseDate] = useState('');

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const summaries = useMemo(() => {
    return customers
      .map((customer) => {
        const custInvoices = invoices.filter(
          (inv) => inv.customer_id === customer.id && Number(inv.amount) > Number(inv.amount_paid || 0)
        );
        const custPromises = promises.filter((p) => p.customer_id === customer.id);
        const custFollowUps = followUps.filter((f) => f.customer_id === customer.id);

        let totalOutstanding = 0;
        let overdueAmount = 0;
        let maxOverdueDays = 0;
        let overdueCount = 0;
        let oldestOpenInvoice: Invoice | null = null;

        for (const inv of custInvoices) {
          const bal = Number(inv.amount) - Number(inv.amount_paid || 0);
          totalOutstanding += bal;
          const due = new Date(inv.due_date);
          due.setHours(0, 0, 0, 0);
          const diffDays = Math.floor((today.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));

          if (!oldestOpenInvoice || diffDays > maxOverdueDays) {
            oldestOpenInvoice = inv;
          }
          if (diffDays > 0) {
            overdueAmount += bal;
            overdueCount += 1;
            if (diffDays > maxOverdueDays) maxOverdueDays = diffDays;
          }
        }

        const missedPromises = custPromises.filter((p) => {
          if (p.status === 'broken') return true;
          if (p.status === 'pending') {
            const pDate = new Date(p.promised_date);
            pDate.setHours(0, 0, 0, 0);
            return pDate < today && totalOutstanding > 0;
          }
          return false;
        }).length;

        const reasons: string[] = [];
        if (missedPromises > 0) reasons.push(`${missedPromises} missed payment promise(s)`);
        if (maxOverdueDays > 0) reasons.push(`Bill overdue by ${maxOverdueDays} days`);
        if (overdueCount > 1) reasons.push(`${overdueCount} unpaid overdue invoices`);
        if (reasons.length === 0) reasons.push('No overdue invoices or missed commitments');

        let riskLevel: 'HIGH' | 'MEDIUM' | 'LOW' = 'LOW';
        let score = maxOverdueDays + missedPromises * 20;
        if (missedPromises > 0 || maxOverdueDays >= 15) {
          riskLevel = 'HIGH';
          score += 100;
        } else if (maxOverdueDays >= 7 || overdueCount >= 2) {
          riskLevel = 'MEDIUM';
          score += 50;
        }

        const rawTimestamp = custFollowUps[0]?.sent_at || custFollowUps[0]?.created_at;
        const lastFollowUp = rawTimestamp
          ? new Date(rawTimestamp).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
          : null;

        return {
          customer,
          totalOutstanding,
          overdueAmount,
          maxOverdueDays,
          missedPromises,
          reasons,
          riskLevel,
          score,
          oldestOpenInvoice,
          lastFollowUp,
        };
      })
      .filter((s) => {
        const matchesQuery =
          s.customer.business_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          s.customer.contact_name.toLowerCase().includes(searchQuery.toLowerCase());
        const matchesRisk = riskFilter === 'ALL' || s.riskLevel === riskFilter;
        return matchesQuery && matchesRisk;
      })
      .sort((a, b) => b.score - a.score || b.totalOutstanding - a.totalOutstanding);
  }, [customers, invoices, promises, followUps, searchQuery, riskFilter]);

  const kpis = useMemo(() => {
    const totalReceivables = summaries.reduce((acc, s) => acc + s.totalOutstanding, 0);
    const totalOverdue = summaries.reduce((acc, s) => acc + s.overdueAmount, 0);
    const highRiskCount = summaries.filter((s) => s.riskLevel === 'HIGH').length;
    return { totalReceivables, totalOverdue, highRiskCount };
  }, [summaries]);

  const handleDownloadTemplate = () => {
    const sampleRows = [
      {
        'Business Name': 'Sharma Hardware & Electricals',
        'Contact Name': 'Rakesh Sharma',
        'Phone': '9876543210',
        'Invoice Number': 'INV-2026-101',
        'Amount': 65000,
        'Amount Paid': 15000,
        'Due Date': '2026-11-10',
      },
      {
        'Business Name': 'Laxmi Trading Co',
        'Contact Name': 'Vikram Patel',
        'Phone': '9829012345',
        'Invoice Number': 'INV-2026-102',
        'Amount': 42000,
        'Amount Paid': 0,
        'Due Date': '2026-11-22',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Receivables');
    XLSX.writeFile(wb, 'CollectIQ_Sample_Ledger.xlsx');
  };
    const handleExportLedger = () => {
    const exportRows = invoices.map((inv) => {
      const cust = customers.find((c) => c.id === inv.customer_id);
      const balance = Math.max(0, Number(inv.amount) - Number(inv.amount_paid || 0));
      return {
        'Business Name': cust?.business_name || '',
        'Contact Name': cust?.contact_name || '',
        'Phone': cust?.phone || '',
        'Invoice Number': inv.invoice_number,
        'Total Amount': Number(inv.amount),
        'Amount Paid': Number(inv.amount_paid || 0),
        'Balance Due': balance,
        'Due Date': inv.due_date,
        'Status': balance === 0 ? 'Paid' : inv.status,
      };
    });

    if (exportRows.length === 0) {
      setStatusBanner('No invoices available to export yet.');
      return;
    }

    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Updated_Receivables');
    const dateTag = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `CollectIQ_Ledger_${dateTag}.xlsx`);
  };


  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setStatusBanner(null);

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows: Record<string, unknown>[] = XLSX.utils.sheet_to_json(sheet);

      if (rows.length === 0) {
        setStatusBanner('The uploaded sheet appears to be empty.');
        setImporting(false);
        return;
      }

      let importedInvoices = 0;
      let updatedExistingCount = 0;
      let lastDbError: string | null = null;
      const updatedCustomers = [...customers];
      const updatedInvoices = [...invoices];

      for (const row of rows) {
        const getCol = (keys: string[]) => {
          const foundKey = Object.keys(row).find((k) =>
            keys.some((target) => k.toLowerCase().trim().includes(target))
          );
          return foundKey ? row[foundKey] : undefined;
        };

        // Supports standard + Tally/Busy/Marg column headers
        const bizName = String(
          getCol(['business', 'party', 'ledger', 'customer', 'firm', 'company']) || ''
        ).trim();
        if (!bizName) continue;

        const contactName = String(
          getCol(['contact', 'person', 'owner', 'name']) || bizName
        ).trim();
        const phone = normalizeIndianPhone(
          getCol(['phone', 'mobile', 'whatsapp', 'number', 'tel'])
        );
        const invNum = String(
          getCol(['invoice', 'bill no', 'bill', 'voucher', 'ref']) ||
            `INV-${Date.now().toString().slice(-5)}`
        ).trim();
        const amount = Number(
          String(
            getCol(['amount', 'total', 'bill amt', 'pending', 'closing', 'balance', 'value']) || 0
          ).replace(/[^0-9.]/g, '')
        );
        const amountPaid = Number(
          String(getCol(['paid', 'received']) || 0).replace(/[^0-9.]/g, '')
        );
        const dueDate = parseExcelDate(getCol(['due', 'date']));

        if (amount <= 0) continue;

        let cust: Customer | undefined = updatedCustomers.find(
          (c) => c.business_name.toLowerCase() === bizName.toLowerCase()
        );

        if (!cust) {
          const { data: newCust, error: custErr } = await supabase
            .from('customers')
            .insert({
              business_id: userId,
              business_name: bizName,
              contact_name: contactName,
              phone,
            })
            .select()
            .single();

          if (custErr || !newCust) {
            lastDbError = `Error adding "${bizName}": ${custErr?.message || 'Unknown error'}`;
            continue;
          }
          cust = newCust as Customer;
          updatedCustomers.unshift(cust);
        }

        if (!cust) continue;

        // Check if this invoice number already exists for this customer (prevents duplicates!)
        const existingInvIndex = updatedInvoices.findIndex(
          (inv) =>
            inv.customer_id === cust!.id &&
            inv.invoice_number.toLowerCase().trim() === invNum.toLowerCase()
        );

        const nextStatus = amountPaid >= amount ? 'paid' : 'overdue';

        if (existingInvIndex !== -1) {
          const existingInv = updatedInvoices[existingInvIndex];
          const { data: patchedInv, error: patchErr } = await supabase
            .from('invoices')
            .update({
              amount,
              amount_paid: amountPaid,
              due_date: dueDate,
              status: nextStatus,
            })
            .eq('id', existingInv.id)
            .select()
            .single();

          if (!patchErr && patchedInv) {
            updatedInvoices[existingInvIndex] = patchedInv as Invoice;
            updatedExistingCount += 1;
          } else if (patchErr) {
            lastDbError = `Error updating invoice "${invNum}": ${patchErr.message}`;
          }
        } else {
          const { data: newInv, error: invErr } = await supabase
            .from('invoices')
            .insert({
              business_id: userId,
              customer_id: cust.id,
              invoice_number: invNum,
              amount,
              amount_paid: amountPaid,
              due_date: dueDate,
              status: nextStatus,
            })
            .select()
            .single();

          if (!invErr && newInv) {
            updatedInvoices.push(newInv as Invoice);
            importedInvoices += 1;
          } else if (invErr) {
            lastDbError = `Error adding invoice "${invNum}": ${invErr.message}`;
          }
        }
      }

      setCustomers(updatedCustomers);
      setInvoices(updatedInvoices);

      if (importedInvoices > 0 || updatedExistingCount > 0) {
        setStatusBanner(
          `Processed "${file.name}": ${importedInvoices} new invoice(s) added, ${updatedExistingCount} existing invoice(s) updated.`
        );
      } else if (lastDbError) {
        setStatusBanner(lastDbError);
      } else {
        setStatusBanner('No valid invoice rows were found in the uploaded sheet.');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not read Excel file';
      setStatusBanner(`Import error: ${msg}`);
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };


  const handleGenerateAI = async (summary: (typeof summaries)[0]) => {
    setLoadingId(summary.customer.id);
    try {
      const res = await fetch('/api/generate-reminder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: summary.customer.contact_name,
          businessName: summary.customer.business_name,
          invoiceNumber: summary.oldestOpenInvoice?.invoice_number || 'Pending Account',
          outstanding: summary.totalOutstanding,
          overdueDays: summary.maxOverdueDays,
          riskReasons: summary.reasons,
          missedPromises: summary.missedPromises,
        }),
      });
      const text = await res.text();
      const data = text ? JSON.parse(text) : {};
      if (data.whatsappMessage) {
        setActiveDraft({
          customer: summary.customer,
          recommendation: data.recommendation,
          whatsappMessage: data.whatsappMessage,
        });
      }
    } finally {
      setLoadingId(null);
    }
  };

  const handleSendWhatsApp = async () => {
    if (!activeDraft) return;
    const phone = normalizeIndianPhone(activeDraft.customer.phone);
    const encoded = encodeURIComponent(activeDraft.whatsappMessage);
    const waUrl = phone ? `https://wa.me/${phone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;

    window.open(waUrl, '_blank', 'noopener,noreferrer');

    const { data: saved } = await supabase
      .from('follow_ups')
      .insert({
        business_id: userId,
        customer_id: activeDraft.customer.id,
        channel: 'whatsapp',
        message_text: activeDraft.whatsappMessage,
        sent_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (saved) {
      setFollowUps([saved as FollowUp, ...followUps]);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentModal) return;
    const paidNow = Number(paymentAmount);
    if (paidNow <= 0) return;

    const inv = paymentModal.invoice;
    const newPaidTotal = Number(inv.amount_paid || 0) + paidNow;
    const newStatus = newPaidTotal >= Number(inv.amount) ? 'paid' : 'partial';

    const { data: updated } = await supabase
      .from('invoices')
      .update({ amount_paid: newPaidTotal, status: newStatus })
      .eq('id', inv.id)
      .select()
      .single();

    if (updated) {
      setInvoices(invoices.map((i) => (i.id === inv.id ? (updated as Invoice) : i)));
      setStatusBanner(
        `Recorded ₹${paidNow.toLocaleString('en-IN')} payment for ${paymentModal.customer.business_name}.`
      );
    }
    setPaymentModal(null);
    setPaymentAmount('');
  };

  const handleLogPromise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promiseModal || !promiseDate) return;

    const { data: saved } = await supabase
      .from('payment_promises')
      .insert({
        business_id: userId,
        customer_id: promiseModal.customer.id,
        invoice_id: promiseModal.invoice?.id || null,
        promised_date: promiseDate,
        status: 'pending',
      })
      .select()
      .single();

    if (saved) {
      setPromises([saved as PaymentPromise, ...promises]);
      setStatusBanner(
        `Logged payment commitment (${promiseDate}) for ${promiseModal.customer.business_name}.`
      );
    }
    setPromiseModal(null);
    setPromiseDate('');
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    window.location.href = '/auth/login';
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-16">
      {/* Top Navbar */}
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">CollectIQ</h1>
          <button
            onClick={async () => {
              const nextName = window.prompt('Enter your Business / Firm Name:', currentBusinessName);
              if (!nextName || !nextName.trim()) return;
              const cleanName = nextName.trim();
              setCurrentBusinessName(cleanName);
              await supabase
                .from('businesses')
                .upsert({ id: userId, business_name: cleanName }, { onConflict: 'id' });
            }}
            title="Click to edit business name"
            className="text-xs text-slate-500 hover:text-slate-900 flex items-center gap-1"
          >
            <span>{currentBusinessName}</span>
            <span className="text-[10px] text-slate-400">✎</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={handleDownloadTemplate}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Download Sample Excel
          </button>
                    <button
            onClick={handleExportLedger}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Export Report
          </button>


          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleExcelUpload}
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {importing ? 'Importing Sheet...' : '+ Import Excel / CSV'}
          </button>

          <button
            onClick={handleSignOut}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
          >
            Sign Out
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 pt-6 space-y-6">
        {statusBanner && (
          <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-900 flex items-center justify-between">
            <span>{statusBanner}</span>
            <button onClick={() => setStatusBanner(null)} className="text-xs font-bold ml-4">
              ✕
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <p className="text-xs font-medium text-slate-500 uppercase">Total Receivables</p>
            <p className="text-2xl font-bold text-slate-900 mt-1">
              ₹{kpis.totalReceivables.toLocaleString('en-IN')}
            </p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <p className="text-xs font-medium text-slate-500 uppercase">Overdue Balance</p>
            <p className="text-2xl font-bold text-rose-600 mt-1">
              ₹{kpis.totalOverdue.toLocaleString('en-IN')}
            </p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <p className="text-xs font-medium text-slate-500 uppercase">High-Risk Accounts</p>
            <p className="text-2xl font-bold text-amber-600 mt-1">{kpis.highRiskCount}</p>
          </div>
        </div>

        {/* Search & Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            placeholder="Search party or contact name..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full sm:w-72 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
          <div className="flex items-center gap-2">
            {(['ALL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((lvl) => (
              <button
                key={lvl}
                onClick={() => setRiskFilter(lvl)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  riskFilter === lvl
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {lvl === 'ALL' ? 'All Parties' : `${lvl} Risk`}
              </button>
            ))}
          </div>
        </div>

        {/* Main 2-Column Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Customer Priority Queue */}
          <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
            <div className="px-5 py-4 flex items-center justify-between">
              <h2 className="font-semibold text-slate-900">Customers Requiring Attention</h2>
              <span className="text-xs text-slate-400">{summaries.length} accounts</span>
            </div>

            {summaries.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No matching accounts yet. Click <strong>+ Import Excel / CSV</strong> above to upload your distributor ledger.
              </div>
            ) : (
              summaries.map((s) => (
                <div key={s.customer.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-slate-900">{s.customer.business_name}</span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          s.riskLevel === 'HIGH'
                            ? 'bg-rose-100 text-rose-700'
                            : s.riskLevel === 'MEDIUM'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {s.riskLevel === 'HIGH'
                          ? 'High Risk'
                          : s.riskLevel === 'MEDIUM'
                          ? 'Medium Risk'
                          : 'Low Risk'}
                      </span>
                      {s.lastFollowUp && (
                        <span className="text-xs text-slate-400">• Reminded {s.lastFollowUp}</span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      {s.customer.contact_name} • {s.reasons.join(' • ')}
                    </p>

                    {s.oldestOpenInvoice && (
                      <div className="flex items-center gap-4 pt-1.5">
                        <button
                          onClick={() => {
                            setPaymentModal({ customer: s.customer, invoice: s.oldestOpenInvoice! });
                            setPaymentAmount(
                              String(
                                Number(s.oldestOpenInvoice!.amount) -
                                  Number(s.oldestOpenInvoice!.amount_paid || 0)
                              )
                            );
                          }}
                          className="text-xs font-medium text-emerald-700 hover:underline"
                        >
                          + Record Payment
                        </button>
                        <button
                          onClick={() =>
                            setPromiseModal({ customer: s.customer, invoice: s.oldestOpenInvoice! })
                          }
                          className="text-xs font-medium text-slate-600 hover:underline"
                        >
                          + Log Promise Date
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-4">
                    <div className="text-right">
                      <p className="font-bold text-slate-900">
                        ₹{s.totalOutstanding.toLocaleString('en-IN')}
                      </p>
                      {s.overdueAmount > 0 && (
                        <p className="text-xs text-rose-600">
                          ₹{s.overdueAmount.toLocaleString('en-IN')} overdue
                        </p>
                      )}
                    </div>

                    <button
                      onClick={() => handleGenerateAI(s)}
                      disabled={loadingId === s.customer.id}
                      className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                    >
                      {loadingId === s.customer.id ? 'Drafting...' : 'AI Follow-up'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Right-Hand AI Collection Assistant */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 h-fit space-y-4">
            <h2 className="font-semibold text-slate-900">AI Collection Assistant</h2>

            {!activeDraft ? (
              <p className="text-sm text-slate-500">
                Click <strong>AI Follow-up</strong> on any party to generate a grounded WhatsApp reminder.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="rounded-lg bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-950 leading-relaxed">
                  <strong>AI Advice:</strong> {activeDraft.recommendation}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">
                    WhatsApp Draft for {activeDraft.customer.business_name} (Editable)
                  </label>
                  <textarea
                    rows={6}
                    value={activeDraft.whatsappMessage}
                    onChange={(e) =>
                      setActiveDraft({ ...activeDraft, whatsappMessage: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => navigator.clipboard.writeText(activeDraft.whatsappMessage)}
                    className="flex-1 rounded-lg border border-slate-300 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Copy
                  </button>
                  <button
                    onClick={handleSendWhatsApp}
                    className="flex-1 rounded-lg bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    Send on WhatsApp
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Record Payment Modal */}
      {paymentModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleRecordPayment}
            className="bg-white rounded-xl max-w-sm w-full p-6 space-y-4 shadow-xl"
          >
            <h3 className="font-bold text-slate-900">Record Payment</h3>
            <p className="text-xs text-slate-500">
              {paymentModal.customer.business_name} • Invoice {paymentModal.invoice.invoice_number}
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Amount Received (₹)
              </label>
              <input
                type="number"
                required
                min="1"
                value={paymentAmount}
                onChange={(e) => setPaymentAmount(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPaymentModal(null)}
                className="rounded-lg px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Save Payment
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Log Payment Promise Modal */}
      {promiseModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleLogPromise}
            className="bg-white rounded-xl max-w-sm w-full p-6 space-y-4 shadow-xl"
          >
            <h3 className="font-bold text-slate-900">Log Payment Promise Date</h3>
            <p className="text-xs text-slate-500">{promiseModal.customer.business_name}</p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Promised Payment Date
              </label>
              <input
                type="date"
                required
                value={promiseDate}
                onChange={(e) => setPromiseDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPromiseModal(null)}
                className="rounded-lg px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Save Commitment
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
