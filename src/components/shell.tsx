"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  BarChart3,
  Database,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Megaphone,
  PhoneCall,
  Settings,
  Users,
  Layers,
  X,
} from "lucide-react";
import { cn } from "@/lib/shared/cn";
import { ROLE_LABELS, type Dataset, type Role } from "@/lib/shared/constants";
import { apiFetch } from "@/lib/client/api";

const NAV = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/campaigns", label: "Campaigns", icon: Megaphone },
  { href: "/segments", label: "Contact Segmentation", icon: Layers },
  { href: "/calling", label: "Calling Intelligence", icon: PhoneCall },
  { href: "/contacts", label: "Contacts", icon: Users },
  { href: "/reports", label: "Reports", icon: FileText },
  { href: "/imports", label: "Data Imports", icon: Database },
  { href: "/settings", label: "Settings", icon: Settings },
];

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav className="flex flex-col gap-0.5 px-3">
      {NAV.map((n) => {
        const active = n.href === "/" ? path === "/" : path.startsWith(n.href);
        const Icon = n.icon;
        return (
          <Link
            key={n.href}
            href={n.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px] font-medium transition-colors",
              active ? "bg-sidebar-2 text-white" : "text-[#a1a1aa] hover:bg-sidebar-2/60 hover:text-white",
            )}
          >
            {active ? <span className="absolute inset-y-1.5 left-0 w-[3px] rounded-r bg-accent" aria-hidden /> : null}
            <Icon size={16} strokeWidth={1.8} />
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}

function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-6 pb-6 pt-5">
      <div className="flex h-7 w-7 items-center justify-center rounded bg-accent text-white">
        <BarChart3 size={15} strokeWidth={2.2} />
      </div>
      <div className="leading-tight">
        <div className="text-[13px] font-semibold tracking-tight text-white">Investohrapher</div>
        <div className="text-[11px] text-[#8b8b94]">Campaign Intelligence</div>
      </div>
    </div>
  );
}

export function AppShell({
  user,
  dataset,
  children,
}: {
  user: { name: string; email: string; role: Role };
  dataset: Dataset;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const [pending, start] = useTransition();

  const switchDataset = (d: Dataset) =>
    start(async () => {
      await apiFetch("/api/dataset", { method: "POST", json: { dataset: d } });
      router.refresh();
    });
  const logout = () =>
    start(async () => {
      await apiFetch("/api/auth/logout", { method: "POST" });
      window.location.href = "/login";
    });

  const sidebar = (
    <div className="flex h-full flex-col">
      <Brand />
      <NavLinks onNavigate={() => setOpen(false)} />
      <div className="mt-auto border-t border-white/5 px-5 py-4">
        <div className="truncate text-[13px] font-medium text-white">{user.name}</div>
        <div className="truncate text-[11px] text-[#8b8b94]">{ROLE_LABELS[user.role]}</div>
        <button onClick={logout} className="mt-3 inline-flex items-center gap-1.5 text-xs text-[#a1a1aa] hover:text-white">
          <LogOut size={13} /> Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 bg-sidebar lg:block">{sidebar}</aside>
      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 bg-sidebar">
            <button className="absolute right-3 top-4 text-white" onClick={() => setOpen(false)} aria-label="Close menu">
              <X size={18} />
            </button>
            {sidebar}
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        {dataset === "demo" ? (
          <div className="no-print bg-[#2a1a00] px-4 py-1.5 text-center text-xs font-medium text-[#ffd48a]">
            DEMO MODE – synthetic sample data, not real customers. Nothing here is mixed with imported records.
          </div>
        ) : null}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-line bg-surface/95 px-4 backdrop-blur lg:px-8">
          <button className="lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu size={20} />
          </button>
          <div className="hidden text-xs text-muted lg:block">All times in IST · Contact data is personal data – handle per policy</div>
          <div className="flex items-center gap-3">
            <div className="flex items-center rounded-md border border-line-strong p-0.5 text-xs" role="group" aria-label="Dataset">
              {(["live", "demo"] as const).map((d) => (
                <button
                  key={d}
                  disabled={pending}
                  onClick={() => d !== dataset && switchDataset(d)}
                  className={cn(
                    "rounded px-2.5 py-1 font-medium capitalize",
                    d === dataset ? (d === "demo" ? "bg-[#b26b00] text-white" : "bg-ink text-white") : "text-muted hover:text-ink",
                  )}
                  aria-pressed={d === dataset}
                >
                  {d === "live" ? "Live data" : "Demo"}
                </button>
              ))}
            </div>
          </div>
        </header>
        <main className="flex-1 px-4 py-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
