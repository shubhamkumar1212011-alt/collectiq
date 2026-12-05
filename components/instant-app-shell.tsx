'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { createClient } from '@/lib/supabase/client';
import CollectIQClient from '@/app/protected/collectiq-client';
import type { WorkspaceContext } from '@/lib/workspace';

type TabKey = 'overview' | 'ledger' | 'team' | 'profile';

interface Props {
  ctx: WorkspaceContext;
  initialCustomers: any[];
  initialInvoices: any[];
  initialPromises: any[];
  initialFollowUps: any[];
  initialMembers: any[];
  inviteStaffAction?: (formData: FormData) => Promise<void>;
  revokeStaffAction?: (formData: FormData) => Promise<void>;
  saveProfileAction?: (formData: FormData) => Promise<void>;
}

const ROLE_PILL: Record<string, { label: string; cls: string }> = {
  owner: { label: 'OWNER', cls: 'bg-emerald-500/15 text-emerald-700 border-emerald-300' },
  accountant: { label: 'ACCOUNTANT', cls: 'bg-sky-500/15 text-sky-700 border-sky-300' },
  collector: { label: 'COLLECTOR', cls: 'bg-amber-500/15 text-amber-700 border-amber-300' },
};

export function InstantAppShell({
  ctx,
  initialCustomers,
  initialInvoices,
  initialPromises,
  initialFollowUps,
  initialMembers,
}: Props) {
  const supabase = useMemo(() => createClient(), []);
  const pathname = usePathname();
  const getInitialTab = (): TabKey => {
    if (pathname?.endsWith('/ledger')) return 'ledger';
    if (pathname?.endsWith('/team')) return 'team';
    if (pathname?.endsWith('/profile')) return 'profile';
    return 'overview';
  };

  const [tab, setTab] = useState<TabKey>(getInitialTab);
  const [isOffline, setIsOffline] = useState(false);
  const [exitToast, setExitToast] = useState(false);
  const lastBackPressRef = useRef<number>(0);
  const tabRef = useRef<TabKey>(tab);
  tabRef.current = tab;

  // Live Team Members state (fixes silent Server Action failure)
  const [members, setMembers] = useState<any[]>(initialMembers || []);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState<'accountant' | 'collector'>('accountant');
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamMsg, setTeamMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Live Profile state
  const [bizName, setBizName] = useState(ctx.businessName);
  const [ownerName, setOwnerName] = useState(ctx.ownerName);
  const [bizPhone, setBizPhone] = useState(ctx.phone);
  const [upiId, setUpiId] = useState(ctx.upiId);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);

  // Offline Backup Storage
  const [cachedData, setCachedData] = useState({
    customers: initialCustomers,
    invoices: initialInvoices,
    members: initialMembers,
  });

  useEffect(() => {
    const key = `collectiq_shell_${ctx.businessId}`;
    if (initialCustomers.length > 0 || initialInvoices.length > 0) {
      try {
        localStorage.setItem(
          key,
          JSON.stringify({
            customers: initialCustomers,
            invoices: initialInvoices,
            members: initialMembers,
          })
        );
      } catch {}
    } else {
      try {
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          setCachedData(parsed);
          if (parsed.members?.length) setMembers(parsed.members);
        }
      } catch {}
    }
  }, [ctx.businessId, initialCustomers, initialInvoices, initialMembers]);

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

  // Browser / WebView popstate back-button handling
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.history.replaceState({ tab: tabRef.current }, '', window.location.pathname);

    const onPopState = () => {
      if (tabRef.current !== 'overview') {
        setTab('overview');
        window.history.pushState({ tab: 'overview' }, '', '/protected');
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // 2-Step Native Android Hardware Back Button
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let listenerHandle: any;

    CapApp.addListener('backButton', () => {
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
  }, []);

  const switchTab = (next: TabKey, url: string) => {
    setTab(next);
    if (typeof window !== 'undefined' && window.location.pathname !== url) {
      window.history.pushState({ tab: next }, '', url);
    }
  };

  // Direct Client-Side Add Staff Handler with Instant Feedback
  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ctx.role !== 'owner') return;
    const cleanEmail = staffEmail.trim().toLowerCase();
    const cleanName = staffName.trim() || cleanEmail.split('@')[0];
    if (!cleanEmail) return;

    setTeamLoading(true);
    setTeamMsg(null);

    try {
      // Ensure owner's business row exists first
      await supabase
        .from('businesses')
        .upsert({ id: ctx.businessId, business_name: bizName }, { onConflict: 'id', ignoreDuplicates: true });

      const { data, error } = await supabase
        .from('business_members')
        .upsert(
          {
            business_id: ctx.businessId,
            invited_email: cleanEmail,
            staff_name: cleanName,
            role: staffRole,
            status: 'invited',
          },
          { onConflict: 'business_id,invited_email' }
        )
        .select()
        .single();

      if (error) throw error;

      setMembers((prev) => {
        const filtered = prev.filter((m) => m.invited_email !== cleanEmail);
        return [...filtered, data];
      });
      setStaffName('');
      setStaffEmail('');
      setTeamMsg({
        type: 'ok',
        text: `Access granted to ${cleanName} (${cleanEmail}). Ask them to sign in with this email!`,
      });
    } catch (err: any) {
      setTeamMsg({
        type: 'err',
        text: err?.message || 'Could not add team member. Please check internet connection.',
      });
    } finally {
      setTeamLoading(false);
    }
  };

  const handleRevokeStaff = async (memberId: string) => {
    if (ctx.role !== 'owner') return;
    try {
      const { error } = await supabase
        .from('business_members')
        .update({ status: 'revoked' })
        .eq('id', memberId)
        .eq('business_id', ctx.businessId);

      if (error) throw error;
      setMembers((prev) =>
        prev.map((m) => (m.id === memberId ? { ...m, status: 'revoked' } : m))
      );
    } catch (err: any) {
      alert(err?.message || 'Could not revoke staff member.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ctx.role !== 'owner') return;
    setProfileSaving(true);
    setProfileMsg(null);
    try {
      const { error } = await supabase
        .from('businesses')
        .upsert(
          {
            id: ctx.businessId,
            business_name: bizName.trim() || ctx.businessName,
            owner_name: ownerName.trim(),
            phone: bizPhone.trim(),
            upi_id: upiId.trim(),
          },
          { onConflict: 'id' }
        );
      if (error) throw error;
      setProfileMsg('Firm profile & UPI ID saved!');
    } catch (err: any) {
      setProfileMsg(err?.message || 'Failed to save profile.');
    } finally {
      setProfileSaving(false);
    }
  };

  const activeCustomers = initialCustomers.length ? initialCustomers : cachedData.customers;
  const activeInvoices = initialInvoices.length ? initialInvoices : cachedData.invoices;
  const activeMembers = members.length ? members : cachedData.members;

  const stats = useMemo(() => {
    const today = new Date().toISOString().split('T')[0];
    let totalOutstanding = 0;
    let overdueAmount = 0;
    let overdueCount = 0;

    for (const inv of activeInvoices) {
      const amt = Number(inv.amount || 0);
      const paid = Number(inv.amount_paid || 0);
      const bal = Math.max(0, amt - paid);
      if (inv.status !== 'paid' && bal > 0) {
        totalOutstanding += bal;
        if (inv.due_date && inv.due_date < today) {
          overdueAmount += bal;
          overdueCount += 1;
        }
      }
    }
    return { totalOutstanding, overdueAmount, overdueCount };
  }, [activeInvoices]);

  const badge = ROLE_PILL[ctx.role] || ROLE_PILL.owner;

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-xs font-extrabold text-white">
              CQ
            </div>
            <div className="truncate">
              <p className="text-sm font-bold text-slate-900 truncate leading-tight">
                {bizName}
              </p>
              <p className="text-[11px] text-slate-500 truncate">{ctx.userEmail}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isOffline && (
              <span className="rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                OFFLINE BACKUP
              </span>
            )}
            <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold tracking-wider ${badge.cls}`}>
              {badge.label}
            </span>
          </div>
        </div>
      </header>

      {/* TAB 1: OVERVIEW (Home) */}
      {tab === 'overview' && (
        <main className="mx-auto max-w-5xl px-4 py-6 space-y-6">
          <div className="rounded-3xl bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 p-6 text-white shadow-lg">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
                  Total Pending Receivables
                </p>
                <p className="mt-1.5 text-3xl sm:text-4xl font-extrabold tracking-tight">
                  ₹{stats.totalOutstanding.toLocaleString('en-IN')}
                </p>
              </div>
              <button
                onClick={() => switchTab('ledger', '/protected/ledger')}
                className="rounded-2xl bg-white px-4 py-2.5 text-xs font-bold text-slate-900 shadow hover:bg-slate-100 active:scale-95 transition"
              >
                Collect Now →
              </button>
            </div>

            <div className="mt-6 grid grid-cols-3 gap-3 border-t border-white/10 pt-4 text-xs">
              <div>
                <p className="text-slate-400">Overdue</p>
                <p className="mt-0.5 text-sm font-bold text-rose-400">
                  ₹{stats.overdueAmount.toLocaleString('en-IN')}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Parties</p>
                <p className="mt-0.5 text-sm font-bold text-white">{activeCustomers.length}</p>
              </div>
              <div>
                <p className="text-slate-400">Team</p>
                <p className="mt-0.5 text-sm font-bold text-emerald-400">
                  {activeMembers.filter((m: any) => m.status !== 'revoked').length} Staff
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <button
              onClick={() => switchTab('ledger', '/protected/ledger')}
              className="flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm hover:border-slate-300 active:scale-[0.99] transition"
            >
              <span className="rounded-xl bg-slate-100 p-2 text-slate-900 text-base">📒</span>
              <span className="mt-3 text-sm font-bold text-slate-900">Party Ledger</span>
              <span className="text-xs text-slate-500">
                {stats.overdueCount} overdue bills
              </span>
            </button>

            <button
              onClick={() => switchTab('team', '/protected/team')}
              className="flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm hover:border-slate-300 active:scale-[0.99] transition"
            >
              <span className="rounded-xl bg-slate-100 p-2 text-slate-900 text-base">👥</span>
              <span className="mt-3 text-sm font-bold text-slate-900">Staff &amp; Roles</span>
              <span className="text-xs text-slate-500">
                {ctx.role === 'owner' ? 'Manage accountants' : 'View team'}
              </span>
            </button>

            <button
              onClick={() => switchTab('profile', '/protected/profile')}
              className="col-span-2 sm:col-span-1 flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm hover:border-slate-300 active:scale-[0.99] transition"
            >
              <span className="rounded-xl bg-slate-100 p-2 text-slate-900 text-base">🛡️</span>
              <span className="mt-3 text-sm font-bold text-slate-900">UPI &amp; Firm</span>
              <span className="text-xs text-slate-500 truncate max-w-full">
                {upiId || 'Set verified UPI ID'}
              </span>
            </button>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Offline Backup &amp; Access Status
            </p>
            <p className="mt-1.5 text-sm text-slate-700 leading-relaxed">
              Your uploaded Tally/Excel ledger ({activeCustomers.length} parties, {activeInvoices.length} bills) is automatically backed up on this device for offline access.
            </p>
          </div>
        </main>
      )}

      {/* TAB 2: LEDGER */}
      <div className={tab === 'ledger' ? 'block' : 'hidden'}>
        <CollectIQClient
          userId={ctx.businessId}
          businessName={bizName}
          initialUpiId={upiId}
          initialCustomers={activeCustomers}
          initialInvoices={activeInvoices}
          initialPromises={initialPromises}
          initialFollowUps={initialFollowUps}
        />
      </div>

      {/* TAB 3: TEAM & ROLES */}
      {tab === 'team' && (
        <main className="mx-auto max-w-3xl px-4 py-6 space-y-6">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Team &amp; Staff Logins</h1>
            <p className="text-xs text-slate-600 mt-1">
              Add your Accountant or Field Recovery Staff by email. When they log in with that email,
              they automatically enter <strong>{bizName}</strong> with restricted permissions.
            </p>
          </div>

          {ctx.role === 'owner' ? (
            <form
              onSubmit={handleAddStaff}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
            >
              <p className="text-sm font-bold text-slate-900">+ Add Accountant or Collector</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  value={staffName}
                  onChange={(e) => setStaffName(e.target.value)}
                  type="text"
                  placeholder="Staff Name (e.g. Ramesh Ji)"
                  required
                  className="rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                />
                <input
                  value={staffEmail}
                  onChange={(e) => setStaffEmail(e.target.value)}
                  type="email"
                  placeholder="Staff Email Address"
                  required
                  className="rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                />
                <select
                  value={staffRole}
                  onChange={(e) => setStaffRole(e.target.value as 'accountant' | 'collector')}
                  className="rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm bg-white"
                >
                  <option value="accountant">Accountant</option>
                  <option value="collector">Field Collector</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={teamLoading}
                className="w-full sm:w-auto rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {teamLoading ? 'Granting Access...' : 'Grant Staff Access'}
              </button>

              {teamMsg && (
                <p
                  className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                    teamMsg.type === 'ok'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border border-rose-200'
                  }`}
                >
                  {teamMsg.text}
                </p>
              )}
            </form>
          ) : (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-medium text-amber-900">
              Only the Owner (Main Head) can invite or revoke staff members.
            </div>
          )}

          <div className="space-y-2.5">
            {activeMembers.map((m: any) => (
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
                        ? 'bg-emerald-100 text-emerald-800'
                        : m.status === 'invited'
                        ? 'bg-sky-100 text-sky-800'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {m.status}
                  </span>
                  {ctx.role === 'owner' && m.role !== 'owner' && m.status !== 'revoked' && (
                    <button
                      type="button"
                      onClick={() => handleRevokeStaff(m.id)}
                      className="rounded-lg bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-100"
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

      {/* TAB 4: PROFILE & SETTINGS */}
      {tab === 'profile' && (
        <main className="mx-auto max-w-2xl px-4 py-6 space-y-5">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Firm Profile &amp; Security</h1>
            <p className="text-xs text-slate-600 mt-1">
              Payment UPI ID is Owner-locked so staff cannot modify your bank destination.
            </p>
          </div>

          <form
            onSubmit={handleSaveProfile}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
          >
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                Business / Firm Name
              </label>
              <input
                value={bizName}
                onChange={(e) => setBizName(e.target.value)}
                disabled={ctx.role !== 'owner'}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm disabled:bg-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Owner Name
                </label>
                <input
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  disabled={ctx.role !== 'owner'}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Business Phone
                </label>
                <input
                  value={bizPhone}
                  onChange={(e) => setBizPhone(e.target.value)}
                  disabled={ctx.role !== 'owner'}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm disabled:bg-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                Verified Collection UPI ID (Owner-Locked)
              </label>
              <input
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                placeholder="yourfirm@okicici"
                disabled={ctx.role !== 'owner'}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm disabled:bg-slate-100"
              />
            </div>

            {ctx.role === 'owner' && (
              <button
                type="submit"
                disabled={profileSaving}
                className="w-full rounded-xl bg-slate-900 py-3 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {profileSaving ? 'Saving...' : 'Save Firm Details'}
              </button>
            )}

            {profileMsg && (
              <p className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs font-medium text-emerald-800">
                {profileMsg}
              </p>
            )}
          </form>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm flex items-center justify-between text-xs">
            <a href="/privacy" className="font-semibold text-slate-700 underline">
              Privacy Policy
            </a>
            <button
              type="button"
              onClick={async () => {
                if (!confirm('Permanently delete your account and all ledger data?')) return;
                const res = await fetch('/api/delete-account', { method: 'DELETE' });
                if (res.ok) window.location.href = '/';
              }}
              className="font-semibold text-rose-600 underline"
            >
              Delete Account &amp; Data
            </button>
          </div>
        </main>
      )}

      {exitToast && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 rounded-full bg-slate-900/95 px-4 py-2 text-xs font-semibold text-white shadow-lg">
          Press back again to exit CollectIQ
        </div>
      )}

      {/* INSTAGRAM-STYLE FIXED BOTTOM NAVIGATION BAR */}
      <nav
        aria-label="Bottom Navigation"
        className="fixed bottom-0 inset-x-0 z-50 border-t border-slate-200/90 bg-white/95 backdrop-blur-lg pb-[env(safe-area-inset-bottom)]"
      >
        <div className="mx-auto grid max-w-lg grid-cols-4 px-2 py-1.5">
          {[
            {
              key: 'overview' as TabKey,
              url: '/protected',
              label: 'Home',
              icon: (active: boolean) => (
                <svg className="h-5 w-5" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2 : 1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1v-9.5z" />
                </svg>
              ),
            },
            {
              key: 'ledger' as TabKey,
              url: '/protected/ledger',
              label: 'Ledger',
              icon: (active: boolean) => (
                <svg className="h-5 w-5" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2 : 1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              ),
            },
            {
              key: 'team' as TabKey,
              url: '/protected/team',
              label: 'Team',
              icon: (active: boolean) => (
                <svg className="h-5 w-5" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2 : 1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              ),
            },
            {
              key: 'profile' as TabKey,
              url: '/protected/profile',
              label: 'Profile',
              icon: (active: boolean) => (
                <svg className="h-5 w-5" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 2 : 1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5.121 17.804A13.937 13.937 0 0112 16c2.5 0 4.847.655 6.879 1.804M15 10a3 3 0 11-6 0 3 3 0 016 0zm6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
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
                className={`flex flex-col items-center justify-center gap-0.5 rounded-2xl py-1.5 transition active:scale-95 ${
                  active ? 'text-slate-900' : 'text-slate-400 hover:text-slate-700'
                }`}
              >
                <span className={`rounded-full px-3.5 py-1 transition ${active ? 'bg-slate-900 text-white shadow-sm' : ''}`}>
                  {item.icon(active)}
                </span>
                <span className={`text-[10px] tracking-tight ${active ? 'font-bold text-slate-900' : 'font-medium'}`}>
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
