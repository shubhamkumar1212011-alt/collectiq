import React from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { InstantAppShell } from '@/components/instant-app-shell';

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/auth/login');
  }

  return (
    <>
      <InstantAppShell userId={user.id} userEmail={user.email || ''} />
      <div className="cq-hidden-children">{children}</div>
    </>
  );
}
