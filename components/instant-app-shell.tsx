"use client";
import { enqueueOfflineBillScan, flushOfflineScanQueue } from '@/lib/offline-scan-queue';
import Link from "next/link";
import { REGIONS, RegionCode, getSavedRegion, formatMoney, formatWhatsAppDigits } from '@/lib/region';
import { parseSpokenBill, startVoiceDictation } from '@/lib/voice-parser';
import { PLAN_PRICING, getTrialStatus } from '@/lib/plan';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { App as CapApp } from '@capacitor/app';
import { createClient } from '@/lib/supabase/client';
import CollectIQClient from '@/app/protected/collectiq-client';
import InventoryPanel from '@/components/inventory-panel';
import {
  DEFAULT_CRITERIA,
  RiskCriteria,
  ThemeMode,
  classifyInvoiceRisk,
  parseLocalDate,
  formatLocalDateInput,
  loadRiskCriteria,
  saveRiskCriteria,
} from '@/lib/risk-settings';

type TabKey = 'overview' | 'ledger' | 'mybills' | 'inventory' | 'team' | 'profile';
type WorkspaceRole = 'owner' | 'accountant' | 'collector';

interface Props {
  userId: string;
  userEmail: string;
}

const ROLE_PILL: Record<string, { label: string; cls: string }> = {
  owner: { label: 'OWNER', cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-400/40' },
  accountant: { label: 'ACCOUNTANT', cls: 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-400/40' },
  collector: { label: 'COLLECTOR', cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-400/40' },
};

export function InstantAppShell({ userId, userEmail }: Props) {
  const supabase = useMemo(() => createClient(), []);
  const pathname = usePathname();

  const getInitialTab = (): TabKey => {
    if (pathname?.endsWith('/ledger')) return 'ledger';
    if (pathname?.endsWith('/team')) return 'team';
    if (pathname?.endsWith('/profile')) return 'profile';
    return 'overview';
  };

  const [tab, setTab] = useState<TabKey>(getInitialTab);
  const [syncing, setSyncing] = useState(true);
  const [isOffline, setIsOffline] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [exitToast, setExitToast] = useState(false);
  const lastBackPressRef = useRef<number>(0);
  const tabRef = useRef<TabKey>(tab);
  tabRef.current = tab;
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('collectiq_utr_claims') || '[]');
      if (Array.isArray(saved)) setUtrClaims(saved);
    } catch {}
    if (!syncing && !isOffline) {
      setLastSyncedAt(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }));
    }
  }, [syncing, isOffline]);

  // Risk Criteria & Theme Settings
  const [criteria, setCriteria] = useState<RiskCriteria>(DEFAULT_CRITERIA);
  const [criteriaModalOpen, setCriteriaModalOpen] = useState(false);
  const [themeModalOpen, setThemeModalOpen] = useState(false);
  const [firmModalOpen, setFirmModalOpen] = useState(false);
  const [riskFilter, setRiskFilter] = useState<'all' | 'low' | 'medium' | 'high'>('all');

  // Workspace & Owner Profile State
  const [businessId, setBusinessId] = useState<string>(userId);
  const [role, setRole] = useState<WorkspaceRole>('owner');
  const [bizName, setBizName] = useState<string>(userEmail.split('@')[0] || 'My Business');
  const [ownerName, setOwnerName] = useState<string>('');
  const [bizPhone, setBizPhone] = useState<string>('');
  const [gstin, setGstin] = useState<string>('');
  const [upiId, setUpiId] = useState<string>('');
  const [ownerPhoto, setOwnerPhoto] = useState<string>('');

  const [customers, setCustomers] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [promises, setPromises] = useState<any[]>([]);

  // Dedicated "My Bills" (Payables & Personal/Business Expenses) State
  interface MyBillItem {
    id: string;
    title: string;
    category: string;
    amount: number;
    paidAmount: number;
    dueDate: string;
    vendorUpi?: string;
    notes?: string;
    settledAt?: string;
    createdAt: string;
  }
  const myBillsStorageKey = `collectiq_my_bills_${userId || "default"}`;
  const [myBills, setMyBills] = useState<MyBillItem[]>([]);
  const [myBillTitle, setMyBillTitle] = useState("");
  const [myBillCategory, setMyBillCategory] = useState("Vendor / Stock");
  const [myBillVoiceField, setMyBillVoiceField] = useState<string | null>(null);
  const myBillRecRef = useRef<any>(null);

  const speakMyBillField = (field: 'title' | 'amount' | 'dueDate' | 'upi' | 'notes') => {
    if (myBillRecRef.current) {
      try { myBillRecRef.current.abort(); } catch {}
      myBillRecRef.current = null;
      if (myBillVoiceField === field) {
        setMyBillVoiceField(null);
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
    myBillRecRef.current = rec;
    setMyBillVoiceField(field);
    rec.onresult = (event: any) => {
      const spoken = String(event.results?.[0]?.[0]?.transcript || '').trim();
      if (!spoken) return;
      if (field === 'title') setMyBillTitle(spoken.replace(/\b\w/g, (c) => c.toUpperCase()));
      if (field === 'amount') {
        const m = spoken.replace(/,/g, '').match(/\d+(\.\d+)?/);
        if (m) setMyBillAmount(m[0]);
      }
      if (field === 'dueDate') {
        const lower = spoken.toLowerCase();
        const d = new Date();
        if (lower.includes('tomorrow') || lower.includes('kal')) {
          d.setDate(d.getDate() + 1);
          setMyBillDueDate(d.toISOString().split('T')[0]);
        } else if (lower.includes('today') || lower.includes('aaj')) {
          setMyBillDueDate(d.toISOString().split('T')[0]);
        } else {
          const parsed = new Date(spoken);
          if (!Number.isNaN(parsed.getTime())) {
            if (parsed.getFullYear() < 2020) parsed.setFullYear(new Date().getFullYear());
            setMyBillDueDate(parsed.toISOString().split('T')[0]);
          }
        }
      }
      if (field === 'upi') setMyBillUpi(spoken.toLowerCase().replace(/\s+/g, '').replace(/at/g, '@'));
      if (field === 'notes') setMyBillNotes(spoken);
    };
    rec.onerror = () => {
      setMyBillVoiceField(null);
      myBillRecRef.current = null;
    };
    rec.onend = () => {
      setMyBillVoiceField(null);
      myBillRecRef.current = null;
    };
    rec.start();
  };

  const [myBillAmount, setMyBillAmount] = useState("");
  const [myBillDueDate, setMyBillDueDate] = useState(() => formatLocalDateInput());
  const [myBillUpi, setMyBillUpi] = useState("");
  const [myBillNotes, setMyBillNotes] = useState("");
  const [myBillFilter, setMyBillFilter] = useState<"unpaid" | "settled" | "all">("unpaid");
  const [myBillScanning, setMyBillScanning] = useState(false);
  const [myBillListening, setMyBillListening] = useState<"bill" | "note" | null>(null);
  const [myBillVoiceHeard, setMyBillVoiceHeard] = useState("");
  const myBillScanRef = useRef<HTMLInputElement | null>(null);
  const [myBillScanPreview, setMyBillScanPreview] = useState<Array<{
    id: string;
    title: string;
    amount: string;
    dueDate: string;
    notes: string;
  }>>([]);
  const notifiedBillsRef = useRef<string>("");

  const syncMyBillsToCloud = async (items: MyBillItem[]) => {
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        await supabase.auth.updateUser({
          data: { collectiq_my_bills: items },
        });
      }
    } catch {}
  };

  useEffect(() => {
    let active = true;
    let localItems: MyBillItem[] = [];
    try {
      const raw = localStorage.getItem(myBillsStorageKey);
      if (raw) {
        localItems = JSON.parse(raw);
        setMyBills(localItems);
      }
    } catch {}

    (async () => {
      try {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();
        const cloudItems = Array.isArray(user?.user_metadata?.collectiq_my_bills)
          ? (user!.user_metadata.collectiq_my_bills as MyBillItem[])
          : null;
        if (!active || !user) return;
        if (cloudItems) {
          // Merge local + cloud without duplicates so neither APK nor Browser bills are ever lost
          const mergedMap = new Map<string, MyBillItem>();
          for (const item of [...cloudItems, ...localItems]) {
            const key = `${item.title.trim().toLowerCase()}_${String(item.notes || "").trim().toLowerCase()}_${Number(item.amount)}_${String(item.dueDate).slice(0, 10)}`;
            if (!mergedMap.has(key)) mergedMap.set(key, item);
          }
          const merged = Array.from(mergedMap.values());
          setMyBills(merged);
          try {
            localStorage.setItem(myBillsStorageKey, JSON.stringify(merged));
          } catch {}
          if (merged.length !== cloudItems.length) {
            await supabase.auth.updateUser({ data: { collectiq_my_bills: merged } });
          }
        } else if (localItems.length > 0) {
          await supabase.auth.updateUser({ data: { collectiq_my_bills: localItems } });
        }
      } catch {}
    })();
    return () => {
      active = false;
    };
  }, [myBillsStorageKey]);

  const persistMyBills = (next: MyBillItem[]) => {
    setMyBills(next);
    try {
      localStorage.setItem(myBillsStorageKey, JSON.stringify(next));
    } catch {}
    void syncMyBillsToCloud(next);
  };

  const myBillsSummary = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    let totalUnpaid = 0;
    let dueSoonOrOverdueAmt = 0;
    let dueSoonOrOverdueCount = 0;
    let settledTotal = 0;
    const alerts: Array<MyBillItem & { balance: number; diffDays: number }> = [];

    for (const b of myBills) {
      const bal = Math.max(0, Number(b.amount || 0) - Number(b.paidAmount || 0));
      if (bal <= 0) {
        settledTotal += Number(b.amount || 0);
        continue;
      }
      totalUnpaid += bal;
      const due = parseLocalDate(b.dueDate);
      const diffDays = due ? Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)) : 99;
      if (diffDays <= 2) {
        dueSoonOrOverdueAmt += bal;
        dueSoonOrOverdueCount += 1;
        alerts.push({ ...b, balance: bal, diffDays });
      }
    }
    return { totalUnpaid, dueSoonOrOverdueAmt, dueSoonOrOverdueCount, settledTotal, alerts };
  }, [myBills]);

  // Trigger browser notification for My Bills due today/overdue when permission is granted
  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    if (myBillsSummary.dueSoonOrOverdueCount === 0) return;
    const sig = `${formatLocalDateInput()}_${myBillsSummary.dueSoonOrOverdueCount}_${myBillsSummary.dueSoonOrOverdueAmt}`;
    if (notifiedBillsRef.current === sig) return;
    notifiedBillsRef.current = sig;
    try {
      new Notification("CollectIQ • My Bills Due Reminder", {
        body: `You have ${myBillsSummary.dueSoonOrOverdueCount} bill(s) due soon/overdue totaling ${formatMoney(myBillsSummary.dueSoonOrOverdueAmt, getSavedRegion())}.`,
      });
    } catch {}
  }, [myBillsSummary]);

  const handleAddMyBill = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(myBillAmount);
    if (!myBillTitle.trim() || !amt || amt <= 0) return;
    const item: MyBillItem = {
      id: `mb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: myBillTitle.trim(),
      category: myBillCategory,
      amount: amt,
      paidAmount: 0,
      dueDate: myBillDueDate || formatLocalDateInput(),
      vendorUpi: myBillUpi.trim() || undefined,
      notes: myBillNotes.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    const isDupSingle = myBills.some((b) => {
      const sameTitle = b.title.trim().toLowerCase() === item.title.toLowerCase();
      const sameNote = item.notes && b.notes && b.notes.trim().toLowerCase() === item.notes.toLowerCase();
      const sameExact = sameTitle && Number(b.amount) === Number(item.amount) && b.dueDate === item.dueDate;
      return (sameTitle && sameNote) || sameExact;
    });
    if (isDupSingle) {
      const addStill = window.confirm(
        `⚠️ Similar bill already exists: ${item.title} (${item.notes || "₹" + item.amount}).\n\nClick OK to ADD STILL, or Cancel to skip.`
      );
      if (!addStill) return;
    }
    persistMyBills([item, ...myBills]);
    setMyBillTitle("");
    setMyBillAmount("");
    setMyBillUpi("");
    setMyBillNotes("");
  };

  const handleSettleMyBill = (id: string, customPay?: number) => {
    const next = myBills.map((b) => {
      if (b.id !== id) return b;
      const bal = Math.max(0, b.amount - b.paidAmount);
      const payAmt = customPay !== undefined ? Math.min(bal, Math.max(0, customPay)) : bal;
      const newPaid = b.paidAmount + payAmt;
      const isSettled = newPaid >= b.amount;
      return {
        ...b,
        paidAmount: newPaid,
        settledAt: isSettled ? new Date().toISOString() : b.settledAt,
      };
    });
    persistMyBills(next);
  };

  const handleVoiceMyBill = (mode: "bill" | "note") => {
    setMyBillListening(mode);
    startVoiceDictation({
      onResult: (transcript) => {
        setMyBillVoiceHeard(transcript);
        if (mode === "note") {
          setMyBillNotes((prev) => (prev ? `${prev} • ${transcript}` : transcript));
        } else {
          const parsed = parseSpokenBill(transcript);
          if (parsed.title) setMyBillTitle(parsed.title);
          if (parsed.amount) setMyBillAmount(parsed.amount);
          if (parsed.dueDate) setMyBillDueDate(parsed.dueDate);
          if (parsed.category) setMyBillCategory(parsed.category);
        }
      },
      onEnd: () => setMyBillListening(null),
      onError: (msg) => {
        setMyBillListening(null);
        alert(msg);
      },
    });
  };

  const handleScanMyBillPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMyBillScanning(true);
    try {
      let uploadFile: File = file;
      if (file.type.startsWith("image/")) {
        try {
          const bmp = await createImageBitmap(file);
          const maxDim = 1280;
          const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(bmp.width * scale);
          canvas.height = Math.round(bmp.height * scale);
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
            const blob: Blob | null = await new Promise((resolve) =>
              canvas.toBlob((b) => resolve(b), "image/jpeg", 0.78)
            );
            if (blob) {
              uploadFile = new File([blob], "bill-scan.jpg", { type: "image/jpeg" });
            }
          }
          bmp.close();
        } catch {}
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        const count = await enqueueOfflineBillScan(uploadFile);
        alert(`📴 Offline mode: Bill saved to local queue (${count} pending). It will auto-scan when internet returns.`);
        return;
      }
      const fd = new FormData();
      fd.append("file", uploadFile);
      const res = await fetch("/api/scan-bill", { method: "POST", body: fd });
      const data = await res.json();
      const entries = Array.isArray(data?.entries)
        ? data.entries.filter((e: any) => e && (e.partyName || e.party_name || Number(e.amount) > 0))
        : [];
      const normalizeScanDate = (rawVal: unknown) => {
        const raw = String(rawVal || "").trim();
        if (!raw) return formatLocalDateInput();
        const dmy = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
        if (dmy) {
          const yr = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
          return `${yr}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
        }
        return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : formatLocalDateInput();
      };
      const freshEntries = entries.filter((e: any) => {
        const title = String(e.partyName || e.party_name || "").trim().toLowerCase();
        const inv = String(e.invoiceNumber || e.invoice_number || "").trim().toLowerCase();
        const amt = Number(e.amount) || 0;
        const due = normalizeScanDate(e.dueDate || e.due_date);
        return !myBills.some((b) => {
          const bTitle = b.title.trim().toLowerCase();
          const bInv = String(b.notes || "").replace(/^invs*#?s*/i, "").trim().toLowerCase();
          return (
            bTitle === title &&
            ((inv && bInv && bInv === inv) || (Number(b.amount) === amt && String(b.dueDate).slice(0, 10) === due))
          );
        });
      });
      if (entries.length > 0 && freshEntries.length === 0) {
        alert("All scanned bill(s) from this photo already exist in My Bills!");
        return;
      }
      if (freshEntries.length > 1) {
        setMyBillScanPreview(
          freshEntries.map((e: any, idx: number) => {
            const inv = String(e.invoiceNumber || e.invoice_number || "").trim();
            return {
              id: `scan_${Date.now()}_${idx}`,
              title: String(e.partyName || e.party_name || `Bill ${idx + 1}`).trim(),
              amount: String(Number(e.amount) || ""),
              dueDate: normalizeScanDate(e.dueDate || e.due_date),
              notes: inv ? `Inv #${inv}` : "",
            };
          })
        );
      } else if (freshEntries.length === 1) {
        const first = freshEntries[0];
        const pName = String(first.partyName || first.party_name || "").trim();
        const inv = String(first.invoiceNumber || first.invoice_number || "").trim();
        if (pName) setMyBillTitle(pName);
        if (first.amount) setMyBillAmount(String(first.amount));
        if (inv) setMyBillNotes((prev: string) => (prev ? prev : `Inv #${inv}`));
        setMyBillDueDate(normalizeScanDate(first.dueDate || first.due_date));
        setMyBillScanPreview([]);
      } else {
        alert(data?.error || "Could not auto-read bill details. Please enter manually.");
      }
    } catch {
      alert("Scan failed. Please enter bill details manually.");
    } finally {
      setMyBillScanning(false);
      e.target.value = "";
    }
  };
  const [followUps, setFollowUps] = useState<any[]>([]);
  const [members, setMembers] = useState<any[]>([]);
  const [dataVersion, setDataVersion] = useState<number>(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('Just now');
  const [regionCode, setRegionCode] = useState<RegionCode>('IN');
  const [csvStatus, setCsvStatus] = useState<string>('');
  const [photoScanStatus, setPhotoScanStatus] = useState<string>('');
  const [scannedDrafts, setScannedDrafts] = useState<Array<{ partyName: string; phone: string; invoiceNumber: string; amount: number; dueDate: string }>>([]);
  const [savingDrafts, setSavingDrafts] = useState<boolean>(false);
  const [legalNoticeText, setLegalNoticeText] = useState<string>('');
  const [isOnline, setIsOnline] = useState<boolean>(true);
  useEffect(() => {
    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
    const goOn = () => {
      setIsOnline(true);
      flushOfflineScanQueue().then((entries) => {
        if (entries.length > 0) {
          alert(`✅ Back online! Synced ${entries.length} queued offline bill(s).`);
        }
      });
    };
    const goOff = () => setIsOnline(false);
    window.addEventListener('online', goOn);
    window.addEventListener('offline', goOff);
    return () => {
      window.removeEventListener('online', goOn);
      window.removeEventListener('offline', goOff);
    };
  }, []);
  const [nextPromiseDate, setNextPromiseDate] = useState<string>('');
  useEffect(() => {
    setRegionCode(getSavedRegion().code);
  }, []);
  const activeRegion = REGIONS[regionCode] || REGIONS.IN;
  const [utrClaims, setUtrClaims] = useState<any[]>([]);

  // Team Form State
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState<'accountant' | 'collector'>('accountant');
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamMsg, setTeamMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Profile Form State
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Load saved local owner photo & extra profile meta
  useEffect(() => {
    setCriteria(loadRiskCriteria());
    try {
      const savedMeta = localStorage.getItem(`collectiq_owner_meta_${userId}`);
      if (savedMeta) {
        const m = JSON.parse(savedMeta);
        if (m.ownerPhoto) setOwnerPhoto(m.ownerPhoto);
        if (m.gstin) setGstin(m.gstin);
      }
    } catch {}
  }, [userId]);

  // Detect Android Soft Keyboard open/close to prevent WebView jump & bottom-bar overlap
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const initialH = window.innerHeight;

    const onResize = () => {
      const activeTag = document.activeElement?.tagName;
      const isInputFocused = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
      if (isInputFocused && window.innerHeight < initialH - 120) {
        setKeyboardOpen(true);
      } else if (!isInputFocused || window.innerHeight >= initialH - 80) {
        setKeyboardOpen(false);
      }
    };

    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) {
        setKeyboardOpen(true);
      }
    };

    const onFocusOut = () => {
      setTimeout(() => {
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA' && activeTag !== 'SELECT') {
          setKeyboardOpen(false);
        }
      }, 120);
    };

    window.addEventListener('resize', onResize);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  // Apply Theme Class (`cq-dark`)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const root = document.documentElement;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const shouldDark =
        criteria.theme === 'dark' || (criteria.theme === 'system' && mq.matches);
      if (shouldDark) {
        root.classList.add('cq-dark', 'dark');
      } else {
        root.classList.remove('cq-dark', 'dark');
      }
    };

    applyTheme();
    mq.addEventListener('change', applyTheme);
    return () => mq.removeEventListener('change', applyTheme);
  }, [criteria.theme]);

  const updateCriteria = (patch: Partial<RiskCriteria>) => {
    setCriteria((prev) => {
      const updated = { ...prev, ...patch };
      saveRiskCriteria(updated);
      return updated;
    });
  };

  // Hydrate from localStorage immediately on mount + fetch live data in background
  useEffect(() => {
    const cacheKey = `collectiq_fast_v2_${userId}`;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const c = JSON.parse(raw);
        if (c.businessId) setBusinessId(c.businessId);
        if (c.role) setRole(c.role);
        if (c.bizName) setBizName(c.bizName);
        if (c.ownerName) setOwnerName(c.ownerName);
        if (c.bizPhone) setBizPhone(c.bizPhone);
        if (c.upiId) setUpiId(c.upiId);
        if (Array.isArray(c.customers)) setCustomers(c.customers);
        if (Array.isArray(c.invoices)) setInvoices(c.invoices);
        if (Array.isArray(c.promises)) setPromises(c.promises);
        if (Array.isArray(c.followUps)) setFollowUps(c.followUps);
        if (Array.isArray(c.members)) setMembers(c.members);
        setDataVersion((v) => v + 1);
      }
    } catch {}

    let cancelled = false;

    async function loadLiveWorkspace() {
      try {
        const { data: memberships } = await supabase
          .from('business_members')
          .select('*')
          .or(`user_id.eq.${userId},invited_email.eq.${userEmail}`)
          .neq('status', 'revoked')
          .order('created_at', { ascending: true });

        let activeMember = memberships?.[0];

        if (activeMember && (!activeMember.user_id || activeMember.status === 'invited')) {
          const { data: activated } = await supabase
            .from('business_members')
            .update({ user_id: userId, status: 'active' })
            .eq('id', activeMember.id)
            .select()
            .single();
          if (activated) activeMember = activated;
        }

        const resolvedBizId = activeMember?.business_id || userId;
        const resolvedRole: WorkspaceRole = (activeMember?.role as WorkspaceRole) || 'owner';

        if (!activeMember) {
          const defaultName = userEmail.split('@')[0] || 'My Business';
          await supabase
            .from('businesses')
            .upsert({ id: userId, business_name: defaultName }, { onConflict: 'id', ignoreDuplicates: true });
          await supabase.from('business_members').upsert(
            {
              business_id: userId,
              user_id: userId,
              invited_email: userEmail,
              staff_name: 'Owner',
              role: 'owner',
              status: 'active',
            },
            { onConflict: 'business_id,invited_email' }
          );
        }

        const [bizRes, custRes, invRes, promRes, fuRes, memRes] = await Promise.all([
          supabase.from('businesses').select('*').eq('id', resolvedBizId).maybeSingle(),
          supabase.from('customers').select('*').eq('business_id', resolvedBizId).order('created_at', { ascending: false }),
          supabase.from('invoices').select('*').eq('business_id', resolvedBizId).order('due_date', { ascending: true }),
          supabase.from('payment_promises').select('*').eq('business_id', resolvedBizId).order('promised_date', { ascending: false }),
          supabase.from('follow_ups').select('*').eq('business_id', resolvedBizId).order('sent_at', { ascending: false }),
          supabase.from('business_members').select('*').eq('business_id', resolvedBizId).order('created_at', { ascending: true }),
        ]);

        if (cancelled) return;

        const nextBizName = bizRes.data?.business_name || userEmail.split('@')[0] || 'My Business';
        const nextOwnerName = bizRes.data?.owner_name || '';
        const nextPhone = bizRes.data?.phone || '';
        const nextUpi = bizRes.data?.upi_id || '';
        if (custRes.error || invRes.error) {

          console.warn('Partial sync error, preserving existing local state:', custRes.error || invRes.error);

          return;

        }

        const nextCustomers = custRes.data || [];

        const nextInvoices = invRes.data || [];

        const nextPromises = promRes.error ? promises : (promRes.data || []);

        const nextFollowUps = fuRes.error ? followUps : (fuRes.data || []);

        const nextMembers = memRes.error ? members : (memRes.data || []);

        setBusinessId(resolvedBizId);
        setRole(resolvedRole);
        setBizName(nextBizName);
        setOwnerName(nextOwnerName);
        setBizPhone(nextPhone);
        setUpiId(nextUpi);
        setCustomers(nextCustomers);
        setInvoices(nextInvoices);
        setPromises(nextPromises);
        setFollowUps(nextFollowUps);
        setMembers(nextMembers);
        setDataVersion((v) => v + 1);

        try {
          localStorage.setItem(
            cacheKey,
            JSON.stringify({
              businessId: resolvedBizId,
              role: resolvedRole,
              bizName: nextBizName,
              ownerName: nextOwnerName,
              bizPhone: nextPhone,
              upiId: nextUpi,
              customers: nextCustomers,
              invoices: nextInvoices,
              promises: nextPromises,
              followUps: nextFollowUps,
              members: nextMembers,
            })
          );
        } catch {}
      } catch (err) {
        console.warn('Offline or background sync skipped:', err);
      } finally {
        if (!cancelled) setSyncing(false);
      }
    }

    loadLiveWorkspace();
    return () => {
      cancelled = true;
    };
  }, [supabase, userId, userEmail]);

  // Monitor Online/Offline status
  useEffect(() => {
    const updateStatus = () => setIsOffline(!navigator.onLine);
    updateStatus();
    window.addEventListener('online', updateStatus);
    window.addEventListener('offline', updateStatus);
    return () => {
      window.removeEventListener('online', updateStatus);
      window.removeEventListener('offline', updateStatus);
    };
  }, []);

  // WebView popstate back-button handling
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.history.replaceState({ tab: tabRef.current }, '', window.location.pathname);

    const onPopState = () => {
      if (firmModalOpen) {
        setFirmModalOpen(false);
        return;
      }
      if (tabRef.current !== 'overview') {
        setTab('overview');
        window.history.pushState({ tab: 'overview' }, '', '/protected');
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [firmModalOpen]);

  // 2-Step Native Android Hardware Back Button
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let listenerHandle: any;

    CapApp.addListener('backButton', () => {
      if (firmModalOpen) {
        setFirmModalOpen(false);
        return;
      }
      if (criteriaModalOpen) {
        setCriteriaModalOpen(false);
        return;
      }
      if (themeModalOpen) {
        setThemeModalOpen(false);
        return;
      }
      if (tabRef.current !== 'overview') {
        setTab('overview');
        if (typeof window !== 'undefined') {
          window.history.replaceState({ tab: 'overview' }, '', '/protected');
        }
        return;
      }

      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        CapApp.exitApp();
      } else {
        lastBackPressRef.current = now;
        setExitToast(true);
        setTimeout(() => setExitToast(false), 2000);
      }
    }).then((h) => {
      listenerHandle = h;
    });

    return () => {
      if (listenerHandle) listenerHandle.remove();
    };
  }, [firmModalOpen, criteriaModalOpen, themeModalOpen]);

  const switchTab = (next: TabKey, url: string) => {
    setTab(next);
    if (typeof window !== 'undefined' && window.location.pathname !== url) {
      window.history.pushState({ tab: next }, '', url);
    }
  };

  // Compress Owner Photo via Canvas so it loads instantly
  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      alert('Image must be under 5 MB.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const size = 240;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          const compressed = canvas.toDataURL('image/jpeg', 0.82);
          setOwnerPhoto(compressed);
          try {
            localStorage.setItem(
              `collectiq_owner_meta_${userId}`,
              JSON.stringify({ ownerPhoto: compressed, gstin })
            );
          } catch {}
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  // Segregate Invoices & Parties by User's Custom Risk Criteria
  const riskSummary = useMemo(() => {
    const getCustName = (c: any, inv?: any) => {
      if (c) {
        const direct = c.name || c.customer_name || c.party_name || c.company_name || c.full_name || c.business_name || c.title;
        if (direct && String(direct).trim()) return String(direct).trim();
        for (const [k, v] of Object.entries(c)) {
          if (typeof v === 'string' && v.trim() && !k.includes('id') && !k.includes('phone') && !k.includes('email') && !k.includes('created') && !k.includes('updated') && !v.includes('@')) {
            return v.trim();
          }
        }
      }
      if (inv) {
        const invName = inv.customer_name || inv.party_name || inv.client_name || inv.name;
        if (invName && String(invName).trim()) return String(invName).trim();
      }
      return 'Customer';
    };
    const custMap = new Map<string, any>();
    for (const c of customers) {
      if (c?.id) custMap.set(String(c.id), c);
      if (c?.customer_id) custMap.set(String(c.customer_id), c);
    }
    let totalOutstanding = 0;
    let lowAmt = 0;
    let medAmt = 0;
    let highAmt = 0;

    const bucketItems: Array<{
      id: string;
      invoiceNumber: string;
      customerName: string;
      customerPhone: string;
      balance: number;
      dueDate: string;
      daysOverdue: number;
      bucket: 'low' | 'medium' | 'high';
    }> = [];

    for (const inv of invoices) {
      const amt = Number(inv.amount || 0);
      const paid = Number(inv.amount_paid || 0);
      const bal = Math.max(0, amt - paid);
      if (inv.status === 'paid' || bal <= 0) continue;

      totalOutstanding += bal;
      const { bucket, daysOverdue } = classifyInvoiceRisk(inv.due_date, criteria);
      if (bucket === 'low') lowAmt += bal;
      else if (bucket === 'medium') medAmt += bal;
      else highAmt += bal;

      const cust = custMap.get(String(inv.customer_id || inv.party_id || inv.client_id || ''));
      bucketItems.push({
        id: inv.id,
        invoiceNumber: inv.invoice_number || 'INV',
        customerName: getCustName(cust, inv),
        customerPhone: cust?.phone || '',
        balance: bal,
        dueDate: inv.due_date || '',
        daysOverdue,
        bucket,
      });
    }

    bucketItems.sort((a, b) => b.daysOverdue - a.daysOverdue);

    return {
      totalOutstanding,
      lowAmt,
      medAmt,
      highAmt,
      lowCount: bucketItems.filter((i) => i.bucket === 'low').length,
      medCount: bucketItems.filter((i) => i.bucket === 'medium').length,
      highCount: bucketItems.filter((i) => i.bucket === 'high').length,
      items: bucketItems,
    };
  }, [invoices, customers, criteria]);

  // Add Accountant / Collector via /api/team (keyboard-friendly, zero scroll jump)
  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (role !== 'owner') return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setKeyboardOpen(false);
    setTeamLoading(true);
    setTeamMsg(null);

    try {
      const res = await fetch('/api/team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          staffName: staffName.trim(),
          email: staffEmail.trim(),
          role: staffRole,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not add team member');

      setMembers((prev) => {
        const filtered = prev.filter((m) => m.invited_email !== json.member.invited_email);
        return [...filtered, json.member];
      });
      setStaffName('');
      setStaffEmail('');
      setTeamMsg({
        type: 'ok',
        text: `Added ${json.member.staff_name} (${json.member.invited_email}) as ${json.member.role.toUpperCase()}!`,
      });
    } catch (err: any) {
      setTeamMsg({
        type: 'err',
        text: err?.message || 'Failed to add staff member.',
      });
    } finally {
      setTeamLoading(false);
    }
  };

  const handleRevokeStaff = async (memberId: string) => {
    if (role !== 'owner') return;
    try {
      const res = await fetch('/api/team', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberId, businessId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not revoke staff');

      setMembers((prev) =>
        prev.map((m) => (m.id === memberId ? { ...m, status: 'revoked' } : m))
      );
      setTeamMsg({ type: 'ok', text: 'Staff access revoked.' });
    } catch (err: any) {
      setTeamMsg({ type: 'err', text: err?.message || 'Revoke failed.' });
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (role !== 'owner') return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setKeyboardOpen(false);
    setProfileSaving(true);
    setProfileMsg(null);

    try {
      try {
        localStorage.setItem(
          `collectiq_owner_meta_${userId}`,
          JSON.stringify({ ownerPhoto, gstin })
        );
      } catch {}

      const res = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId,
          businessName: bizName.trim(),
          firmName: bizName.trim(),
          ownerName: ownerName.trim(),
          phone: bizPhone.trim(),
          upiId: upiId.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save profile');
      try {
        const cacheKey = `collectiq_shell_cache_v1_${userId}`;
        const prev = JSON.parse(localStorage.getItem(cacheKey) || '{}');
        localStorage.setItem(
          cacheKey,
          JSON.stringify({
            ...prev,
            businessId,
            bizName: bizName.trim(),
            ownerName: ownerName.trim(),
            bizPhone: bizPhone.trim(),
            upiId: upiId.trim(),
          })
        );
      } catch {}

      setDataVersion((v) => v + 1);
      setProfileMsg({ type: 'ok', text: 'Owner profile & verified UPI ID saved!' });
      setFirmModalOpen(false);
    } catch (err: any) {
      setProfileMsg({ type: 'err', text: err?.message || 'Could not save profile.' });
    } finally {
      setProfileSaving(false);
    }
  };

  // Manual JSON Backup Export
  const handleDownloadBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      firmName: bizName,
      ownerName,
      upiId,
      gstin,
      criteria,
      customers,
      invoices,
      promises,
    };
    const jsonStr = JSON.stringify(payload, null, 2);
    const filename = `CollectIQ-Backup-${new Date().toISOString().slice(0, 10)}.json`;
    const base64 = btoa(unescape(encodeURIComponent(jsonStr)));

    if (typeof window !== 'undefined' && (window as any).CollectIQAndroid?.saveAndShareBase64) {
      (window as any).CollectIQAndroid.saveAndShareBase64(base64, filename, 'application/json');
      return;
    }

    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const safeCsvCell = (val: any) => {
    const s = String(val ?? '').replace(/"/g, '""');
    return /^[=+\-@]/.test(s) ? `"'${s}"` : `"${s}"`;
  };

  // Export CSV Archive
  const handleExportCsv = async () => {
    const rows = [
      ['Party Name', 'Phone', 'Invoice No', 'Due Date', 'Days Overdue', 'Risk Category', 'Pending Amount'],
      ...riskSummary.items.map((item) => [
        safeCsvCell(item.customerName),
        safeCsvCell(item.customerPhone),
        safeCsvCell(item.invoiceNumber),
        item.dueDate,
        String(item.daysOverdue),
        item.bucket === 'low' ? 'Low Risk' : item.bucket === 'medium' ? 'Follow-Up' : 'High Risk',
        String(item.balance),
      ]),
    ];
    const csvStr = rows.map((r) => r.join(',')).join('\\n');
    const filename = `CollectIQ-Risk-Ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    const base64 = btoa(unescape(encodeURIComponent(csvStr)));

    if (typeof window !== 'undefined' && Capacitor.isNativePlatform()) {
      try {
        const saved = await Filesystem.writeFile({
          path: filename,
          data: csvStr,
          directory: Directory.Cache,
          encoding: Encoding.UTF8,
        });
        await Share.share({
          title: filename,
          url: saved.uri,
          dialogTitle: 'Export / Share Ledger Excel (CSV)',
        });
        return;
      } catch {
        if ((window as any).CollectIQAndroid?.saveAndShareBase64) {
          (window as any).CollectIQAndroid.saveAndShareBase64(base64, filename, 'text/csv');
          return;
        }
      }
    }

    const blob = new Blob([csvStr], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  // Export CA & Tally GST Audit Register
  const handleExportCaGstRegister = async () => {
    const salesRows = (riskSummary?.items || []).map((item: any) => {
      const total = Number(item.pendingAmount || item.amount || 0);
      const taxable = Number((total / 1.18).toFixed(2));
      const gst = Number((total - taxable).toFixed(2));
      return [
        "Sales / Receivable",
        safeCsvCell(item.dueDate || ""),
        safeCsvCell(item.invoiceNumber || ""),
        safeCsvCell(item.customerName || ""),
        safeCsvCell(item.customerPhone || ""),
        taxable,
        gst,
        total,
        0,
        total,
        safeCsvCell(item.riskCategory || "Verified"),
        safeCsvCell(""),
      ];
    });

    const purchaseRows = (myBills || []).map((bill: any) => {
      const total = Number(bill.amount || 0);
      const paid = Number(bill.paidAmount || 0);
      const taxable = Number((total / 1.18).toFixed(2));
      const gst = Number((total - taxable).toFixed(2));
      const flags = Array.isArray(bill.auditFlags) ? bill.auditFlags : [];
      const flagSummary = flags.map((f: any) => f.message).join(" | ");
      return [
        "Purchase / Expense",
        safeCsvCell(bill.dueDate || ""),
        safeCsvCell(bill.notes || bill.id || ""),
        safeCsvCell(bill.title || ""),
        safeCsvCell(""),
        taxable,
        gst,
        total,
        paid,
        Math.max(0, total - paid),
        flags.length > 0 ? `AUDIT ALERT (${flags.length})` : "CLEAN",
        safeCsvCell(flagSummary),
      ];
    });

    const rows = [
      [
        "Voucher Type",
        "Date",
        "Invoice / Ref No",
        "Party Name",
        "Phone",
        "Taxable Value",
        "Est. GST",
        "Gross Total",
        "Paid Amount",
        "Balance Due",
        "Audit Status",
        "Audit Flag Details",
      ],
      ...salesRows,
      ...purchaseRows,
    ];

    const csvContent = "\uFEFF" + rows.map((r) => r.join(",")).join("\n");
    const filename = `CollectIQ-CA-GST-Register-${new Date().toISOString().slice(0, 10)}.csv`;

    try {
      const base64Data = btoa(unescape(encodeURIComponent(csvContent)));
      if ((window as any).CollectIQAndroid?.saveAndShareBase64) {
        (window as any).CollectIQAndroid.saveAndShareBase64(base64Data, filename, "text/csv");
        return;
      }
      const saved = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
      });
      await Share.share({
        title: filename,
        url: saved.uri,
        dialogTitle: "Share CA & Tally GST Audit Register",
      });
      return;
    } catch {
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
  };

  // Share App
  const handleShareApp = async () => {
    const shareData = {
      title: 'CollectIQ — Smart Payment Recovery & Ledger',
      text: 'Track B2B receivables, classify high-risk overdue bills, and send 1-tap WhatsApp + UPI reminders with CollectIQ:',
      url: 'https://collect-i-q.vercel.app',
    };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
      } else {
        await navigator.clipboard.writeText(shareData.url);
        alert('App link copied: https://collect-i-q.vercel.app');
      }
    } catch {}
  };

  const badge = ROLE_PILL[role] || ROLE_PILL.owner;
  const themeLabel =
    criteria.theme === 'dark'
      ? 'Dark Mode'
      : criteria.theme === 'light'
      ? 'Light Mode'
      : 'System Default, using System colors';

  const visibleRiskItems =
    riskFilter === 'all'
      ? riskSummary.items
      : riskSummary.items.filter((i) => i.bucket === riskFilter);

  const initials = (ownerName || bizName || 'U').trim().charAt(0).toUpperCase();

  return (
    <div className="min-h-screen bg-[#F6F8FB] pb-28 transition-colors">
      {/* TOP BAR: 3-Line Menu Button (Left) -> Opens Edit Profile Sheet | Collect (White/Dark) + IQ (Blue) | Role Pill */}
      <header className="cq-main-header sticky top-0 z-30 border-b border-emerald-900/15 bg-white/95 backdrop-blur-md shadow-xs pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3 min-w-0">
            {/* 3-Line Hamburger Icon on Upper-Left -> Opens Owner Profile Drawer */}
            <button
              type="button"
              onClick={() => setFirmModalOpen(true)}
              aria-label="Open Owner Profile Menu"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-100/80 text-slate-900 active:scale-95 transition"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>

            <div className="min-w-0">
              <div className="flex items-baseline leading-none">
                <span className="text-xl font-black tracking-tight text-slate-900">
                  Collect
                </span>
                <span className="text-xl font-black tracking-tight text-sky-500">
                  IQ
                </span>
              </div>
              <p className="mt-1 text-[11px] font-medium text-slate-500 truncate">
                {bizName} {syncing ? '· Syncing...' : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isOffline && (
              <span className="rounded-full bg-amber-500/15 border border-amber-400/40 px-2 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-300">
                OFFLINE
              </span>
            )}
            <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold tracking-wider ${badge.cls}`}>
              {badge.label}
            </span>
          </div>
        </div>
      </header>

      {/* TAB 1: HOME (OVERVIEW WITH SEGREGATED RISK BUCKETS) */}
      {tab === 'overview' && (
        <main className="mx-auto max-w-5xl px-4 py-5 space-y-5">
          {!isOnline && (
            <div className="rounded-xl bg-amber-600 text-white text-center text-xs font-bold py-2 px-4 shadow">
              Offline Mode — Reconnect to mobile data or Wi-Fi to sync payments &amp; AI scans
            </div>
          )}
          {/* Live Cloud Sync & Offline Protection Bar */}
          <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-3.5 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full ${isOffline ? 'bg-amber-500 animate-pulse' : syncing ? 'bg-indigo-500 animate-pulse' : 'bg-emerald-500'}`} />
              <span className="font-semibold text-slate-800">
                {isOffline ? 'Offline Mode — Changes queued locally' : syncing ? 'Syncing ledger...' : `Cloud Synced • ${lastSyncedAt}`}
              </span>
            </div>
            <span className="text-[11px] font-medium text-slate-500">
              {customers.length} {customers.length === 1 ? 'Party' : 'Parties'}
            </span>
          </div>

          {/* 3-Step Guided Onboarding Checklist (shown until setup complete) */}
          {(!upiId || customers.length === 0 || invoices.length === 0) && (
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-indigo-700">Quick Setup Checklist</p>
                  <p className="text-sm font-bold text-slate-900">Get your collection workspace ready in 60 seconds</p>
                </div>
                <span className="rounded-full bg-indigo-100 px-2.5 py-1 text-xs font-bold text-indigo-800">
                  {[Boolean(upiId), customers.length > 0, invoices.length > 0].filter(Boolean).length}/3 Done
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-3 text-xs">
                <button
                  type="button"
                  onClick={() => setTab('profile')}
                  className={`flex items-center justify-between rounded-xl border p-3 text-left transition ${upiId ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-indigo-200 bg-white text-slate-900 hover:border-indigo-400'}`}
                >
                  <span className="font-semibold">{upiId ? '✅ 1. UPI ID Saved' : '1. Add Business UPI ID'}</span>
                  <span>→</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('ledger')}
                  className={`flex items-center justify-between rounded-xl border p-3 text-left transition ${customers.length > 0 ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-indigo-200 bg-white text-slate-900 hover:border-indigo-400'}`}
                >
                  <span className="font-semibold">{customers.length > 0 ? '✅ 2. Party Added' : '2. Add First Party'}</span>
                  <span>→</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('ledger')}
                  className={`flex items-center justify-between rounded-xl border p-3 text-left transition ${invoices.length > 0 ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-indigo-200 bg-white text-slate-900 hover:border-indigo-400'}`}
                >
                  <span className="font-semibold">{invoices.length > 0 ? '✅ 3. Invoice Ready' : '3. Add Invoice & Remind'}</span>
                  <span>→</span>
                </button>
              </div>
            </div>
          )}

          {/* Customer UTR Payment Claims Banner */}
          {utrClaims.length > 0 && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                  Payment Claims Pending Verification ({utrClaims.length})
                </p>
                <button
                  type="button"
                  onClick={() => {
                    localStorage.removeItem('collectiq_utr_claims');
                    setUtrClaims([]);
                  }}
                  className="text-[11px] font-semibold text-emerald-700 hover:underline"
                >
                  Clear All
                </button>
              </div>
              <div className="space-y-1.5">
                {utrClaims.slice(0, 3).map((claim: any) => (
                  <div key={claim.id} className="flex items-center justify-between rounded-xl bg-white border border-emerald-200 px-3 py-2 text-xs">
                    <div>
                      <span className="font-bold text-slate-900">{claim.reference || 'UPI Payment'}</span>
                      <span className="text-slate-600 ml-2">UTR: <strong className="text-emerald-700">{claim.utr}</strong></span>
                      {claim.amount && <span className="text-slate-600 ml-2">• {activeRegion.symbol}{claim.amount}</span>}
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('ledger')}
                      className="rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
                    >
                      Verify in Ledger
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          {/* Today's Morning Collection Queue (High-Priority Follow-Ups) */}
          {(() => {
            const queue = customers
              .map((c: any) => {
                const cInvs = invoices.filter((i: any) => i.customer_id === c.id && Number(i.amount) > Number(i.amount_paid || 0));
                const due = cInvs.reduce((acc: number, i: any) => acc + Math.max(0, Number(i.amount) - Number(i.amount_paid || 0)), 0);
                const maxOverdue = cInvs.reduce((m: number, i: any) => {
                  if (!i.due_date) return m;
                  const diff = Math.floor((Date.now() - new Date(i.due_date).getTime()) / 86400000);
                  return diff > m ? diff : m;
                }, 0);
                return { customer: c, due, maxOverdue, count: cInvs.length };
              })
              .filter((item: any) => item.due > 0)
              .sort((a: any, b: any) => b.maxOverdue - a.maxOverdue || b.due - a.due)
              .slice(0, 4);

            if (queue.length === 0) return null;
            return (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5 shadow-sm">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600">Today&apos;s Collection Queue</p>
                    <p className="text-xs font-semibold text-slate-800">Top priority follow-ups ({activeRegion.currency})</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(
                        `CollectIQ Daily Summary (${new Date().toLocaleDateString()}):\n• Priority Follow-Ups: ${queue.length} parties\n• Top Pending: ${queue.map((x: any) => `${x.customer.business_name} (${formatMoney(x.due, activeRegion)})`).join(', ')}`
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                    >
                      Share Daily Summary
                    </a>
                    {upiId && (
                      <a
                        href={`https://wa.me/?text=${encodeURIComponent(
                          `Pay ${'us'} instantly via CollectIQ: https://collect-i-q.vercel.app/pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(bizName || 'CollectIQ Merchant')}&cur=${activeRegion.currency}`
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                      >
                        Share Pay Link
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => setTab('ledger')}
                      className="text-xs font-semibold text-amber-900 underline"
                    >
                      Ledger →
                    </button>
                  </div>
                </div>
                <div className="space-y-2">
                  {queue.map((q: any) => {
                    const waDigits = formatWhatsAppDigits(q.customer.phone || '', activeRegion);
                    const payUrl = upiId
                      ? `\nPay via QR / Copy ID: https://collect-i-q.vercel.app/pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(bizName || 'CollectIQ')}&am=${encodeURIComponent(String(q.due))}&tn=${encodeURIComponent(q.customer.business_name)}&cur=${activeRegion.currency}`
                      : '';
                    const quickMsg = activeRegion.code === 'IN'
                      ? `Namaste ${q.customer.contact_name || q.customer.business_name} ji, gentle reminder for pending balance of ${formatMoney(q.due, activeRegion)} (${q.customer.business_name}). Kindly share payment update.${payUrl}`
                      : `Good day ${q.customer.contact_name || q.customer.business_name}, friendly reminder regarding your pending balance of ${formatMoney(q.due, activeRegion)} for ${q.customer.business_name}. Please share payment confirmation.${payUrl}`;
                    const waHref = waDigits
                      ? `https://wa.me/${waDigits}?text=${encodeURIComponent(quickMsg)}`
                      : `https://wa.me/?text=${encodeURIComponent(quickMsg)}`;
                    const msmeInterest = activeRegion.code === 'IN' && q.maxOverdue > 45
                      ? Math.round(q.due * 0.18 * ((q.maxOverdue - 45) / 365))
                      : 0;
                    return (
                      <div key={q.customer.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-amber-200/80 px-3 py-2.5 text-xs">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">{q.customer.business_name}</p>
                          <p className="text-[11px] text-slate-600">
                            Due: <strong className="text-slate-900">{formatMoney(q.due, activeRegion)}</strong>
                            {q.maxOverdue > 0 && <span className="ml-1.5 text-rose-600 font-semibold">• {q.maxOverdue}d overdue</span>}
                            {msmeInterest > 0 && <span className="ml-1.5 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">MSME 45d+ Int: ~₹{msmeInterest.toLocaleString('en-IN')}</span>}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${q.maxOverdue > 30 ? 'bg-rose-100 text-rose-800' : q.maxOverdue > 7 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                            {q.maxOverdue > 30 ? 'High Risk' : q.maxOverdue > 7 ? 'Delayed' : 'Active'}
                          </span>
                          {q.maxOverdue >= 15 && (
                            <button
                              type="button"
                              onClick={() => {
                                const notice = activeRegion.code === 'IN'
                                  ? `FORMAL PAYMENT DEMAND NOTICE (MSME Act Reference)\nTo: ${q.customer.business_name}\nPending Principal: ${formatMoney(q.due, activeRegion)} (${q.maxOverdue} days overdue)\n${msmeInterest > 0 ? `Accrued Statutory Interest (45d+): ~₹${msmeInterest.toLocaleString('en-IN')}\n` : ''}Kindly clear the overdue balance within 48 hours via our payment link to avoid escalation.`
                                  : `FORMAL COMMERCIAL DEMAND NOTICE\nTo: ${q.customer.business_name}\nOverdue Balance: ${formatMoney(q.due, activeRegion)} (${q.maxOverdue} days past due)\nPlease remit settlement within 48 hours and share payment reference.`;
                                setLegalNoticeText(notice);
                              }}
                              className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                            >
                              Notice
                            </button>
                          )}
                          {q.customer.phone && (
                            <a
                              href={`tel:${q.customer.phone}`}
                              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              Call
                            </a>
                          )}
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                          >
                            WhatsApp
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {legalNoticeText && (
                  <div className="rounded-xl border border-rose-200 bg-white p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-rose-800">Formal Demand Notice Ready</span>
                      <button type="button" onClick={() => setLegalNoticeText('')} className="text-slate-400 hover:text-slate-700">✕</button>
                    </div>
                    <pre className="whitespace-pre-wrap font-sans text-[11px] text-slate-700 bg-slate-50 p-2 rounded-lg border border-slate-200">{legalNoticeText}</pre>
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(legalNoticeText)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-700"
                    >
                      Send Notice on WhatsApp
                    </a>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Top 5 Pending Accounts Leaderboard */}
          {(() => {
            const ranked = customers
              .map((c: any) => {
                const due = invoices
                  .filter((i: any) => i.customer_id === c.id && Number(i.amount) > Number(i.amount_paid || 0))
                  .reduce((acc: number, i: any) => acc + Math.max(0, Number(i.amount) - Number(i.amount_paid || 0)), 0);
                return { c, due };
              })
              .filter((x: any) => x.due > 0)
              .sort((a: any, b: any) => b.due - a.due)
              .slice(0, 5);
            const totalPendingAll = ranked.reduce((acc: number, x: any) => acc + x.due, 0);
            if (ranked.length === 0) return null;
            return (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Top Pending Accounts (80/20 Focus)
                  </h3>
                  <span className="text-xs font-bold text-slate-900">
                    {formatMoney(totalPendingAll, activeRegion)}
                  </span>
                </div>
                <div className="space-y-2">
                  {ranked.map((item: any, idx: number) => {
                    const pct = totalPendingAll > 0 ? Math.max(6, Math.round((item.due / totalPendingAll) * 100)) : 0;
                    return (
                      <div key={item.c.id} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-800 truncate">
                            {idx + 1}. {item.c.business_name}
                          </span>
                          <span className="font-bold text-slate-900">
                            {formatMoney(item.due, activeRegion)} ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div className="h-full rounded-full bg-indigo-600" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          <div className="rounded-3xl bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 p-6 text-white shadow-lg">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
                  Total Pending Receivables
                </p>
                <p className="mt-1.5 text-3xl sm:text-4xl font-extrabold tracking-tight">
                  {formatMoney(riskSummary.totalOutstanding, activeRegion)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => switchTab('ledger', '/protected/ledger')}
                className="rounded-2xl bg-white px-4 py-2.5 text-xs font-bold text-slate-900 shadow hover:bg-slate-100 active:scale-95 transition"
              >
                Open Ledger →
              </button>
            </div>

            {/* 3 Segregated Risk Buckets based on User's Criteria */}
            <div className="mt-5 grid grid-cols-3 gap-2.5 border-t border-white/10 pt-4 text-xs">
              <button
                type="button"
                onClick={() => setRiskFilter(riskFilter === 'low' ? 'all' : 'low')}
                className={`rounded-2xl p-2.5 text-left transition ${
                  riskFilter === 'low' ? 'bg-emerald-500/25 ring-1 ring-emerald-400' : 'bg-white/5 hover:bg-white/10'
                }`}
              >
                <p className="text-[10px] font-bold uppercase text-emerald-300">
                  Safe (≤{criteria.lowRiskDays}d)
                </p>
                <p className="mt-1 text-sm font-extrabold text-white">
                  {formatMoney(riskSummary.lowAmt, activeRegion)}
                </p>
                <p className="text-[10px] text-slate-400">{riskSummary.lowCount} bills</p>
              </button>

              <button
                type="button"
                onClick={() => setRiskFilter(riskFilter === 'medium' ? 'all' : 'medium')}
                className={`rounded-2xl p-2.5 text-left transition ${
                  riskFilter === 'medium' ? 'bg-amber-500/25 ring-1 ring-amber-400' : 'bg-white/5 hover:bg-white/10'
                }`}
              >
                <p className="text-[10px] font-bold uppercase text-amber-300">
                  Follow-Up (≤{criteria.highRiskDays}d)
                </p>
                <p className="mt-1 text-sm font-extrabold text-white">
                  {formatMoney(riskSummary.medAmt, activeRegion)}
                </p>
                <p className="text-[10px] text-slate-400">{riskSummary.medCount} bills</p>
              </button>

              <button
                type="button"
                onClick={() => setRiskFilter(riskFilter === 'high' ? 'all' : 'high')}
                className={`rounded-2xl p-2.5 text-left transition ${
                  riskFilter === 'high' ? 'bg-rose-500/25 ring-1 ring-rose-400' : 'bg-white/5 hover:bg-white/10'
                }`}
              >
                <p className="text-[10px] font-bold uppercase text-rose-300">
                  High Risk (&gt;{criteria.highRiskDays}d)
                </p>
                <p className="mt-1 text-sm font-extrabold text-rose-300">
                  {formatMoney(riskSummary.highAmt, activeRegion)}
                </p>
                <p className="text-[10px] text-slate-400">{riskSummary.highCount} bills</p>
              </button>
            </div>
          </div>

          {/* Segregated Party Due List by Risk Criteria */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  {riskFilter === 'low'
                    ? `Low Risk Parties (Within ${criteria.lowRiskDays} Days)`
                    : riskFilter === 'medium'
                    ? `Medium Risk / Follow-Up (${criteria.lowRiskDays + 1}–${criteria.highRiskDays} Days)`
                    : riskFilter === 'high'
                    ? `High Risk Overdue (> ${criteria.highRiskDays} Days)`
                    : 'Separated Dues by Risk Criteria'}
                </h2>
                <p className="text-[11px] text-slate-500">
                  Tap a risk card above to filter, or adjust days in Settings
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  switchTab('profile', '/protected/profile');
                  setCriteriaModalOpen(true);
                }}
                className="rounded-xl bg-slate-100 px-3 py-1.5 text-[11px] font-bold text-slate-800"
              >
                Edit Criteria
              </button>
            </div>

            {visibleRiskItems.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No pending bills in this risk category.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70">
                {visibleRiskItems.slice(0, 12).map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">
                        {item.customerName}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {item.invoiceNumber} · {item.daysOverdue === 0 ? 'On time' : `${item.daysOverdue}d overdue`}
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                          item.bucket === 'low'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : item.bucket === 'medium'
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {item.bucket === 'low'
                          ? 'Low Risk'
                          : item.bucket === 'medium'
                          ? 'Follow-Up'
                          : 'High Risk'}
                      </span>
                      <span className="text-sm font-extrabold text-slate-900">
                        {formatMoney(item.balance, activeRegion)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </main>
      )}

      {/* TAB 2: LEDGER */}
      <div className={tab === 'ledger' ? 'block' : 'hidden'}>
        <CollectIQClient
          key={`${businessId}-${dataVersion}`}
          userId={businessId}
          businessName={bizName}
          initialUpiId={upiId}
          initialCustomers={customers}
          initialInvoices={invoices}
          initialPromises={promises}
          initialFollowUps={followUps}
          onWorkspaceSync={({ customers: nextCusts, invoices: nextInvs }) => {
            setCustomers(nextCusts);
            setInvoices(nextInvs);
          }}
        />
      </div>

      {/* DEDICATED TAB: MY BILLS (PAYABLES & EXPENSES) */}
      {tab === 'mybills' && (
        <main className="mx-auto max-w-4xl px-4 py-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold text-slate-900">My Bills &amp; Expenses</h1>
              <p className="text-xs text-slate-600 mt-0.5">
                Track money you owe, personal/shop expenses, and settle bills on time.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {typeof window !== "undefined" && "Notification" in window && Notification.permission !== "granted" && (
                <button
                  type="button"
                  onClick={() => Notification.requestPermission()}
                  className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                >
                  🔔 Enable Due Alerts
                </button>
              )}
              <input
                ref={myBillScanRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleScanMyBillPhoto}
                className="hidden"
              />
              
              <button
                type="button"
                onClick={() => myBillScanRef.current?.click()}
                disabled={myBillScanning}
                className="rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
              >
                {myBillScanning ? "Scanning..." : "📷 Scan Bill"}
              </button>
            </div>
          </div>

          {/* In-App Due & Overdue Notification Banner */}
          {myBillsSummary.alerts.length > 0 && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-rose-700">
                  🔔 Upcoming / Overdue Bills ({myBillsSummary.alerts.length})
                </span>
                <span className="text-xs font-bold text-rose-800">
                  {formatMoney(myBillsSummary.dueSoonOrOverdueAmt, activeRegion)} due
                </span>
              </div>
              <div className="space-y-1">
                {myBillsSummary.alerts.slice(0, 3).map((a) => (
                  <div key={a.id} className="flex items-center justify-between text-xs text-rose-900">
                    <span className="font-medium truncate">
                      {a.title} • {a.diffDays < 0 ? `${Math.abs(a.diffDays)}d overdue` : a.diffDays === 0 ? "Due Today" : `Due in ${a.diffDays}d`}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSettleMyBill(a.id)}
                      className="ml-2 shrink-0 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-700"
                    >
                      Settle {formatMoney(a.balance, activeRegion)}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* KPI Summary Strip */}
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">To Pay (Unpaid)</p>
              <p className="mt-1 text-lg font-extrabold text-slate-900">
                {formatMoney(myBillsSummary.totalUnpaid, activeRegion)}
              </p>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 shadow-sm">
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700">Due Soon / Overdue</p>
              <p className="mt-1 text-lg font-extrabold text-amber-900">
                {formatMoney(myBillsSummary.dueSoonOrOverdueAmt, activeRegion)}
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 shadow-sm">
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Settled</p>
              <p className="mt-1 text-lg font-extrabold text-emerald-900">
                {formatMoney(myBillsSummary.settledTotal, activeRegion)}
              </p>
            </div>
          </div>

          {/* Add New Bill / Expense Form */}
          {myBillScanPreview.length > 0 && (
              <div className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/60 p-4 space-y-3 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-indigo-950">
                      Scanned Bills Preview ({myBillScanPreview.length} bills)
                    </h3>
                    <p className="text-[11px] text-indigo-700">Review or edit details before saving all</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMyBillScanPreview([])}
                    className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-white"
                  >
                    Discard
                  </button>
                </div>
                <div className="space-y-2.5">
                  {myBillScanPreview.map((row, idx) => (
                    <div key={row.id} className="rounded-xl border border-indigo-100 bg-white p-3 space-y-2">
                    {Array.isArray((row as any).audit_flags) && (row as any).audit_flags.length > 0 && (
                      <div className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">
                        <p className="font-bold">⚠️ Audit Alert ({(row as any).audit_flags.length})</p>
                        <ul className="mt-0.5 list-disc pl-4 space-y-0.5">
                          {(row as any).audit_flags.map((f: any, fi: number) => (
                            <li key={fi}>{f.message}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={row.title}
                          onChange={(e) =>
                            setMyBillScanPreview((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, title: e.target.value } : r))
                            )
                          }
                          placeholder="Vendor / Name"
                          className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => setMyBillScanPreview((prev) => prev.filter((_, i) => i !== idx))}
                          className="shrink-0 rounded-lg border border-rose-200 px-2 py-1 text-xs font-bold text-rose-600"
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
                            setMyBillScanPreview((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r))
                            )
                          }
                          placeholder="Amount"
                          className="rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-900"
                        />
                        <input
                          type="date"
                          value={row.dueDate}
                          onChange={(e) =>
                            setMyBillScanPreview((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, dueDate: e.target.value } : r))
                            )
                          }
                          className="rounded-lg border border-slate-200 px-1.5 py-1 text-[11px] text-slate-900"
                        />
                        <input
                          type="text"
                          value={row.notes}
                          onChange={(e) =>
                            setMyBillScanPreview((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, notes: e.target.value } : r))
                            )
                          }
                          placeholder="Inv #"
                          className="rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-900"
                        />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      const valid = myBillScanPreview
                        .filter((r) => r.title.trim() && Number(r.amount) > 0)
                        .map((r, idx) => ({
                          id: `mb_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
                          title: r.title.trim(),
                          category: myBillCategory,
                          amount: Number(r.amount),
                          paidAmount: 0,
                          dueDate: r.dueDate || formatLocalDateInput(),
            auditFlags: Array.isArray((r as any).audit_flags) ? (r as any).audit_flags : [],
                          notes: r.notes.trim() || undefined,
                          createdAt: new Date().toISOString(),
                        }));
                      const uniqueValid = valid.filter((v) => !myBills.some((b) => {
                        const sameTitle = b.title.trim().toLowerCase() === v.title.toLowerCase();
                        const sameNote = v.notes && b.notes && b.notes.trim().toLowerCase() === v.notes.toLowerCase();
                        const sameExact = sameTitle && Number(b.amount) === Number(v.amount) && b.dueDate === v.dueDate;
                        return (sameTitle && sameNote) || sameExact;
                      }));
                      const dupCount = valid.length - uniqueValid.length;
                      let toSave = uniqueValid;
                      if (dupCount > 0) {
                        const addStill = window.confirm(
                          `⚠️ ${dupCount} bill(s) already exist in My Bills.\n\nClick OK to ADD STILL, or Cancel to skip duplicates.`
                        );
                        if (addStill) toSave = valid;
                      }
                      if (toSave.length > 0) {
                        persistMyBills([...toSave, ...myBills]);
                      }
                      setMyBillScanPreview([]);
                    }}
                    className="w-full rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-indigo-700"
                  >
                    Save All {myBillScanPreview.length} Bills to My Bills
                  </button>
                </div>
              </div>
            )}

            <form onSubmit={handleAddMyBill} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">+ Add Bill or Personal Expense</h2>
              {myBillVoiceHeard && (
                <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] text-emerald-800">
                  🎤 Heard: &ldquo;{myBillVoiceHeard}&rdquo;
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Vendor / Expense Name *</label>
                <div className="flex items-center gap-1.5"><input
                  type="text"
                  required
                  placeholder="e.g., Shop Rent, Electricity, Wholesaler"
                  value={myBillTitle}
                  onChange={(e) => setMyBillTitle(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                /><button type="button" onClick={() => speakMyBillField('title')} className={`shrink-0 rounded-xl border px-2.5 py-2 text-xs font-semibold ${myBillVoiceField === 'title' ? 'border-rose-500 bg-rose-600 text-white animate-pulse' : 'border-slate-300 bg-slate-100 text-slate-700'}`}>{myBillVoiceField === 'title' ? '...' : '🎤'}</button></div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Amount ({activeRegion.symbol.trim()}) *
                </label>
                <div className="flex items-center gap-1.5"><input
                  type="number"
                  required
                  min="1"
                  step="any"
                  placeholder="0"
                  value={myBillAmount}
                  onChange={(e) => setMyBillAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                /><button type="button" onClick={() => speakMyBillField('amount')} className={`shrink-0 rounded-xl border px-2.5 py-2 text-xs font-semibold ${myBillVoiceField === 'amount' ? 'border-rose-500 bg-rose-600 text-white animate-pulse' : 'border-slate-300 bg-slate-100 text-slate-700'}`}>{myBillVoiceField === 'amount' ? '...' : '🎤'}</button></div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Due Date *</label>
                <div className="flex items-center gap-1.5"><input
                  type="date"
                  required
                  value={myBillDueDate}
                  onChange={(e) => setMyBillDueDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                /><button type="button" onClick={() => speakMyBillField('dueDate')} className={`shrink-0 rounded-xl border px-2.5 py-2 text-xs font-semibold ${myBillVoiceField === 'dueDate' ? 'border-rose-500 bg-rose-600 text-white animate-pulse' : 'border-slate-300 bg-slate-100 text-slate-700'}`}>{myBillVoiceField === 'dueDate' ? '...' : '🎤'}</button></div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Category</label>
                <select
                  value={myBillCategory}
                  onChange={(e) => setMyBillCategory(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  <option>Vendor / Stock</option>
                  <option>Rent &amp; Utilities</option>
                  <option>Staff &amp; Salary</option>
                  <option>Personal Expense</option>
                  <option>Tax / EMI / Other</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Vendor UPI ID (Optional for 1-tap Pay)</label>
                <div className="flex items-center gap-1.5"><input
                  type="text"
                  placeholder="vendor@upi"
                  value={myBillUpi}
                  onChange={(e) => setMyBillUpi(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                /><button type="button" onClick={() => speakMyBillField('upi')} className={`shrink-0 rounded-xl border px-2.5 py-2 text-xs font-semibold ${myBillVoiceField === 'upi' ? 'border-rose-500 bg-rose-600 text-white animate-pulse' : 'border-slate-300 bg-slate-100 text-slate-700'}`}>{myBillVoiceField === 'upi' ? '...' : '🎤'}</button></div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Notes (Type or Speak)</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    placeholder="Bill # or voice reminder note"
                    value={myBillNotes}
                    onChange={(e) => setMyBillNotes(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => handleVoiceMyBill("note")}
                    title="Speak note"
                    className={`shrink-0 rounded-xl px-3 py-2 text-xs font-bold text-white ${
                      myBillListening === "note" ? "bg-rose-600 animate-pulse" : "bg-slate-800 hover:bg-slate-900"
                    }`}
                  >
                    {myBillListening === "note" ? "🎙️" : "🎤"}
                  </button>
                </div>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
              >
                Save to My Bills
              </button>
            </div>
          </form>

          {/* Filter Pills + Bills List */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              {(["unpaid", "settled", "all"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setMyBillFilter(f)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold capitalize transition ${
                    myBillFilter === f
                      ? "bg-slate-900 text-white"
                      : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {f === "unpaid" ? "To Settle" : f === "settled" ? "Settled" : "All Bills"}
                </button>
              ))}
            </div>

            {(() => {
              const filtered = myBills.filter((b) => {
                const bal = Math.max(0, b.amount - b.paidAmount);
                if (myBillFilter === "unpaid") return bal > 0;
                if (myBillFilter === "settled") return bal <= 0;
                return true;
              });
              if (filtered.length === 0) {
                return (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
                    No bills in this view yet. Add a bill above or scan a receipt photo!
                  </div>
                );
              }
              const today = new Date();
              today.setHours(0, 0, 0, 0);
              return (
                <div className="space-y-2.5">
                  {filtered.map((b) => {
                    const bal = Math.max(0, b.amount - b.paidAmount);
                    const isSettled = bal <= 0;
                    const due = parseLocalDate(b.dueDate);
                    const diffDays = due ? Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)) : 99;
                    return (
                      <div
                        key={b.id}
                        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-slate-900">{b.title}</span>
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                              {b.category}
                            </span>
                            {isSettled ? (
                              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                Settled
                              </span>
                            ) : diffDays < 0 ? (
                              <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                                {Math.abs(diffDays)}d Overdue
                              </span>
                            ) : diffDays === 0 ? (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                Due Today
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-500">Due {b.dueDate}</span>
                            )}
                          </div>
                          {b.notes && <p className="text-xs text-slate-500">{b.notes}</p>}
                          {b.paidAmount > 0 && !isSettled && (
                            <p className="text-[11px] text-emerald-700 font-medium">
                              Paid {formatMoney(b.paidAmount, activeRegion)} of {formatMoney(b.amount, activeRegion)}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right mr-1">
                            <p className="text-sm font-extrabold text-slate-900">
                              {formatMoney(isSettled ? b.amount : bal, activeRegion)}
                            </p>
                            <p className="text-[10px] text-slate-400">{isSettled ? "Total Paid" : "Remaining"}</p>
                          </div>
                          {!isSettled && b.vendorUpi && activeRegion.currency === "INR" && (
                            <a
                              href={`upi://pay?pa=${encodeURIComponent(b.vendorUpi)}&pn=${encodeURIComponent(b.title)}&am=${bal}&cu=INR`}
                              className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
                            >
                              Pay UPI
                            </a>
                          )}
                          {!isSettled && (
                            <button
                              type="button"
                              onClick={() => handleSettleMyBill(b.id)}
                              className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                            >
                              ✓ Settle
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => persistMyBills(myBills.filter((x) => x.id !== b.id))}
                            title="Delete bill"
                            className="rounded-xl border border-slate-200 px-2 py-1.5 text-xs text-slate-400 hover:text-rose-600"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </main>
      )}

      {/* TAB: STOCK & VALUATION ENGINE */}
      {tab === 'inventory' && (
        <InventoryPanel
          businessId={businessId}
          bizName={bizName}
          userId={userId}
          role={role}
          activeRegion={activeRegion}
        />
      )}

      {/* TAB 3: TEAM & ROLES (Keyboard-Stabilized Form) */}
      {tab === 'team' && (
        <main className="mx-auto max-w-3xl px-4 py-6 space-y-5">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Team &amp; Staff Logins</h1>
            <p className="text-xs text-slate-600 mt-1">
              Add your Accountant or Field Recovery Staff by email. When they log into CollectIQ with that email,
              they automatically enter <strong>{bizName}</strong> with restricted permissions.
            </p>
          </div>

          {role === 'owner' ? (
            <form
              onSubmit={handleAddStaff}
              autoComplete="off"
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3.5"
            >
              <p className="text-sm font-bold text-slate-900">+ Add Accountant or Collector</p>
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Staff Name
                  </label>
                  <input
                    value={staffName}
                    onChange={(e) => setStaffName(e.target.value)}
                    type="text"
                    autoComplete="off"
                    autoCorrect="off"
                    enterKeyHint="next"
                    placeholder="e.g. Ramesh Ji"
                    required
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-3 text-base"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Staff Email Address
                  </label>
                  <input
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                    type="email"
                    inputMode="email"
                    autoCapitalize="none"
                    autoComplete="off"
                    autoCorrect="off"
                    enterKeyHint="done"
                    placeholder="staff@gmail.com"
                    required
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-3 text-base"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Role Permission
                  </label>
                  <select
                    value={staffRole}
                    onChange={(e) => setStaffRole(e.target.value as 'accountant' | 'collector')}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-3 text-base bg-white"
                  >
                    <option value="accountant">Accountant</option>
                    <option value="collector">Field Collector</option>
                  </select>
                </div>
              </div>
              <button
                type="submit"
                disabled={teamLoading}
                className="w-full rounded-xl bg-sky-500 px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-sky-600 disabled:opacity-50"
              >
                {teamLoading ? 'Adding Staff...' : 'Grant Staff Access'}
              </button>

              {teamMsg && (
                <p
                  className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                    teamMsg.type === 'ok'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-400/30'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-400/30'
                  }`}
                >
                  {teamMsg.text}
                </p>
              )}
            </form>
          ) : (
            <div className="rounded-2xl border border-amber-300/40 bg-amber-500/10 p-4 text-xs font-medium text-amber-800 dark:text-amber-300">
              Only the Owner (Main Head) can add or revoke staff members.
            </div>
          )}

          <div className="space-y-2.5">
            {members.map((m) => (
              <div
                key={m.id || m.invited_email}
                className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">
                    {m.staff_name || m.invited_email}
                  </p>
                  <p className="text-xs text-slate-500 truncate">{m.invited_email}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold uppercase text-slate-700">
                    {m.role}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      m.status === 'active'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : m.status === 'invited'
                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {m.status}
                  </span>
                  {role === 'owner' && m.role !== 'owner' && m.status !== 'revoked' && (
                    <button
                      type="button"
                      onClick={() => handleRevokeStaff(m.id)}
                      className="rounded-lg bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-600 dark:text-rose-300"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </main>
      )}

      {/* TAB 4: MATERIAL SETTINGS PAGE */}
      {tab === 'profile' && (
        <>
        <div className="mx-auto max-w-5xl px-4 pt-5 space-y-4">
          {/* Market, Currency & Payment Rail Selector (India INR / Lusaka ZMW / USD) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-sm">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => switchTab('overview', '/protected')}
                className="rounded-full p-2 text-slate-700 hover:bg-slate-200/50"
                aria-label="Back to Home"
              >
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                </svg>
              </button>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">Settings</h1>
            </div>
            <span className="rounded-full bg-sky-500/15 px-3 py-1 text-[11px] font-bold tracking-wider text-sky-600 dark:text-sky-300">
              {badge.label}
            </span>
          </div>

          <section className="space-y-2">
            <p className="px-1 text-xs font-bold tracking-wide text-sky-600 dark:text-sky-400">
              General
            </p>

            <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-200/70 overflow-hidden shadow-sm">
              <button
                type="button"
                onClick={() => setCriteriaModalOpen(true)}
                className="flex w-full items-start gap-4 px-4 py-4 text-left hover:bg-slate-100/60 transition"
              >
                <div className="mt-0.5 text-slate-600">
                  <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-semibold text-slate-900">Set risk criteria</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Safe ≤ {criteria.lowRiskDays} days · Follow-up ≤ {criteria.highRiskDays} days · High Risk &gt; {criteria.highRiskDays} days
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setThemeModalOpen(true)}
                className="flex w-full items-start gap-4 px-4 py-4 text-left hover:bg-slate-100/60 transition"
              >
                <div className="mt-0.5 text-slate-600">
                  <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
                  </svg>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-semibold text-slate-900">Set theme</p>
                  <p className="text-xs text-slate-500 mt-0.5">{themeLabel}</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFirmModalOpen(true)}
                className="flex w-full items-start gap-4 px-4 py-4 text-left hover:bg-slate-100/60 transition"
              >
                <div className="mt-0.5 text-slate-600">
                  <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                  </svg>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-semibold text-slate-900">Owner Profile, Photo &amp; UPI ID</p>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">
                    {ownerName || bizName} · {upiId || 'Tap to set photo & verified UPI ID'}
                  </p>
                </div>
              </button>
            </div>
          </section>

          <section className="space-y-2">
            <p className="px-1 text-xs font-bold tracking-wide text-sky-600 dark:text-sky-400">
              Database
            </p>

            <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-200/70 overflow-hidden shadow-sm">
              <div className="flex items-start gap-4 px-4 py-4">
                <div className="mt-0.5 text-slate-600">
                  <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
                  </svg>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-semibold text-slate-900">Backup / Restore</p>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    Avoid losing your data. Download a manual JSON backup of your parties, invoices, and risk rules.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadBackup}
                      className="rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white"
                    >
                      Download Backup
                    </button>
                    <button
                      type="button"
                      onClick={() => restoreInputRef.current?.click()}
                      className="rounded-xl bg-slate-100 px-3.5 py-1.5 text-xs font-semibold text-slate-800"
                    >
                      Restore Settings
                    </button>
                    <input
                      ref={restoreInputRef}
                      type="file"
                      accept=".json"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        if (file.size > 1024 * 1024) {
                          alert('Settings backup file cannot exceed 1 MB.');
                          e.target.value = '';
                          return;
                        }
                        const reader = new FileReader();
                        reader.onload = () => {
                          try {
                            const parsed = JSON.parse(String(reader.result));
                            if (parsed.criteria) {
                              updateCriteria(parsed.criteria);
                              alert('Risk criteria & theme restored from backup!');
                            }
                          } catch {
                            alert('Invalid backup file.');
                          }
                        };
                        reader.readAsText(file);
                      }}
                    />
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleExportCsv}
                className="flex w-full items-start gap-4 px-4 py-4 text-left hover:bg-slate-100/60 transition"
              >
                <div className="mt-0.5 text-slate-600">
                  <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-semibold text-slate-900">Export data as CSV</p>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    Generates a CSV file separated by Low Risk, Follow-Up, and High Risk dues readable by Excel &amp; Tally.
                  </p>
                </div>
              </button>
            </div>
          </section>

          <section className="space-y-2">
            <p className="px-1 text-xs font-bold tracking-wide text-sky-600 dark:text-sky-400">
              App
            </p>

            <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-200/70 overflow-hidden shadow-sm">
              <button
                type="button"
                onClick={handleShareApp}
                className="flex w-full items-center gap-4 px-4 py-4 text-left hover:bg-slate-100/60 transition"
              >
                <div className="text-slate-600">
                  <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
                  </svg>
                </div>
                <p className="text-base font-semibold text-slate-900">Share App</p>
              </button>

              <Link
                href="/privacy"
                prefetch={true}
                className="flex w-full items-center justify-between px-4 py-4 text-left hover:bg-slate-500/10 transition border-t border-slate-200/60"
              >
                <span className="text-sm font-semibold text-slate-800">Privacy Policy</span>
                <span className="text-xs font-semibold text-slate-500">View →</span>
              </Link>

              <button
                type="button"
                onClick={async () => {
                  if (!confirm('Permanently delete your account and all ledger data?')) return;
                  const res = await fetch('/api/delete-account', { method: 'DELETE' });
                  if (res.ok) window.location.href = '/';
                }}
                className="flex w-full items-center justify-between px-4 py-4 text-left hover:bg-rose-500/10 transition"
              >
                <span className="text-sm font-semibold text-rose-600 dark:text-rose-400">
                  Delete Account &amp; Data
                </span>
              </button>
            </div>
          </section>
        </div>
        </>
      )}

      {/* MODAL 1: SET RISK CRITERIA */}
      {criteriaModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
            <h2 className="text-lg font-bold text-slate-900">Set Payment Risk Criteria</h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              Automatically separate your parties into <strong>Low Risk</strong>, <strong>Follow-Up</strong>, and <strong>High Risk</strong> buckets based on how many days payment is pending/overdue.
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-emerald-600 dark:text-emerald-400 mb-1">
                  Low Risk / Safe Limit (Days)
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={criteria.lowRiskDays}
                  onChange={(e) =>
                    updateCriteria({ lowRiskDays: Math.max(1, Number(e.target.value) || 15) })
                  }
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base font-bold"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-rose-600 dark:text-rose-400 mb-1">
                  High Risk Overdue Threshold (Days)
                </label>
                <input
                  type="number"
                  min={criteria.lowRiskDays + 1}
                  max={730}
                  value={criteria.highRiskDays}
                  onChange={(e) =>
                    updateCriteria({
                      highRiskDays: Math.max(criteria.lowRiskDays + 1, Number(e.target.value) || 30),
                    })
                  }
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base font-bold"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCriteriaModalOpen(false)}
                className="rounded-xl bg-sky-500 px-5 py-2.5 text-xs font-bold text-white"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: SET THEME */}
      {themeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl space-y-3">
            <h2 className="text-lg font-bold text-slate-900">Set theme</h2>
            {(
              [
                { key: 'system' as ThemeMode, title: 'System Default', sub: 'Follows your phone dark/light setting' },
                { key: 'dark' as ThemeMode, title: 'Dark Mode', sub: 'Easy on eyes & saves OLED battery' },
                { key: 'light' as ThemeMode, title: 'Light Mode', sub: 'High-contrast daylight theme' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => {
                  updateCriteria({ theme: opt.key });
                  setThemeModalOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left transition ${
                  criteria.theme === opt.key
                    ? 'border-sky-500 bg-sky-500/10'
                    : 'border-slate-200 hover:bg-slate-100/60'
                }`}
              >
                <div>
                  <p className="text-sm font-bold text-slate-900">{opt.title}</p>
                  <p className="text-[11px] text-slate-500">{opt.sub}</p>
                </div>
                <span
                  className={`h-4 w-4 rounded-full border-2 ${
                    criteria.theme === opt.key ? 'border-sky-500 bg-sky-500' : 'border-slate-400'
                  }`}
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* SLIDE-OVER DRAWER: OWNER PROFILE & EDIT SHEET (Opened by Upper-Left 3-Line Button) */}
      {firmModalOpen && (
        <div className="fixed inset-0 z-50 flex bg-black/60">
          <form
            onSubmit={handleSaveProfile}
            className="relative flex h-full w-full max-w-sm flex-col justify-between overflow-y-auto border-r border-slate-200 bg-white p-5 shadow-2xl"
          >
            <div className="space-y-4">
              <div className="grid grid-cols-[1fr_auto] items-center gap-3 border-b border-slate-200/80 pb-3.5">
                <div className="flex items-baseline">
                  <span className="text-lg font-black text-slate-900">Collect</span>
                  <span className="text-lg font-black text-sky-500">IQ</span>
                  <span className="ml-2 text-xs font-semibold text-slate-500">Profile</span>
                </div>
                <div className="order-last col-span-2 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Country &amp; Currency</span>
                    <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                      {activeRegion.currency} ({activeRegion.symbol.trim()})
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['IN', 'ZM', 'INTL'] as RegionCode[]).map((code) => {
                      const r = REGIONS[code];
                      const active = regionCode === code;
                      return (
                        <button
                          key={code}
                          type="button"
                          onClick={() => {
                            setRegionCode(code);
                            localStorage.setItem('collectiq_region', code);
                            window.dispatchEvent(new CustomEvent('collectiq:region-change', { detail: code }));
                          }}
                          className={`rounded-lg border px-2 py-1.5 text-left text-[11px] transition ${
                            active
                              ? "border-indigo-600 bg-indigo-600 font-bold text-white shadow-sm"
                              : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                          }`}
                        >
                          <div>{r.symbol.trim()} {r.currency}</div>
                          <div className={`text-[10px] truncate ${active ? "text-indigo-100" : "text-slate-400"}`}>{r.label.split(" ")[0]}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setFirmModalOpen(false)}
                  className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100"
                  aria-label="Close Profile"
                >
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              {/* Owner Photo Uploader */}
              <div className="flex items-center gap-3.5 rounded-2xl border border-slate-200 p-3">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-sky-500/15 border-2 border-sky-500/60 text-xl font-extrabold text-sky-600 dark:text-sky-300 overflow-hidden">
                  {ownerPhoto ? (
                    <img src={ownerPhoto} alt="Owner" className="h-full w-full object-cover" />
                  ) : (
                    initials
                  )}
                </div>
                <div className="space-y-1.5 min-w-0">
                  <p className="text-xs font-bold text-slate-900 truncate">
                    {ownerName || 'Owner Photo'}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      className="rounded-xl bg-sky-500 px-3 py-1.5 text-xs font-bold text-white"
                    >
                      {ownerPhoto ? 'Change Photo' : 'Upload Photo'}
                    </button>
                    {ownerPhoto && (
                      <button
                        type="button"
                        onClick={() => {
                          setOwnerPhoto('');
                          try {
                            localStorage.setItem(
                              `collectiq_owner_meta_${userId}`,
                              JSON.stringify({ ownerPhoto: '', gstin })
                            );
                          } catch {}
                        }}
                        className="rounded-xl bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-600"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoSelect}
                    className="hidden"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Owner Full Name
                </label>
                <input
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="e.g. Shubham Tailor"
                  disabled={role !== 'owner'}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Business / Firm Name
                </label>
                <input
                  value={bizName}
                  onChange={(e) => setBizName(e.target.value)}
                  placeholder="e.g. Tailor Enterprises"
                  disabled={role !== 'owner'}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Mobile Number
                </label>
                <input
                  value={bizPhone}
                  onChange={(e) => setBizPhone(e.target.value)}
                  type="tel"
                  placeholder="+91 98XXXXXXXX"
                  disabled={role !== 'owner'}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  GSTIN / City (Optional)
                </label>
                <input
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value)}
                  placeholder="e.g. 08AABCT1234A1Z5 · Jaipur"
                  disabled={role !== 'owner'}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Verified Collection UPI ID (Owner-Locked)
                </label>
                <input
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  placeholder="yourfirm@okicici"
                  disabled={role !== 'owner'}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base"
                />
              </div>

              {profileMsg && (
                <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  {profileMsg.text}
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200/80 pt-4 mt-4">
              <button
                type="button"
                onClick={() => setFirmModalOpen(false)}
                className="rounded-xl bg-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-700"
              >
                Close
              </button>
              {role === 'owner' && (
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="rounded-xl bg-sky-500 px-5 py-2.5 text-xs font-bold text-white shadow-sm"
                >
                  {profileSaving ? 'Saving...' : 'Save Profile'}
                </button>
              )}
            </div>
          </form>
          {/* Tap backdrop on right to close */}
          <div className="flex-1" onClick={() => setFirmModalOpen(false)} />
        </div>
      )}

      {exitToast && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 rounded-full bg-slate-900/95 px-4 py-2 text-xs font-semibold text-white shadow-lg">
          Press back again to exit CollectIQ
        </div>
      )}

      {/* FIXED 5-COLUMN BOTTOM NAVIGATION BAR */}
      {!keyboardOpen && (
        <nav
          aria-label="Bottom Navigation"
          className="fixed bottom-0 inset-x-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-lg pb-[env(safe-area-inset-bottom)]"
        >
          <div className="mx-auto grid w-full max-w-xl grid-cols-6 px-1 py-1.5">
            {[
              {
                key: 'overview' as TabKey,
                url: '/protected',
                label: 'Home',
                badge: '',
                icon: (active: boolean) => (
                  <svg className="h-5 w-5" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2 : 1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1v-9.5z" />
                  </svg>
                ),
              },
              {
                key: 'mybills' as TabKey,
                url: '/protected',
                label: 'My Bills',
                badge: formatMoney(myBillsSummary.totalUnpaid, activeRegion),
                icon: (active: boolean) => (
                  <svg className="h-5 w-5" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2 : 1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 2.5 2 2.5-2 3.5 2z" />
                  </svg>
                ),
              },
              {
                key: 'ledger' as TabKey,
                url: '/protected/ledger',
                label: 'Ledger',
                badge: '',
                icon: (active: boolean) => (
                  <svg className="h-5 w-5" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2 : 1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                ),
              },
              {
            key: 'inventory' as TabKey,
            url: '/protected/inventory',
            label: 'Stock',
            badge: '',
            icon: (active: boolean) => (
              <svg className="h-5 w-5" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2 : 1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
              </svg>
            ),
          },
          {
                key: 'team' as TabKey,
                url: '/protected/team',
                label: 'Team',
                badge: '',
                icon: (active: boolean) => (
                  <svg className="h-5 w-5" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2 : 1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                ),
              },
              {
                key: 'profile' as TabKey,
                url: '/protected/profile',
                label: 'Settings',
                badge: '',
                icon: (active: boolean) => (
                  <svg className="h-5 w-5" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2 : 1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                ),
              },
            ].map((item) => {
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => switchTab(item.key, item.url)}
                  className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 px-0.5 transition active:scale-95 ${
                    active ? 'text-slate-900' : 'text-slate-400 hover:text-slate-700'
                  }`}
                >
                  <div className={`flex h-7 w-10 items-center justify-center rounded-full transition ${active ? 'bg-slate-900/10 text-slate-900' : ''}`}>
                    {item.icon(active)}
                  </div>
                  <span className={`text-[10px] leading-tight truncate max-w-full ${active ? 'font-bold text-slate-900' : 'font-medium'}`}>
                    {item.label}
                  </span>
                  {item.badge ? (
                    <span className="text-[9px] font-bold text-amber-600 leading-none truncate max-w-full">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
