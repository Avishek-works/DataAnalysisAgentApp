import { BarChart3 } from "lucide-react";

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_520px]">
      <div className="hidden flex-col justify-between bg-sidebar p-12 text-white lg:flex">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded bg-accent">
            <BarChart3 size={16} />
          </div>
          <span className="text-sm font-semibold">Investohrapher</span>
        </div>
        <div className="max-w-lg">
          <div className="mb-4 h-[3px] w-10 bg-accent" />
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">Campaign intelligence for referral-driven account growth.</h2>
          <p className="mt-4 text-sm leading-relaxed text-[#a1a1aa]">
            Unify WhatsApp sending, delivery and broker registration reports into one view of every contact, then focus calling
            effort where the evidence points.
          </p>
        </div>
        <p className="text-xs text-[#6b6b76]">Internal tool · Contains personal data · Access is logged</p>
      </div>
      <div className="flex items-center justify-center bg-bg p-6">
        <div className="w-full max-w-sm">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          <p className="mb-6 mt-1 text-sm text-muted">{subtitle}</p>
          <div className="rounded-lg border border-line bg-surface p-6 shadow-sm">{children}</div>
        </div>
      </div>
    </div>
  );
}
