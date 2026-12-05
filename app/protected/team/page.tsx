import { createClient } from '@/lib/supabase/server';
import { getWorkspaceContext } from '@/lib/workspace';
import { revalidatePath } from 'next/cache';

export default async function TeamPage() {
  const ctx = await getWorkspaceContext();
  const supabase = await createClient();

  const { data: members } = await supabase
    .from('business_members')
    .select('*')
    .eq('business_id', ctx.businessId)
    .order('created_at', { ascending: true });

  async function inviteStaff(formData: FormData) {
    'use server';
    const current = await getWorkspaceContext();
    if (current.role !== 'owner') return;

    const invitedEmail = String(formData.get('email') || '').trim().toLowerCase();
    const staffName = String(formData.get('staffName') || '').trim();
    const role = String(formData.get('role') || 'accountant');

    if (!invitedEmail || !['accountant', 'collector'].includes(role)) return;

    const sb = await createClient();
    await sb.from('business_members').upsert(
      {
        business_id: current.businessId,
        invited_email: invitedEmail,
        staff_name: staffName || invitedEmail.split('@')[0],
        role,
        status: 'invited',
      },
      { onConflict: 'business_id,invited_email' }
    );
    revalidatePath('/protected/team');
  }

  async function revokeStaff(formData: FormData) {
    'use server';
    const current = await getWorkspaceContext();
    if (current.role !== 'owner') return;

    const memberId = String(formData.get('memberId') || '');
    if (!memberId) return;

    const sb = await createClient();
    await sb
      .from('business_members')
      .update({ status: 'revoked' })
      .eq('id', memberId)
      .eq('business_id', current.businessId)
      .neq('role', 'owner');

    revalidatePath('/protected/team');
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Team &amp; Staff Access</h1>
        <p className="text-sm text-slate-600">
          Assign separate logins to your Accountant or Field Recovery Staff. When they sign in with
          their invited email, they automatically join <strong>{ctx.businessName}</strong> with restricted permissions.
        </p>
      </div>

      {ctx.role === 'owner' ? (
        <form
          action={inviteStaff}
          className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900">Add Staff Member</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              name="staffName"
              type="text"
              placeholder="Staff Name (e.g. Ramesh Ji)"
              required
              className="rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
            <input
              name="email"
              type="email"
              placeholder="Staff Email Address"
              required
              className="rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
            <select
              name="role"
              defaultValue="accountant"
              className="rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm bg-white"
            >
              <option value="accountant">Accountant (Upload &amp; Reminders)</option>
              <option value="collector">Field Collector (Recovery &amp; UTRs)</option>
            </select>
          </div>
          <button
            type="submit"
            className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Grant Staff Access
          </button>
        </form>
      ) : (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Only the <strong>Owner (Main Head)</strong> can add or revoke team members.
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Name</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Status</th>
              {ctx.role === 'owner' && <th className="px-4 py-3 text-right">Action</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(members || []).map((m: any) => (
              <tr key={m.id}>
                <td className="px-4 py-3 font-medium text-slate-900">{m.staff_name || '—'}</td>
                <td className="px-4 py-3 text-slate-600">{m.invited_email}</td>
                <td className="px-4 py-3 uppercase text-xs font-semibold text-slate-800">{m.role}</td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      m.status === 'active'
                        ? 'bg-emerald-100 text-emerald-800'
                        : m.status === 'invited'
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {m.status}
                  </span>
                </td>
                {ctx.role === 'owner' && (
                  <td className="px-4 py-3 text-right">
                    {m.role !== 'owner' && m.status !== 'revoked' && (
                      <form action={revokeStaff}>
                        <input type="hidden" name="memberId" value={m.id} />
                        <button
                          type="submit"
                          className="text-xs font-semibold text-rose-600 hover:underline"
                        >
                          Revoke
                        </button>
                      </form>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
