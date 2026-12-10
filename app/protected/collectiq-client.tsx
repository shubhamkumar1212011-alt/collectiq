"use client";
import { parseSpokenBill, startVoiceDictation } from '@/lib/voice-parser';
import { getSavedRegion, formatWhatsAppDigits } from '@/lib/region';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { downloadWorkbookUniversal } from '@/lib/export-xlsx';
import { createClient } from '@/lib/supabase/client';
import { generateUpiLink } from '@/lib/upi';
import {
  saveBusinessUpi,
  recordFieldCollection,
  checkPartyReliability,
} from '@/app/actions/collections';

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
  initialUpiId?: string; // <-- Make sure this line is here
  initialCustomers: Customer[];
  initialInvoices: Invoice[];
  initialPromises: PaymentPromise[];
  initialFollowUps: FollowUp[];
  onWorkspaceSync?: (data: { customers: Customer[]; invoices: Invoice[] }) => void;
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

type AgingBucket = 'ALL' | 'CURRENT' | '1_15' | '16_30' | '30_PLUS';

const compressImageFile = (file: File): Promise<File> =>
  new Promise((resolve) => {
    if (!file.type.startsWith('image/') || file.size < 450 * 1024) {
      resolve(file);
      return;
    }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 1400;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file);
            return;
          }
          resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }));
        },
        'image/jpeg',
        0.82
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });

