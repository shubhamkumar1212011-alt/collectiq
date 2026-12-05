'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { WorkspaceRole } from '@/lib/workspace';

interface Props {
  businessName: string;
  role: WorkspaceRole;
  userEmail: string;
}

const ROLE_BADGE: Record<WorkspaceRole, { label: string; color: string }> = {
  owner: { label: 'Owner (Head)', color: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  accountant: { label: 'Accountant', color: 'bg-blue-100 text-blue-800 border-blue-200' },
  collector: { label: 'Field Collector', color: 'bg-amber-100 text-amber-800 border-amber-200' },
};

export function WorkspaceNav({ businessName, role, userEmail }: Props) {
  const pathname = usePathname();
  const badge = ROLE_BADGE[role] || ROLE_BADGE.owner;

  const links = [
    { href: '/protected', label: 'Overview' },
    { href: '/protected/ledger', label: 'Party Ledger' },
    { href: '/protected/team', label: 'Team & Roles' },
    { href: '/protected/profile', label: 'Profile' },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-3">
          <Link href="/protected" className="text-lg font-bold tracking-tight text-slate-900">
            CollectIQ
          </Link>
          <span className="hidden sm:inline text-slate-300">|</span>
          <span className="text-sm font-medium text-slate-700 truncate max-w-[180px]">
            {businessName}
          </span>
          <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badge.color}`}>
            {badge.label}
          </span>
        </div>

        <nav className="flex items-center gap-1.5 overflow-x-auto">
          {links.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  active
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="hidden lg:block text-xs text-slate-500">{userEmail}</div>
      </div>
    </header>
  );
}
