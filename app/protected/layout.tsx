import { getWorkspaceContext } from '@/lib/workspace';
import { WorkspaceNav } from '@/components/workspace-nav';

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await getWorkspaceContext();

  return (
    <div className="min-h-screen bg-slate-50">
      <WorkspaceNav
        businessName={ctx.businessName}
        role={ctx.role}
        userEmail={ctx.userEmail}
      />
      {children}
    </div>
  );
}