export default function CollectIQClient({
  userId,
  businessName,
  initialUpiId, // <-- Add this inside the curly braces { ... }
  initialCustomers,
  initialInvoices,
  initialPromises,
  initialFollowUps,
  onWorkspaceSync,
}: Props) {

  const supabase = useMemo(() => createClient(), []);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const billPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [scanningBillPhoto, setScanningBillPhoto] = useState(false);
  const [regionTick, setRegionTick] = useState(0);
  const currentReg = getSavedRegion();
  const handleSelectRegion = (code: "IN" | "ZM" | "INTL") => {
    localStorage.setItem("collectiq_region", code);
    window.dispatchEvent(new CustomEvent("collectiq:region-change", { detail: code }));
    setRegionTick((n) => n + 1);
  };
  useEffect(() => {
    const onRegion = () => setRegionTick((n) => n + 1);
    window.addEventListener("collectiq:region-change", onRegion);
    window.addEventListener("storage", onRegion);
    return () => {
      window.removeEventListener("collectiq:region-change", onRegion);
      window.removeEventListener("storage", onRegion);
    };
  }, []);

  const handleQuickBillPhotoScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setScanningBillPhoto(true);
    setStatusBanner("Scanning bill photo with AI...");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/scan-bill", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not read bill photo");
      const todayIso = new Date().toISOString().slice(0, 10);
      const entries = Array.isArray(data?.entries)
        ? data.entries.filter((e: any) => e && (e.partyName || e.party_name || Number(e.amount) > 0))
        : [];
      const dupEntries = entries.filter((e: any) => {
        const biz = String(e.partyName || e.party_name || "").trim().toLowerCase();
        const invNum = String(e.invoiceNumber || e.invoice_number || "").trim().toLowerCase();
        const amt = Number(e.amount) || 0;
        const due = /^\d{4}-\d{2}-\d{2}$/.test(String(e.dueDate || e.due_date || ""))
          ? String(e.dueDate || e.due_date)
          : todayIso;
        const cust = customers.find((c) => c.business_name.trim().toLowerCase() === biz);
        if (!cust) return false;
        return invoices.some(
          (inv) =>
            inv.customer_id === cust.id &&
            ((invNum && inv.invoice_number.trim().toLowerCase() === invNum) ||
              (Number(inv.amount) === amt && String(inv.due_date || "").slice(0, 10) === due))
        );
      });
      let freshEntries = entries;
      if (dupEntries.length > 0) {
        const addStill = window.confirm(
          `⚠️ ${dupEntries.length} scanned bill(s) already exist in Ledger.\n\nClick OK to ADD STILL, or Cancel to skip duplicate(s).`
        );
        if (!addStill) {
          freshEntries = entries.filter((e: any) => !dupEntries.includes(e));
          if (freshEntries.length === 0) return;
        }
      }
      if (freshEntries.length > 1) {
        setLedgerScanPreview(
          freshEntries.map((e: any, idx: number) => ({
            id: `lscan_${Date.now()}_${idx}`,
            businessName: String(e.partyName || e.party_name || `Party ${idx + 1}`).trim(),
            phone: String(e.phone || "").trim(),
            invoiceNumber: String(e.invoiceNumber || e.invoice_number || `BILL-${String(idx + 1).padStart(2, "0")}`).trim(),
            amount: String(Number(e.amount) || ""),
            dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(e.dueDate || e.due_date || ""))
              ? String(e.dueDate || e.due_date)
              : todayIso,
          }))
        );
        setStatusBanner(`${entries.length} bills scanned! Review & save all below.`);
      } else if (freshEntries.length === 1) {
        const first = freshEntries[0];
        setNewBill({
          businessName: String(first.partyName || first.party_name || "").trim(),
          contactName: String(first.partyName || first.party_name || "").trim(),
          phone: String(first.phone || "").trim(),
          invoiceNumber: String(first.invoiceNumber || first.invoice_number || "BILL-01").trim(),
          amount: String(Number(first.amount) || ""),
          dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(first.dueDate || first.due_date || ""))
            ? String(first.dueDate || first.due_date)
            : todayIso,
        });
        setAddBillModal(true);
        setStatusBanner("Bill photo scanned! Review details & save.");
      } else {
        setAddBillModal(true);
        setStatusBanner("Could not auto-detect entries. Please fill manually.");
      }
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Failed to scan bill photo");
    } finally {
      setScanningBillPhoto(false);
    }
  };

  const [currentBusinessName, setCurrentBusinessName] = useState(businessName);
  const [customers, setCustomers] = useState<Customer[]>(initialCustomers);
  const [invoices, setInvoices] = useState<Invoice[]>(initialInvoices);

  // Offline Backup Cache: auto-save latest ledger snapshot & restore when offline
  useEffect(() => {
    const cacheKey = `collectiq_backup_${userId}`;
    try {
      if (customers.length > 0 || invoices.length > 0) {
        localStorage.setItem(
          cacheKey,
          JSON.stringify({
          senderBusinessName: currentBusinessName,
          currency: getSavedRegion().currency,
          region: getSavedRegion().code,
          upiId: upiId,
            savedAt: new Date().toISOString(),
            customers,
            invoices,
          })
        );
      } else if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.customers) setCustomers(parsed.customers);
          if (parsed.invoices) setInvoices(parsed.invoices);
        }
      }
    } catch {}
    if (onWorkspaceSync) {
      onWorkspaceSync({ customers, invoices });
    }
  }, [userId, customers, invoices]);

  const [promises, setPromises] = useState<PaymentPromise[]>(initialPromises);
  const [followUps, setFollowUps] = useState<FollowUp[]>(initialFollowUps);
  const [upiId, setUpiId] = useState(initialUpiId || '');
  const [savingUpi, setSavingUpi] = useState(false);
    const [reliabilityMap, setReliabilityMap] = useState<
    Record<string, { status: string; label: string; loading?: boolean }>
  >({});


  const [searchQuery, setSearchQuery] = useState('');
  const [riskFilter, setRiskFilter] = useState<'ALL' | 'HIGH' | 'MEDIUM' | 'LOW'>('ALL');
  const [agingFilter, setAgingFilter] = useState<AgingBucket>('ALL');
  const [expandedCustomerId, setExpandedCustomerId] = useState<string | null>(null);

  const [importing, setImporting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [notifEnabled, setNotifEnabled] = useState(false);

  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [activeDraft, setActiveDraft] = useState<{
    customer: Customer;
    recommendation: string;
    whatsappMessage: string;
  } | null>(null);

  // Modals
  const [paymentModal, setPaymentModal] = useState<{ customer: Customer; invoice: Invoice } | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState<string>('UPI');
  const [paymentRef, setPaymentRef] = useState<string>('');
  const [lastReceipt, setLastReceipt] = useState<{
    partyName: string;
    contactName: string;
    phone: string;
    invoiceNumber: string;
    paidNow: number;
    remaining: number;
    currencySymbol: string;
    mode: string;
    refNote: string;
  } | null>(null);

  const [promiseModal, setPromiseModal] = useState<{ customer: Customer; invoice?: Invoice } | null>(null);
  const [promiseDate, setPromiseDate] = useState('');

  const [addBillModal, setAddBillModal] = useState(false);
  const [savingBulkScan, setSavingBulkScan] = useState(false);
  const [ledgerScanPreview, setLedgerScanPreview] = useState<Array<{
    id: string;
    businessName: string;
    phone: string;
    invoiceNumber: string;
    amount: string;
    dueDate: string;
  }>>([]);
  const [voiceModalListening, setVoiceModalListening] = useState(false);
  const [activeVoiceField, setActiveVoiceField] = useState<string | null>(null);
  const activeRecRef = React.useRef<any>(null);
  const [partyNotes, setPartyNotes] = useState<Record<string, string>>({});
  const [noteVoicePartyId, setNoteVoicePartyId] = useState<string | null>(null);
  const [openNotePartyIds, setOpenNotePartyIds] = useState<Record<string, boolean>>({});
  const togglePartyNoteBox = (customerId: string) => {
    setOpenNotePartyIds((prev) => ({ ...prev, [customerId]: !prev[customerId] }));
  };

  React.useEffect(() => {
    try {
      const saved = localStorage.getItem('collectiq_party_notes');
      if (saved) setPartyNotes(JSON.parse(saved));
    } catch {}
    return () => {
      if (activeRecRef.current) {
        try { activeRecRef.current.abort(); } catch {}
      }
    };
  }, []);

  const updatePartyNote = (customerId: string, val: string) => {
    setPartyNotes((prev) => {
      const next = { ...prev, [customerId]: val };
      try { localStorage.setItem('collectiq_party_notes', JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const speakPartyNote = (customerId: string) => {
    if (activeRecRef.current) {
      try { activeRecRef.current.abort(); } catch {}
      activeRecRef.current = null;
      if (noteVoicePartyId === customerId) {
        setNoteVoicePartyId(null);
        return;
      }
    }
    const SpeechRec =
      typeof window !== 'undefined'
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;
    if (!SpeechRec) return;
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    activeRecRef.current = rec;
    setNoteVoicePartyId(customerId);
    rec.onresult = (event: any) => { try { rec.stop(); rec.abort(); } catch {}
      const spoken = String(event.results?.[0]?.[0]?.transcript || '').trim();
      if (!spoken) return;
      const existing = partyNotes[customerId] || '';
      updatePartyNote(customerId, existing ? `${existing} • ${spoken}` : spoken);
    };
    rec.onerror = () => {
      setNoteVoicePartyId(null);
      activeRecRef.current = null;
    };
    rec.onend = () => {
      setNoteVoicePartyId(null);
      activeRecRef.current = null;
    };
    rec.start();
  };

  const speakIntoField = (
    field: 'businessName' | 'contactName' | 'phone' | 'invoiceNumber' | 'amount' | 'dueDate'
  ) => {
    const SpeechRec =
      typeof window !== 'undefined'
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;
    if (!SpeechRec) return;
    if (activeRecRef.current) {
      try { activeRecRef.current.abort(); } catch {}
      activeRecRef.current = null;
      if (activeVoiceField === field) {
        setActiveVoiceField(null);
        return;
      }
    }
    const recognition = new SpeechRec();
    activeRecRef.current = recognition;
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    setActiveVoiceField(field);
    recognition.onresult = (event: any) => { try { recognition.stop(); recognition.abort(); } catch {}
      const spoken = String(event.results?.[0]?.[0]?.transcript || '').trim();
      if (!spoken) return;
      setNewBill((prev) => {
        if (field === 'businessName') {
          return { ...prev, businessName: spoken.replace(/\b\w/g, (c) => c.toUpperCase()) };
        }
        if (field === 'contactName') {
          return { ...prev, contactName: spoken.replace(/\b\w/g, (c) => c.toUpperCase()) };
        }
        if (field === 'phone') {
          const digits = spoken.replace(/\D/g, '');
          return { ...prev, phone: digits || spoken };
        }
        if (field === 'invoiceNumber') {
          return { ...prev, invoiceNumber: spoken.toUpperCase().replace(/\s+/g, '-') };
        }
        if (field === 'amount') {
          const num = spoken.replace(/,/g, '').match(/\d+(\.\d+)?/);
          return { ...prev, amount: num ? num[0] : prev.amount };
        }
        if (field === 'dueDate') {
          const lower = spoken.toLowerCase();
          const d = new Date();
          if (lower.includes('tomorrow') || lower.includes('kal')) {
            d.setDate(d.getDate() + 1);
            return { ...prev, dueDate: d.toISOString().split('T')[0] };
          }
          if (lower.includes('today') || lower.includes('aaj')) {
            return { ...prev, dueDate: d.toISOString().split('T')[0] };
          }
          const parsed = new Date(spoken);
          if (!Number.isNaN(parsed.getTime())) {
            if (parsed.getFullYear() < 2020) parsed.setFullYear(new Date().getFullYear());
            return { ...prev, dueDate: parsed.toISOString().split('T')[0] };
          }
        }
        return prev;
      });
    };
    recognition.onerror = () => setActiveVoiceField(null);
    recognition.onend = () => { try { recognition.stop(); } catch {} setActiveVoiceField(null); activeRecRef.current = null; };
    recognition.start();
  };
  const [voiceModalHeard, setVoiceModalHeard] = useState("");
  const [dealerNotes, setDealerNotes] = useState<Record<string, string>>({});
  const [editingNotePartyId, setEditingNotePartyId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteVoiceListening, setNoteVoiceListening] = useState(false);
  const dealerNotesKey = `collectiq_dealer_notes_${userId || "default"}`;

  useEffect(() => {
    try {
      const raw = localStorage.getItem(dealerNotesKey);
      if (raw) setDealerNotes(JSON.parse(raw));
    } catch {}
  }, [dealerNotesKey]);

  const saveDealerNote = (partyId: string, text: string) => {
    const trimmed = text.trim();
    const next = { ...dealerNotes };
    if (trimmed) {
      next[partyId] = trimmed;
    } else {
      delete next[partyId];
    }
    setDealerNotes(next);
    try {
      localStorage.setItem(dealerNotesKey, JSON.stringify(next));
    } catch {}
    setEditingNotePartyId(null);
    setNoteDraft("");
  };

  const handleVoiceLedgerNewBill = () => {
    setVoiceModalListening(true);
    startVoiceDictation({
      onResult: (transcript) => {
        setVoiceModalHeard(transcript);
        const parsed = parseSpokenBill(transcript);
        setNewBill((prev) => ({
          ...prev,
          businessName: parsed.title || prev.businessName,
          amount: parsed.amount || prev.amount,
          dueDate: parsed.dueDate || prev.dueDate,
        }));
      },
      onEnd: () => setVoiceModalListening(false),
      onError: (msg) => {
        setVoiceModalListening(false);
        alert(msg);
      },
    });
  };

  const handleVoiceDealerNote = () => {
    setNoteVoiceListening(true);
    startVoiceDictation({
      onResult: (transcript) => {
        setNoteDraft((prev) => (prev ? `${prev} • ${transcript}` : transcript));
      },
      onEnd: () => setNoteVoiceListening(false),
      onError: (msg) => {
        setNoteVoiceListening(false);
        alert(msg);
      },
    });
  };
  const [newBill, setNewBill] = useState({
    businessName: '',
    contactName: '',
    phone: '',
    invoiceNumber: '',
    amount: '',
    dueDate: new Date().toISOString().slice(0, 10),
  });

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayStr = today.toISOString().slice(0, 10);

  // Aging Buckets Calculation across all open invoices
  const agingTotals = useMemo(() => {
    let current = 0;
    let d1to15 = 0;
    let d16to30 = 0;
    let d30plus = 0;

    for (const inv of invoices) {
      const bal = Number(inv.amount) - Number(inv.amount_paid || 0);
      if (bal <= 0) continue;
      const due = new Date(inv.due_date);
      due.setHours(0, 0, 0, 0);
      const diffDays = Math.floor((today.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));

      if (diffDays <= 0) current += bal;
      else if (diffDays <= 15) d1to15 += bal;
      else if (diffDays <= 30) d16to30 += bal;
      else d30plus += bal;
    }

    return { current, d1to15, d16to30, d30plus };
  }, [invoices]);

  const summaries = useMemo(() => {
    return customers
      .map((customer) => {
        const allCustInvoices = invoices.filter((inv) => inv.customer_id === customer.id);
        const openInvoices = allCustInvoices.filter(
          (inv) => Number(inv.amount) > Number(inv.amount_paid || 0)
        );
        const custPromises = promises.filter((p) => p.customer_id === customer.id);
        const custFollowUps = followUps.filter((f) => f.customer_id === customer.id);

        let totalOutstanding = 0;
        let overdueAmount = 0;
        let maxOverdueDays = 0;
        let overdueCount = 0;
        let oldestOpenInvoice: Invoice | null = null;

        for (const inv of openInvoices) {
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

        const promiseDueToday = custPromises.some(
          (p) => p.status === 'pending' && p.promised_date === todayStr && totalOutstanding > 0
        );

        const reasons: string[] = [];
        if (promiseDueToday) reasons.push('Promise due TODAY');
        if (missedPromises > 0) reasons.push(`${missedPromises} missed payment promise(s)`);
        if (maxOverdueDays > 0) reasons.push(`Bill overdue by ${maxOverdueDays} days`);
        if (overdueCount > 1) reasons.push(`${overdueCount} unpaid overdue invoices`);
        if (reasons.length === 0) reasons.push('No overdue invoices or missed commitments');

        let riskLevel: 'HIGH' | 'MEDIUM' | 'LOW' = 'LOW';
        let score = maxOverdueDays + missedPromises * 20 + (promiseDueToday ? 30 : 0);
        if (missedPromises > 0 || maxOverdueDays >= 15 || promiseDueToday) {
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

        const needsFollowUpToday =
          totalOutstanding > 0 && (overdueAmount > 0 || promiseDueToday || missedPromises > 0);

        return {
          customer,
          allCustInvoices,
          openInvoices,
          custPromises,
          totalOutstanding,
          overdueAmount,
          maxOverdueDays,
          missedPromises,
          promiseDueToday,
          needsFollowUpToday,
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
          s.customer.contact_name.toLowerCase().includes(searchQuery.toLowerCase()) || (s.customer.phone || '').includes(searchQuery.trim());
        const matchesRisk = riskFilter === 'ALL' || s.riskLevel === riskFilter;

        let matchesAging = true;
        if (agingFilter === 'CURRENT') matchesAging = s.totalOutstanding > 0 && s.maxOverdueDays <= 0;
        else if (agingFilter === '1_15') matchesAging = s.maxOverdueDays >= 1 && s.maxOverdueDays <= 15;
        else if (agingFilter === '16_30') matchesAging = s.maxOverdueDays >= 16 && s.maxOverdueDays <= 30;
        else if (agingFilter === '30_PLUS') matchesAging = s.maxOverdueDays > 30;

        return matchesQuery && matchesRisk && matchesAging;
      })
      .sort((a, b) => b.score - a.score || b.totalOutstanding - a.totalOutstanding);
  }, [customers, invoices, promises, followUps, searchQuery, riskFilter, agingFilter]);

  const kpis = useMemo(() => {
    const totalReceivables = summaries.reduce((acc, s) => acc + s.totalOutstanding, 0);
    const totalOverdue = summaries.reduce((acc, s) => acc + s.overdueAmount, 0);
    const highRiskCount = summaries.filter((s) => s.riskLevel === 'HIGH').length;
    const todayActionCount = summaries.filter((s) => s.needsFollowUpToday).length;
    return { totalReceivables, totalOverdue, highRiskCount, todayActionCount };
  }, [summaries]);

  // Browser 10:00 AM Reminder Check
  useEffect(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setNotifEnabled(Notification.permission === 'granted');
    }
    const checkTenAM = () => {
      const now = new Date();
      if (
        now.getHours() === 10 &&
        now.getMinutes() === 0 &&
        kpis.todayActionCount > 0 &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        new Notification('CollectIQ 10:00 AM Collection Reminder', {
          body: `You have ${kpis.todayActionCount} parties to message on WhatsApp today.`,
        });
      }
    };
    const timer = setInterval(checkTenAM, 60000);
    return () => clearInterval(timer);
  }, [kpis.todayActionCount]);

  const handleEnableBrowserNotif = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setStatusBanner('Browser notifications are not supported on this browser.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      setNotifEnabled(true);
      setStatusBanner('Daily 10:00 AM browser reminder enabled! You will also receive automatic daily email digests.');
      new Notification('CollectIQ Reminder Active', {
        body: `10:00 AM daily alerts are active. ${kpis.todayActionCount} party/parties need follow-up today.`,
      });
    }
  };

  const handleDownloadTemplate = async () => {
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
    await downloadWorkbookUniversal(wb, 'CollectIQ_Sample_Ledger.xlsx');
  };

  const handleExportLedger = async () => {
    if (invoices.length === 0) {
      setStatusBanner('No invoices available to export yet.');
      return;
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const todayMs = new Date(todayStr + 'T00:00:00Z').getTime();

    let sumTotal = 0;
    let sumPaid = 0;
    let sumBalance = 0;

    const exportRows: Record<string, string | number>[] = invoices.map((inv) => {
      const cust = customers.find((c) => c.id === inv.customer_id);
      const totalAmt = Number(inv.amount) || 0;
      const paidAmt = Number(inv.amount_paid || 0);
      const balance = Math.max(0, totalAmt - paidAmt);

      sumTotal += totalAmt;
      sumPaid += paidAmt;
      sumBalance += balance;

      const dueStr = (inv.due_date || '').slice(0, 10);
      const dueMs = dueStr ? new Date(dueStr + 'T00:00:00Z').getTime() : NaN;
      const diffDays = Number.isFinite(dueMs) ? Math.round((todayMs - dueMs) / 86400000) : 0;

      let computedStatus = 'Upcoming';
      let daysOverdue = 0;
      if (balance === 0) {
        computedStatus = 'Paid';
      } else if (dueStr && dueStr < todayStr) {
        computedStatus = 'Overdue';
        daysOverdue = Math.max(1, diffDays);
      } else if (dueStr && dueStr === todayStr) {
        computedStatus = 'Due Today';
      }

      const rawPhone = String(cust?.phone || '').trim();
      const formattedPhone = rawPhone
        ? (rawPhone.startsWith('+') ? rawPhone : (rawPhone.length === 12 && rawPhone.startsWith('91') ? `+${rawPhone}` : rawPhone))
        : '';

      return {
        'Business Name': cust?.business_name || '',
        'Contact Name': cust?.contact_name || '',
        'Phone': formattedPhone,
        'Invoice Number': String(inv.invoice_number || ''),
        'Total Amount': totalAmt,
        'Amount Paid': paidAmt,
        'Balance Due': balance,
        'Due Date': dueStr,
        'Days Overdue': daysOverdue,
        'Status': computedStatus,
      };
    });

    exportRows.push({
      'Business Name': `TOTAL (${invoices.length} Invoices)`,
      'Contact Name': '',
      'Phone': '',
      'Invoice Number': '',
      'Total Amount': sumTotal,
      'Amount Paid': sumPaid,
      'Balance Due': sumBalance,
      'Due Date': '',
      'Days Overdue': '',
      'Status': '',
    });

    const ws = XLSX.utils.json_to_sheet(exportRows);
    ws['!cols'] = [
      { wch: 30 },
      { wch: 26 },
      { wch: 16 },
      { wch: 16 },
      { wch: 14 },
      { wch: 14 },
      { wch: 14 },
      { wch: 13 },
      { wch: 13 },
      { wch: 13 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Receivables_Ledger');
    const dateTag = new Date().toISOString().slice(0, 10);
    await downloadWorkbookUniversal(wb, `CollectIQ_Ledger_${dateTag}.xlsx`);
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;  // Max 5 MB limit
  if (file.size > 5 * 1024 * 1024) {
        setStatusBanner('Import error: File size exceeds 5 MB limit. Please upload a smaller spreadsheet or PDF.');
  
    e.target.value = '';
    return;
  }

    setImporting(true);
    setStatusBanner(null);

      try {
      let rows: Record<string, unknown>[] = [];

      if (file.name.toLowerCase().endsWith('.pdf')) {
        setStatusBanner('Extracting invoices from PDF using AI... please wait a few seconds.');
        const compressed = await compressImageFile(file);
      const formData = new FormData();
      formData.append('file', compressed);
        const pdfRes = await fetch('/api/parse-ledger-pdf', {
          method: 'POST',
          body: formData,
        });
        const pdfJson = await pdfRes.json();
        if (!pdfRes.ok) {
          throw new Error(pdfJson.error || 'Failed to parse PDF ledger.');
        }
        rows = pdfJson.rows || [];
      } else {
        const buffer = await file.arrayBuffer();
        const workbook = (() => { const MAX_IMPORT_BYTES = 2 * 1024 * 1024; if (file && file.size > MAX_IMPORT_BYTES) throw new Error("Spreadsheet exceeds 2 MB safety limit"); return XLSX.read; })()(buffer, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        rows = XLSX.utils.sheet_to_json(sheet);
      }


      if (rows.length === 0) {



        setStatusBanner('The uploaded sheet appears to be empty.');



        setImporting(false);



        return;



      }



      if (rows.length > 2000) {



        setStatusBanner('Import error: Maximum 2,000 rows allowed per upload. Please split the file.');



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

             const bizName = String(
        getCol([
          'business',
          'party',
          "party's name",
          'ledger',
          'ledger name',
          'account name',
          'particulars',
          'customer',
          'client',
          'firm',
          'company',
          'buyer',
        ]) || ''
      ).trim();
      if (!bizName || bizName.toLowerCase() === 'grand total') continue;

      const contactName = String(
        getCol(['contact', 'person', 'owner', 'proprietor', 'name']) || bizName
      ).trim();

      const phone = normalizeIndianPhone(
        getCol(['phone', 'mobile', 'whatsapp', 'number', 'tel', 'contact no'])
      );

      const invNum = String(
        getCol([
          'invoice',
          'vch no',
          'voucher',
          'ref',
          'bill no',
          'bill',
          'doc no',
          'receipt',
        ]) || ''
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
        const resolvedInvNum = invNum || `LEDGER-${dueDate}-${Math.round(amount)}`;

        const normBiz = bizName.toLowerCase().replace(/\s+/g, ' ').trim();
        let cust: Customer | undefined = updatedCustomers.find((c) => {
          const sameName = c.business_name.toLowerCase().replace(/\s+/g, ' ').trim() === normBiz;
          if (!sameName) return false;
          if (c.phone && phone) return c.phone === phone;
          return true;
        });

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

        const existingInvIndex = updatedInvoices.findIndex(
          (inv) =>
            inv.customer_id === cust!.id &&
            inv.invoice_number.toLowerCase().trim() === resolvedInvNum.toLowerCase()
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
            lastDbError = `Error updating invoice "${resolvedInvNum}": ${patchErr.message}`;
          }
        } else {
          const { data: newInv, error: invErr } = await supabase
            .from('invoices')
            .insert({
              business_id: userId,
              customer_id: cust.id,
              invoice_number: resolvedInvNum,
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

  const handleSaveBulkScannedBills = async () => {
    const valid = ledgerScanPreview.filter(
      (r) => r.businessName.trim() && r.invoiceNumber.trim() && Number(r.amount) > 0
    );
    if (valid.length === 0) return;
    setSavingBulkScan(true);
    try {
      const updatedCustomers = [...customers];
      const addedInvoices: Invoice[] = [];
      let skippedDupes = 0;
      for (const row of valid) {
        const bizName = row.businessName.trim();
        let cust = updatedCustomers.find((c) => c.business_name.toLowerCase() === bizName.toLowerCase());
        if (!cust) {
          const { data: newCust, error: custErr } = await supabase
            .from("customers")
            .insert({
              business_id: userId,
              business_name: bizName,
              contact_name: bizName,
              phone: normalizeIndianPhone(row.phone),
            })
            .select()
            .single();
          if (custErr || !newCust) continue;
          cust = newCust as Customer;
          updatedCustomers.unshift(cust);
        }
        const isDupBulk = invoices.concat(addedInvoices).some(
          (inv) =>
            inv.customer_id === cust!.id &&
            (inv.invoice_number.trim().toLowerCase() === row.invoiceNumber.trim().toLowerCase() ||
              (Number(inv.amount) === Number(row.amount) && String(inv.due_date || "").slice(0, 10) === row.dueDate))
        );
        if (isDupBulk) {
          const addStill = window.confirm(
            `⚠️ ${row.invoiceNumber} (₹${row.amount}) for ${row.businessName} already exists.\n\nClick OK to ADD STILL, or Cancel to skip.`
          );
          if (!addStill) {
            skippedDupes++;
            continue;
          }
        }
        const { data: newInv, error: invErr } = await supabase
          .from("invoices")
          .insert({
            business_id: userId,
            customer_id: cust.id,
            invoice_number: row.invoiceNumber.trim(),
            amount: Number(row.amount),
            amount_paid: 0,
            due_date: row.dueDate || new Date().toISOString().slice(0, 10),
            status: "overdue",
          })
          .select()
          .single();
        if (!invErr && newInv) {
          addedInvoices.push(newInv as Invoice);
        }
      }
      setCustomers(updatedCustomers);
      if (addedInvoices.length > 0) {
        setInvoices([...invoices, ...addedInvoices]);
        setStatusBanner(
          skippedDupes > 0
            ? `Saved ${addedInvoices.length} bill(s) & skipped ${skippedDupes} duplicate(s)!`
            : `Saved ${addedInvoices.length} scanned bill(s) to Ledger!`
        );
      } else if (skippedDupes > 0) {
        setStatusBanner(`Skipped ${skippedDupes} duplicate bill(s) already in Ledger.`);
      }
      setLedgerScanPreview([]);
    } finally {
      setSavingBulkScan(false);
    }
  };

  const handleManualAddBill = async (e: React.FormEvent) => {
    e.preventDefault();
    const bizName = newBill.businessName.trim();
    const invNum = newBill.invoiceNumber.trim();
    const amt = Number(newBill.amount);
    if (!bizName || !invNum || amt <= 0) return;

    let cust = customers.find((c) => c.business_name.toLowerCase() === bizName.toLowerCase());
    if (cust) {
      const dupInv = invoices.some(
        (inv) =>
          inv.customer_id === cust!.id &&
          (inv.invoice_number.trim().toLowerCase() === invNum.toLowerCase() ||
            (Number(inv.amount) === amt && String(inv.due_date || "").slice(0, 10) === newBill.dueDate))
      );
      if (dupInv) {
        const addStill = window.confirm(
          `⚠️ Similar bill (${invNum} / ₹${amt}) for ${bizName} already exists in Ledger.\n\nClick OK to ADD STILL, or Cancel to skip.`
        );
        if (!addStill) {
          setAddBillModal(false);
          return;
        }
      }
    }
    if (!cust) {
      const { data: newCust, error: custErr } = await supabase
        .from('customers')
        .insert({
          business_id: userId,
          business_name: bizName,
          contact_name: newBill.contactName.trim() || bizName,
          phone: normalizeIndianPhone(newBill.phone),
        })
        .select()
        .single();

      if (custErr || !newCust) {
        setStatusBanner(`Error adding party: ${custErr?.message || 'Unknown error'}`);
        return;
      }
      cust = newCust as Customer;
      setCustomers([cust, ...customers]);
    }

    const { data: newInv, error: invErr } = await supabase
      .from('invoices')
      .insert({
        business_id: userId,
        customer_id: cust.id,
        invoice_number: invNum,
        amount: amt,
        amount_paid: 0,
        due_date: newBill.dueDate,
        status: 'overdue',
      })
      .select()
      .single();

    if (!invErr && newInv) {
      setInvoices([...invoices, newInv as Invoice]);
      setStatusBanner(`Added bill ${invNum} (${getSavedRegion().symbol}${amt.toLocaleString('en-IN')}) for ${bizName}.`);
      setAddBillModal(false);
      setNewBill({
        businessName: '',
        contactName: '',
        phone: '',
        invoiceNumber: '',
        amount: '',
        dueDate: new Date().toISOString().slice(0, 10),
      });
    } else if (invErr) {
      setStatusBanner(`Error adding bill: ${invErr.message}`);
    }
  };

  const handleGenerateAI = async (summary: (typeof summaries)[0]) => {
    setLoadingId(summary.customer.id);
    try {
      const res = await fetch('/api/generate-reminder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          senderBusinessName: currentBusinessName,
          currency: getSavedRegion().currency,
          region: getSavedRegion().code,
          upiId: upiId,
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
          whatsappMessage: upiId.trim() && !data.whatsappMessage?.includes("/pay?")
  ? `${data.whatsappMessage}\n\nPay ${getSavedRegion().symbol}${summary.totalOutstanding.toLocaleString('en-IN')} via UPI:\n${generateUpiLink({
      upiId: upiId.trim(),
      payeeName: currentBusinessName,
      amount: summary.totalOutstanding,
      invoiceNo: summary.openInvoices[0]?.invoice_number || 'LEDGER',
    })}`
  : data.whatsappMessage,

        });
      }
    } finally {
      setLoadingId(null);
    }
  };

  const handleSendReceipt = (
    customer: { business_name: string; contact_name?: string | null; phone?: string | null },
    invoice: { invoice_number: string; amount: number; amount_paid?: number | null }
  ) => {
    const paidAmt = Number(invoice.amount_paid || invoice.amount || 0).toLocaleString('en-IN');
    const name = customer.contact_name || customer.business_name;
    const msg = `Namaste ${name} ji, we have received ${getSavedRegion().symbol}${paidAmt} against Invoice *${invoice.invoice_number}* (${customer.business_name}). Balance due: ${getSavedRegion().symbol}0. Thank you for the timely payment! — ${currentBusinessName}`;
    const phoneDigits = (customer.phone || '').replace(/\D/g, '');
    const waUrl = phoneDigits
      ? `https://wa.me/${formatWhatsAppDigits(phoneDigits)}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  const handleShareStatement = (s: {
    customer: { business_name: string; contact_name?: string | null; phone?: string | null };
    invoices: any[];
    totalPending: number;
  }) => {
    const name = s.customer.contact_name || s.customer.business_name;
    const lines = s.invoices.slice(0, 12).map((inv: any) => {
      const bal = Math.max(0, Number(inv.amount) - Number(inv.amount_paid || 0));
      return `• ${inv.invoice_number}: ${getSavedRegion().symbol}${Number(inv.amount).toLocaleString('en-IN')} (${bal === 0 ? 'Paid' : `Due ${getSavedRegion().symbol}` + bal.toLocaleString('en-IN')})`;
    });
    const payPart = upiId && s.totalPending > 0
      ? `\n\nPay Pending ${getSavedRegion().symbol}${s.totalPending.toLocaleString('en-IN')} via UPI QR / ID:\nhttps://collect-i-q.vercel.app/pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(currentBusinessName)}&am=${encodeURIComponent(String(s.totalPending))}&tn=${encodeURIComponent(s.customer.business_name)}`
      : '';
    const msg = `*Account Statement — ${currentBusinessName}*\nParty: ${s.customer.business_name} (${name} ji)\n\n${lines.join('\n')}\n\n*Total Pending Balance: ${getSavedRegion().symbol}${s.totalPending.toLocaleString('en-IN')}*${payPart}\n\nThank you!`;
    const phoneDigits = (s.customer.phone || '').replace(/\D/g, '');
    const waUrl = phoneDigits
      ? `https://wa.me/${formatWhatsAppDigits(phoneDigits)}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  const handleRemoveParty = async (customerId: string, businessName: string) => {
    const confirmed =
      typeof window !== 'undefined'
        ? window.confirm(
            `Remove "${businessName}" and all their invoices/history permanently?`
          )
        : true;
    if (!confirmed) return;

    const nextCustomers = customers.filter((c) => c.id !== customerId);
    const nextInvoices = invoices.filter((inv) => inv.customer_id !== customerId);

    setCustomers(nextCustomers);
    setInvoices(nextInvoices);
    setPromises((prev) => prev.filter((p) => p.customer_id !== customerId));
    setFollowUps((prev) => prev.filter((fu) => fu.customer_id !== customerId));

    if (activeDraft?.customer.id === customerId) {
      setActiveDraft(null);
    }

    if (onWorkspaceSync) {
      onWorkspaceSync({ customers: nextCustomers, invoices: nextInvoices });
    }

    try {
      await Promise.all([
        supabase.from('promises').delete().eq('customer_id', customerId),
        supabase.from('follow_ups').delete().eq('customer_id', customerId),
        supabase.from('invoices').delete().eq('customer_id', customerId),
      ]);
      await supabase.from('customers').delete().eq('id', customerId);

    } catch {
      if (typeof window !== 'undefined') window.alert(`Removed ${businessName} locally, but cloud sync had an issue.`);
    }
  };

  const handleFormatFullStatement = (summary: (typeof summaries)[0]) => {
    const lines = summary.openInvoices.map((inv) => {
      const bal = Number(inv.amount) - Number(inv.amount_paid || 0);
      return `• ${inv.invoice_number} (Due ${inv.due_date}): ${getSavedRegion().symbol}${bal.toLocaleString('en-IN')}`;
    });
        const upiPayBlock = upiId.trim()
      ? `\n\nPay ${getSavedRegion().symbol}${summary.totalOutstanding.toLocaleString('en-IN')} via UPI ID *${upiId.trim()}* or scan QR here:\n${generateUpiLink({
          upiId: upiId.trim(),
          payeeName: currentBusinessName,
          amount: summary.totalOutstanding,
          invoiceNo: summary.openInvoices[0]?.invoice_number || 'LEDGER',
        })}`
      : '';

    const statementText = `Namaste ${summary.customer.contact_name} ji,\n\nPending invoice ledger for *${summary.customer.business_name}*:\n${lines.join('\n')}\n\n*Total Pending Balance: ${getSavedRegion().symbol}${summary.totalOutstanding.toLocaleString('en-IN')}*${upiPayBlock}\n\nKindly share the UTR/payment update at your earliest convenience. Thank you – ${currentBusinessName}`;

    setActiveDraft({
      customer: summary.customer,
      recommendation: `Itemized multi-bill statement across ${summary.openInvoices.length} open invoice(s).`,
      whatsappMessage: statementText,
    });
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
      const reg = getSavedRegion();
      const remBal = Math.max(0, Number(inv.amount) - (Number(inv.amount_paid || 0) + paidNow));
      setStatusBanner(
        `Recorded ${reg.symbol}${paidNow.toLocaleString()} payment for ${paymentModal.customer.business_name}.`
      );
      setLastReceipt({
        partyName: paymentModal.customer.business_name,
        contactName: paymentModal.customer.contact_name || paymentModal.customer.business_name,
        phone: paymentModal.customer.phone || '',
        invoiceNumber: inv.invoice_number,
        paidNow,
        remaining: remBal,
        currencySymbol: reg.symbol,
        mode: paymentMode,
        refNote: paymentRef.trim(),
      });
      if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(20);
      setPaymentRef('');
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
<div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
  <span className="font-semibold text-slate-700">Collection UPI ID:</span>
  <input
    type="text"
    placeholder="e.g. sharmaenterprises@okaxis"
    value={upiId}
    onChange={(e) => setUpiId(e.target.value)}
    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900"
  />
  <button
    type="button"
    disabled={savingUpi}
    onClick={async () => {
      setSavingUpi(true);
      try {
        await saveBusinessUpi(upiId, currentBusinessName);
        setStatusBanner('Business UPI ID saved! All WhatsApp reminders now include a 1-tap pay link.');
      } finally {
        setSavingUpi(false);
      }
    }}
    className="rounded-lg bg-slate-900 px-3 py-1 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
  >
    {savingUpi ? 'Saving...' : 'Save UPI'}
  </button>
  <span className="text-slate-500">
    Auto-embeds 1-tap UPI payment links inside every WhatsApp reminder.
  </span>
</div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleDownloadTemplate}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Sample Excel
          </button>

          <button
            onClick={handleExportLedger}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Export Report
          </button>

          <button
            onClick={() => setAddBillModal(true)}
            className="rounded-lg border border-slate-900 bg-white px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100"
          >
            + Add Bill
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.pdf"
            onChange={handleExcelUpload}
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
            className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
           {importing ? 'Importing...' : '+ Import Excel / PDF'}

          </button>

          <input
            ref={billPhotoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleQuickBillPhotoScan}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => billPhotoInputRef.current?.click()}
            disabled={scanningBillPhoto}
            className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
          >
            {scanningBillPhoto ? "Scanning Bill..." : "📷 Scan Bill Photo"}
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
        {/* Daily 10 AM Action Queue Strip */}
        <div className="rounded-xl bg-slate-900 text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400"></span>
            <p className="text-xs sm:text-sm">
              <strong>Today&apos;s Collection Queue (10:00 AM Digest):</strong>{' '}
              {kpis.todayActionCount > 0
                ? `${kpis.todayActionCount} party/parties require a WhatsApp follow-up today.`
                : 'All accounts are up to date for today!'}
            </p>
          </div>
          {!notifEnabled && (
            <button
              onClick={handleEnableBrowserNotif}
              className="rounded-lg bg-white/10 hover:bg-white/20 px-3 py-1.5 text-xs font-semibold text-white transition"
            >
              🔔 Enable 10 AM Browser Alert
            </button>
          )}
        </div>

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
              {currentReg.symbol}{kpis.totalReceivables.toLocaleString(currentReg.code === "IN" ? "en-IN" : "en-US")}
            </p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <p className="text-xs font-medium text-slate-500 uppercase">Overdue Balance</p>
            <p className="text-2xl font-bold text-rose-600 mt-1">
              {currentReg.symbol}{kpis.totalOverdue.toLocaleString(currentReg.code === "IN" ? "en-IN" : "en-US")}
            </p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <p className="text-xs font-medium text-slate-500 uppercase">High-Risk Accounts</p>
            <p className="text-2xl font-bold text-amber-600 mt-1">{kpis.highRiskCount}</p>
          </div>
        </div>

        {/* Aging Buckets Strip (Click to Filter) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { key: 'CURRENT' as const, label: 'Current (Not Due)', amt: agingTotals.current, color: 'text-emerald-700' },
            { key: '1_15' as const, label: '1–15 Days Overdue', amt: agingTotals.d1to15, color: 'text-amber-700' },
            { key: '16_30' as const, label: '16–30 Days Overdue', amt: agingTotals.d16to30, color: 'text-orange-700' },
            { key: '30_PLUS' as const, label: '30+ Days Critical', amt: agingTotals.d30plus, color: 'text-rose-700' },
          ].map((b) => {
            const active = agingFilter === b.key;
            return (
              <button
                key={b.key}
                onClick={() => setAgingFilter(active ? 'ALL' : b.key)}
                className={`text-left rounded-xl border p-3.5 transition ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <p className={`text-[11px] font-medium ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                  {b.label}
                </p>
                <p className={`text-base font-bold mt-0.5 ${active ? 'text-white' : b.color}`}>
                  {currentReg.symbol}{b.amt.toLocaleString(currentReg.code === "IN" ? "en-IN" : "en-US")}
                </p>
              </button>
            );
          })}
        </div>

        {lastReceipt && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="space-y-0.5">
            <p className="text-xs font-bold text-emerald-900">
              Official Payment Receipt Ready • {lastReceipt.partyName}
            </p>
            <p className="text-xs text-emerald-800">
              Received: <strong>{lastReceipt.currencySymbol}{lastReceipt.paidNow.toLocaleString()}</strong> • Remaining Balance: <strong>{lastReceipt.currencySymbol}{lastReceipt.remaining.toLocaleString()}</strong>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={`https://wa.me/${lastReceipt.phone ? formatWhatsAppDigits(lastReceipt.phone, getSavedRegion()) : ''}?text=${encodeURIComponent(
                `PAYMENT RECEIPT\nFrom: ${currentBusinessName}\nTo: ${lastReceipt.partyName}\nInvoice: ${lastReceipt.invoiceNumber}\nAmount Received: ${lastReceipt.currencySymbol}${lastReceipt.paidNow.toLocaleString()} (${lastReceipt.mode}${lastReceipt.refNote ? ` • Ref: ${lastReceipt.refNote}` : ''})\nRemaining Balance: ${lastReceipt.currencySymbol}${lastReceipt.remaining.toLocaleString()}\nDate: ${new Date().toLocaleDateString()}\nThank you for your business!`
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
            >
              Send Receipt on WhatsApp
            </a>
            <button
              type="button"
              onClick={() => setLastReceipt(null)}
              className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-800"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Search & Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            placeholder="Search party, contact, or phone..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full sm:w-72 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
          <div className="flex items-center gap-2 flex-wrap">
            {agingFilter !== 'ALL' && (
              <button
                onClick={() => setAgingFilter('ALL')}
                className="rounded-lg bg-amber-100 text-amber-900 px-3 py-1.5 text-xs font-semibold"
              >
                Clear Aging Filter ✕
              </button>
            )}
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
                No matching accounts yet. Click <strong>+ Import Excel / CSV</strong> or <strong>+ Add Bill</strong> above to add your distributor ledger.
              </div>
            ) : (
              summaries.map((s) => {
                const isExpanded = expandedCustomerId === s.customer.id;
                return (
                  <div key={s.customer.id} className="p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            onClick={() =>
                              setExpandedCustomerId(isExpanded ? null : s.customer.id)
                            }
                            className="font-semibold text-slate-900 hover:underline text-left flex items-center gap-1.5"
                          >
                            <span>{s.customer.business_name}</span>
                            <span className="text-xs text-slate-400">
                              ({s.openInvoices.length} bill{s.openInvoices.length === 1 ? '' : 's'}) {isExpanded ? '▲' : '▼'}
                            </span>
                          </button>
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

                        <div className="flex items-center gap-4 pt-1.5 flex-wrap">
                        {s.customer.phone && (
                          <a
                            href={`tel:${s.customer.phone}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            📞 Call {s.customer.phone}
                          </a>
                        )}
                          {s.oldestOpenInvoice && (
                            <>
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
                            </>
                          )}
                                {s.openInvoices.length > 0 && (
        <button
          onClick={() => handleFormatFullStatement(s)}
          className="text-xs font-medium text-indigo-600 hover:underline"
        >
          Send Full Statement
        </button>
      )}
                        <button
                          type="button"
                          onClick={() =>
                            handleRemoveParty(
                              s.customer.id,
                              s.customer.business_name
                            )
                          }
                          className="text-xs font-medium text-rose-600 hover:underline"
                        >
                          Remove Party
                        </button>

      {s.customer.phone && (() => {
        const rel = reliabilityMap[s.customer.id];
        if (!rel) {
          return (
            <button
              type="button"
              onClick={async () => {
                setReliabilityMap((prev) => ({
                  ...prev,
                  [s.customer.id]: { status: 'LOADING', label: 'Checking...', loading: true },
                }));
                const res = await checkPartyReliability(s.customer.phone!);
                setReliabilityMap((prev) => ({
                  ...prev,
                  [s.customer.id]: res,
                }));
              }}
              className="text-xs font-medium text-emerald-700 hover:underline"
            >
              Check Network Score
            </button>
          );
        }
        const badgeColor =
          rel.status === 'HIGH_RISK'
            ? 'bg-rose-100 text-rose-700'
            : rel.status === 'MODERATE'
            ? 'bg-amber-100 text-amber-800'
            : 'bg-emerald-100 text-emerald-700';
        return (
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${badgeColor}`}>
            {rel.label}
          </span>
        );
      })()}
  

                        </div>
                      <div className="mt-2.5 space-y-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => togglePartyNoteBox(s.customer.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                          >
                            <span>{openNotePartyIds[s.customer.id] ? '− Hide Note' : partyNotes[s.customer.id] ? '📝 Edit Note' : '+ Add Note'}</span>
                          </button>
                          {partyNotes[s.customer.id] && !openNotePartyIds[s.customer.id] ? (
                            <span className="text-xs text-slate-500 truncate max-w-[230px]">
                              {partyNotes[s.customer.id]}
                            </span>
                          ) : null}
                        </div>
                        {openNotePartyIds[s.customer.id] && (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              autoFocus
                              placeholder="Type or speak note for this party..."
                              value={partyNotes[s.customer.id] || ''}
                              onChange={(e) => updatePartyNote(s.customer.id, e.target.value)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => speakPartyNote(s.customer.id)}
                              title="Speak note"
                              className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                                noteVoicePartyId === s.customer.id
                                  ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                                  : 'border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200'
                              }`}
                            >
                              {noteVoicePartyId === s.customer.id ? 'Stop' : '🎤'}
                            </button>
                          </div>
                        )}
                      </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-4">
                        <div className="text-right">
                          <p className="font-bold text-slate-900">
                            {currentReg.symbol}{s.totalOutstanding.toLocaleString(currentReg.code === "IN" ? "en-IN" : "en-US")}
                          </p>
                          {s.overdueAmount > 0 && (
                            <p className="text-xs text-rose-600">
                              {currentReg.symbol}{s.overdueAmount.toLocaleString(currentReg.code === "IN" ? "en-IN" : "en-US")} overdue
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

                    {/* Expandable Multi-Invoice Drill-Down */}
                    {isExpanded && (
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-2">
                        <p className="text-[11px] font-semibold uppercase text-slate-500">
                          Invoice Breakdown ({s.allCustInvoices.length} total)
                        </p>
                        {s.allCustInvoices.map((inv) => {
                          const bal = Math.max(0, Number(inv.amount) - Number(inv.amount_paid || 0));
                          return (
                            <div
                              key={inv.id}
                              className="flex items-center justify-between text-xs bg-white rounded border border-slate-200 px-3 py-2"
                            >
                              <div>
                                <span className="font-semibold text-slate-800">{inv.invoice_number}</span>
                                <span className="text-slate-500 ml-2">Due: {inv.due_date}</span>
                              </div>
                              <div className="flex items-center gap-3">
                                <span className={bal === 0 ? 'text-emerald-600 font-semibold' : 'font-bold text-slate-900'}>
                                  {bal === 0 ? 'Paid' : `${getSavedRegion().symbol}${bal.toLocaleString('en-IN')} due`}
                                </span>
                          {bal === 0 && (
                            <button
                              type="button"
                              onClick={() => handleSendReceipt(s.customer, inv)}
                              className="rounded bg-emerald-50 border border-emerald-200 text-emerald-700 px-2 py-0.5 text-[11px] font-semibold hover:bg-emerald-100"
                            >
                              Send Receipt
                            </button>
                          )}
                                {bal > 0 && (
                                  <button
                                    onClick={() => {
                                      setPaymentModal({ customer: s.customer, invoice: inv });
                                      setPaymentAmount(String(bal));
                                    }}
                                    className="rounded bg-emerald-50 text-emerald-700 px-2 py-1 font-semibold hover:bg-emerald-100"
                                  >
                                    Settle
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Right-Hand AI Collection Assistant */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 h-fit space-y-4">
            <h2 className="font-semibold text-slate-900">AI Collection Assistant</h2>

            {!activeDraft ? (
              <p className="text-sm text-slate-500">
                Click <strong>AI Follow-up</strong> or <strong>Send Full Statement</strong> on any party to generate a grounded WhatsApp reminder.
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
                    rows={7}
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

      {/* Multi-Bill Scanned Preview Modal */}
      {ledgerScanPreview.length > 0 && (
        <div
          className="fixed inset-0 z-[95] overflow-y-auto bg-black/50 flex items-center justify-center p-4"
          onClick={() => !savingBulkScan && setLedgerScanPreview([])}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 bg-white rounded-2xl max-w-lg w-full p-5 space-y-3.5 shadow-xl my-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-slate-900">
                  Scanned Bills Preview ({ledgerScanPreview.length} entries)
                </h3>
                <p className="text-xs text-slate-500">Review or edit details before saving all to Ledger</p>
              </div>
              <button
                type="button"
                disabled={savingBulkScan}
                onClick={() => setLedgerScanPreview([])}
                className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
            </div>
            <div className="max-h-[60vh] overflow-y-auto space-y-2.5 pr-1">
              {ledgerScanPreview.map((row, idx) => (
                <div key={row.id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={row.businessName}
                      onChange={(e) =>
                        setLedgerScanPreview((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, businessName: e.target.value } : r))
                        )
                      }
                      placeholder="Party / Business Name"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setLedgerScanPreview((prev) => prev.filter((_, i) => i !== idx))}
                      className="shrink-0 rounded-lg border border-rose-200 bg-white px-2 py-1 text-xs font-bold text-rose-600"
                      title="Remove"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <input
                      type="number"
                      value={row.amount}
                      onChange={(e) =>
                        setLedgerScanPreview((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r))
                        )
                      }
                      placeholder="Amount"
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                    />
                    <input
                      type="text"
                      value={row.invoiceNumber}
                      onChange={(e) =>
                        setLedgerScanPreview((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, invoiceNumber: e.target.value } : r))
                        )
                      }
                      placeholder="Inv #"
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                    />
                    <input
                      type="date"
                      value={row.dueDate}
                      onChange={(e) =>
                        setLedgerScanPreview((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, dueDate: e.target.value } : r))
                        )
                      }
                      className="rounded-lg border border-slate-300 bg-white px-1.5 py-1 text-[11px] text-slate-900"
                    />
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              disabled={savingBulkScan}
              onClick={handleSaveBulkScannedBills}
              className="w-full rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {savingBulkScan ? "Saving all bills..." : `Save All ${ledgerScanPreview.length} Bills to Ledger`}
            </button>
          </div>
        </div>
      )}

      {/* Manual Add Bill Modal */}
      {addBillModal && (
        <div
          className="fixed inset-0 z-[90] overflow-y-auto bg-black/50 flex items-center justify-center p-4"
          onClick={() => setAddBillModal(false)}
        >
          <form
            onSubmit={handleManualAddBill}
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 bg-white rounded-xl max-w-md w-full p-6 space-y-3.5 shadow-xl my-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-slate-900">Add Single Invoice / Party</h3>
              
            </div>
            {voiceModalHeard && (
              <p className="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] text-emerald-800">
                🎤 Heard: &ldquo;{voiceModalHeard}&rdquo;
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Business / Party Name *</label>
                <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  required
                  value={newBill.businessName}
                  onChange={(e) => setNewBill({ ...newBill, businessName: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={() => speakIntoField('businessName')}
                  title="Speak to fill"
                  className={`shrink-0 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                    activeVoiceField === 'businessName'
                      ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {activeVoiceField === 'businessName' ? '...' : '🎤'}
                </button>
              </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Contact Person</label>
                <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newBill.contactName}
                  onChange={(e) => setNewBill({ ...newBill, contactName: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={() => speakIntoField('contactName')}
                  title="Speak to fill"
                  className={`shrink-0 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                    activeVoiceField === 'contactName'
                      ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {activeVoiceField === 'contactName' ? '...' : '🎤'}
                </button>
              </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">WhatsApp Phone</label>
                <div className="flex items-center gap-1.5">
                <input
                  type="tel"
                  placeholder="9876543210"
                  value={newBill.phone}
                  onChange={(e) => setNewBill({ ...newBill, phone: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={() => speakIntoField('phone')}
                  title="Speak to fill"
                  className={`shrink-0 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                    activeVoiceField === 'phone'
                      ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {activeVoiceField === 'phone' ? '...' : '🎤'}
                </button>
              </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Number *</label>
                <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  required
                  placeholder="INV-2026-501"
                  value={newBill.invoiceNumber}
                  onChange={(e) => setNewBill({ ...newBill, invoiceNumber: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={() => speakIntoField('invoiceNumber')}
                  title="Speak to fill"
                  className={`shrink-0 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                    activeVoiceField === 'invoiceNumber'
                      ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {activeVoiceField === 'invoiceNumber' ? '...' : '🎤'}
                </button>
              </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Bill Amount ({currentReg.symbol.trim()}) *</label>
                <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  required
                  min="1"
                  value={newBill.amount}
                  onChange={(e) => setNewBill({ ...newBill, amount: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={() => speakIntoField('amount')}
                  title="Speak to fill"
                  className={`shrink-0 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                    activeVoiceField === 'amount'
                      ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {activeVoiceField === 'amount' ? '...' : '🎤'}
                </button>
              </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Due Date *</label>
                <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  required
                  value={newBill.dueDate}
                  onChange={(e) => setNewBill({ ...newBill, dueDate: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={() => speakIntoField('dueDate')}
                  title="Speak to fill"
                  className={`shrink-0 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                    activeVoiceField === 'dueDate'
                      ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {activeVoiceField === 'dueDate' ? '...' : '🎤'}
                </button>
              </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAddBillModal(false)}
                className="rounded-lg px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Save Invoice
              </button>
            </div>
          </form>
        </div>
      )}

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
                Amount Received ({getSavedRegion().symbol})
              </label>
              <input
                type="number"
                required
                min="1"
                value={paymentAmount}
                onChange={(e) => setPaymentAmount(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Mode</label>
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-800"
                >
                  <option value="UPI">UPI</option>
                  <option value="Mobile Money">Mobile Money</option>
                  <option value="Cash">Cash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">UTR / Ref (Optional)</label>
                <input
                  type="text"
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  placeholder="e.g. UTR / Txn ID"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
            </div>
            <div className="hidden">
              <input value={paymentAmount} readOnly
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
