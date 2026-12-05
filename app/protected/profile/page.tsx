import { createClient } from '@/lib/supabase/server';
import { getWorkspaceContext } from '@/lib/workspace';
import { revalidatePath } from 'next/cache';

export default async function ProfilePage() {
  const ctx = await getWorkspaceContext();

  async function saveProfile(formData: FormData) {
    'use server';
    const current = await getWorkspaceContext();
    if (current.role !== 'owner') return;

    const businessName = String(formData.get('businessName') || '').trim();
    const ownerName = String(formData.get('ownerName') || '').trim();
    const phone = String(formData.get('phone') || '').trim();
    const upiId = String(formData.get('upiId') || '').trim();

    const sb = await createClient();
    await sb
      .from('businesses')
      .update({
        business_name: businessName || current.businessName,
        owner_name: ownerName,
        phone,
        upi_id: upiId,
      })
      .eq('id', current.businessId);

    revalidatePath('/protected');
    revalidatePath('/protected/profile');
    revalidatePath('/protected/ledger');
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Business Profile &amp; Security</h1>
        <p className="text-sm text-slate-600">
          Your collection UPI ID is locked so only the <strong>Owner</strong> can modify payment destinations.
        </p>
      </div>

      <form
        action={saveProfile}
        className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
      >
        <div>
          <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">
            Business / Firm Name
          </label>
          <input
            name="businessName"
            defaultValue={ctx.businessName}
            disabled={ctx.role !== 'owner'}
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm disabled:bg-slate-100"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">
              Owner Name
            </label>
            <input
              name="ownerName"
              defaultValue={ctx.ownerName}
              disabled={ctx.role !== 'owner'}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">
              Business Phone
            </label>
            <input
              name="phone"
              defaultValue={ctx.phone}
              disabled={ctx.role !== 'owner'}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm disabled:bg-slate-100"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">
            Verified Collection UPI ID (Owner-Locked)
          </label>
          <input
            name="upiId"
            defaultValue={ctx.upiId}
            placeholder="yourbusiness@okicici"
            disabled={ctx.role !== 'owner'}
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm disabled:bg-slate-100"
          />
        </div>

        {ctx.role === 'owner' && (
          <button
            type="submit"
            className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Save Business Profile
          </button>
        )}
      </form>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm flex items-center justify-between text-sm">
        <a href="/privacy" className="font-medium text-slate-700 underline">
          View CollectIQ Privacy Policy
        </a>
        <span className="text-xs text-slate-500">Signed in as {ctx.userEmail}</span>
      </div>
    </main>
  );
}
