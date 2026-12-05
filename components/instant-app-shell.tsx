'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { createClient } from '@/lib/supabase/client';
import CollectIQClient from '@/app/protected/collectiq-client';

type TabKey = 'overview' | 'ledger' | 'team' | 'profile';
type WorkspaceRole = 'owner' | 'accountant' | 'collector';

interface Props {
  userId: string;
  userEmail: string;
}

const ROLE_PILL: Record<string, { label: string; cls: string }> = {
  owner: { label: 'OWNER', cls: 'bg-emerald-500/15 text-emerald-700 border-emerald-300' },
  accountant: { label: 'ACCOUNTANT', cls: 'bg-sky-500/15 text-sky-700 border-sky-300' },
  collector: { label: 'COLLECTOR', cls: 'bg-amber-500/15 text-amber-700 border-amber-300' },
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
  const [exitToast, setExitToast] = useState(false);
  const lastBackPressRef = useRef<number>(0);
  const tabRef = useRef<TabKey>(tab);
  tabRef.current = tab;

  // Workspace & Ledger State (hydrates from localStorage on frame 1 for 0ms startup!)
  const [businessId, setBusinessId] = useState<string>(userId);
  const [role, setRole] = useState<WorkspaceRole>('owner');
  const [bizName, setBizName] = useState<string>(userEmail.split('@')[0] || 'My Business');
  const [ownerName, setOwnerName] = useState<string>('');
  const [bizPhone, setBizPhone] = useState<string>('');
  const [upiId, setUpiId] = useState<string>('');

  const [customers, setCustomers] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [promises, setPromises] = useState<any[]>([]);
  const [followUps, setFollowUps] = useState<any[]>([]);
  const [members, setMembers] = useState<any[]>([]);
  const [dataVersion, setDataVersion] = useState<number>(0);

  // Team Form State
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState<'accountant' | 'collector'>('accountant');
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamMsg, setTeamMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Profile Form State
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // 1. Hydrate from localStorage immediately on mount (0ms startup) + fetch live data in background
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
        // Resolve membership (Owner vs Staff)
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

        // Fetch all business data in ONE parallel Promise.all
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
        const nextCustomers = custRes.data || [];
        const nextInvoices = invRes.data || [];
        const nextPromises = promRes.data || [];
        const nextFollowUps = fuRes.data || [];
        const nextMembers = memRes.data || [];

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

  // Add Accountant / Collector via /api/team
  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (role !== 'owner') return;
    setTeamLoading(true);
    setTeamMsg(null);

    try {
      const res = await fetch('/api/team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          staffName,
          email: staffEmail,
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

  // Revoke Staff via /api/team
  const handleRevokeStaff = async (memberId: string) => {
    if (role !== 'owner') return;
    try {
      const res = await fetch('/api/team', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberId }),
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

  // Save Firm Profile & UPI via /api/profile
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (role !== 'owner') return;
    setProfileSaving(true);
    setProfileMsg(null);

    try {
      const res = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessName: bizName,
          ownerName,
          phone: bizPhone,
          upiId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save profile');

      setDataVersion((v) => v + 1);
      setProfileMsg({ type: 'ok', text: 'Firm profile & verified UPI ID saved!' });
    } catch (err: any) {
      setProfileMsg({ type: 'err', text: err?.message || 'Could not save profile.' });
    } finally {
      setProfileSaving(false);
    }
  };

  const stats = useMemo(() => {
    const today = new Date().toISOString().split('T')[0];
    let totalOutstanding = 0;
    let overdueAmount = 0;
    let overdueCount = 0;

    for (const inv of invoices) {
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
  }, [invoices]);

  const badge = ROLE_PILL[role] || ROLE_PILL.owner;

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-xs font-extrabold text-white">
              CQ
            </div>
            <div className="truncate">
              <p className="text-sm font-bold text-slate-900 truncate leading-tight">
                {bizName}
              </p>
              <p className="text-[11px] text-slate-500 truncate">
                {userEmail} {syncing ? '· Syncing...' : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isOffline && (
              <span className="rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                OFFLINE
              </span>
            )}
            <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold tracking-wider ${badge.cls}`}>
              {badge.label}
            </span>
          </div>
        </div>
      </header>

      {/* TAB 1: HOME (OVERVIEW) */}
      {tab === 'overview' && (
        <main className="mx-auto max-w-5xl px-4 py-5 space-y-5">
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
                type="button"
                onClick={() => switchTab('ledger', '/protected/ledger')}
                className="rounded-2xl bg-white px-4 py-2.5 text-xs font-bold text-slate-900 shadow hover:bg-slate-100 active:scale-95 transition"
              >
                Open Ledger →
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
                <p className="mt-0.5 text-sm font-bold text-white">{customers.length}</p>
              </div>
              <div>
                <p className="text-slate-400">Team</p>
                <p className="mt-0.5 text-sm font-bold text-emerald-400">
                  {members.filter((m) => m.status !== 'revoked').length} Staff
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => switchTab('ledger', '/protected/ledger')}
              className="flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm active:scale-[0.99] transition"
            >
              <span className="rounded-xl bg-slate-100 p-2 text-slate-900 text-base">📒</span>
              <span className="mt-3 text-sm font-bold text-slate-900">Party Ledger</span>
              <span className="text-xs text-slate-500">
                {stats.overdueCount} overdue bills
              </span>
            </button>

            <button
              type="button"
              onClick={() => switchTab('team', '/protected/team')}
              className="flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm active:scale-[0.99] transition"
            >
              <span className="rounded-xl bg-slate-100 p-2 text-slate-900 text-base">👥</span>
              <span className="mt-3 text-sm font-bold text-slate-900">Add Staff</span>
              <span className="text-xs text-slate-500">
                Accountant &amp; Collector
              </span>
            </button>

            <button
              type="button"
              onClick={() => switchTab('profile', '/protected/profile')}
              className="col-span-2 sm:col-span-1 flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm active:scale-[0.99] transition"
            >
              <span className="rounded-xl bg-slate-100 p-2 text-slate-900 text-base">🛡️</span>
              <span className="mt-3 text-sm font-bold text-slate-900">UPI &amp; Firm</span>
              <span className="text-xs text-slate-500 truncate max-w-full">
                {upiId || 'Set verified UPI ID'}
              </span>
            </button>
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
        />
      </div>

      {/* TAB 3: TEAM & ROLES */}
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
                {teamLoading ? 'Adding Staff...' : 'Grant Staff Access'}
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
                        ? 'bg-emerald-100 text-emerald-800'
                        : m.status === 'invited'
                        ? 'bg-sky-100 text-sky-800'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {m.status}
                  </span>
                  {role === 'owner' && m.role !== 'owner' && m.status !== 'revoked' && (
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
                disabled={role !== 'owner'}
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
                  disabled={role !== 'owner'}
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
                  disabled={role !== 'owner'}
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
                disabled={role !== 'owner'}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm disabled:bg-slate-100"
              />
            </div>

            {role === 'owner' && (
              <button
                type="submit"
                disabled={profileSaving}
                className="w-full rounded-xl bg-slate-900 py-3 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {profileSaving ? 'Saving...' : 'Save Firm Details'}
              </button>
            )}

            {profileMsg && (
              <p
                className={`rounded-xl px-3.5 py-2 text-xs font-medium ${
                  profileMsg.type === 'ok'
                    ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border border-rose-200 text-rose-800'
                }`}
              >
                {profileMsg.text}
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
