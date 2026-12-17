import Link from "next/link";
import { cn } from "@/lib/shared/cn";
import { SEGMENT_META, PRIORITY_LABELS, type PriorityTier, type SegmentKey } from "@/lib/shared/constants";

// Server-safe presentational primitives (no hooks).

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.04)]", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardHeader({ title, subtitle, action, className }: { title: React.ReactNode; subtitle?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start justify-between gap-4 border-b border-line px-5 py-3.5", className)}>
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-xs text-muted">{subtitle}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
        {description ? <p className="mt-1 max-w-3xl text-sm text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

const btn = {
  primary: "bg-accent text-white hover:bg-accent-hover border-transparent",
  secondary: "bg-surface text-ink border-line-strong hover:bg-bg",
  ghost: "bg-transparent text-ink border-transparent hover:bg-bg",
  danger: "bg-surface text-accent border-line-strong hover:bg-accent-soft",
  dark: "bg-ink text-white border-transparent hover:bg-black",
};
export type ButtonVariant = keyof typeof btn;

export function buttonClass(variant: ButtonVariant = "secondary", size: "sm" | "md" = "md") {
  return cn(
    "inline-flex items-center justify-center gap-1.5 rounded-md border font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap max-w-full overflow-hidden",
    size === "sm" ? "h-8 px-2.5 text-xs" : "h-9 px-3.5 text-sm",
    btn[variant],
  );
}

export function LinkButton({ href, variant = "secondary", size = "md", children, className, ...rest }: { href: string; variant?: ButtonVariant; size?: "sm" | "md"; children: React.ReactNode; className?: string } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  // API links (exports/downloads) must never be prefetched: a prefetch would run the export and write audit entries.
  if (href.startsWith("/api/")) {
    return (
      <a href={href} className={cn(buttonClass(variant, size), className)} {...rest}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={cn(buttonClass(variant, size), className)} {...rest}>
      {children}
    </Link>
  );
}

export function Badge({ children, tone = "neutral", className }: { children: React.ReactNode; tone?: "neutral" | "accent" | "good" | "warn" | "info" | "dark"; className?: string }) {
  const tones = {
    neutral: "bg-bg text-muted border-line",
    accent: "bg-accent-soft text-accent border-[#f6c9d0]",
    good: "bg-[#e9f7ec] text-[#0a6b1a] border-[#c6e9cd]",
    warn: "bg-[#fff6e5] text-[#8a5200] border-[#f5dfb2]",
    info: "bg-[#eaf2fc] text-[#1b5fae] border-[#cfe0f6]",
    dark: "bg-ink text-white border-ink",
  };
  return <span className={cn("inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap", tones[tone], className)}>{children}</span>;
}

export function SegmentBadge({ segment }: { segment: string }) {
  const m = SEGMENT_META[segment as SegmentKey];
  if (!m) return <Badge>{segment}</Badge>;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-ink">
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: m.color }} aria-hidden />
      {m.short}
    </span>
  );
}

export function PriorityBadge({ tier, score }: { tier: string; score?: number }) {
  const label = PRIORITY_LABELS[tier as PriorityTier] ?? tier;
  const tone = tier === "high" ? "accent" : tier === "medium" ? "warn" : tier === "low" ? "info" : "neutral";
  return (
    <Badge tone={tone}>
      {label}
      {score !== undefined && tier !== "not_eligible" ? <span className="tabular opacity-70">· {score}</span> : null}
    </Badge>
  );
}

export function Stat({ label, value, hint, emphasis }: { label: string; value: React.ReactNode; hint?: React.ReactNode; emphasis?: boolean }) {
  return (
    <Card className="px-4 py-3.5">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className={cn("mt-1 text-2xl font-semibold tracking-tight", emphasis ? "text-accent" : "text-ink")}>{value}</div>
      {hint ? <div className="mt-1 text-xs text-muted">{hint}</div> : null}
    </Card>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 h-10 w-10 rounded-full border border-dashed border-line-strong" aria-hidden />
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      {description ? <p className="mt-1 max-w-md text-sm text-muted">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Notice({ tone = "info", children, className }: { tone?: "info" | "warn" | "accent"; children: React.ReactNode; className?: string }) {
  const tones = {
    info: "border-[#cfe0f6] bg-[#f3f8fe] text-[#1b4f8f]",
    warn: "border-[#f5dfb2] bg-[#fffaf0] text-[#7a4a00]",
    accent: "border-[#f6c9d0] bg-accent-soft text-[#8f0b21]",
  };
  return <div className={cn("rounded-md border px-3.5 py-2.5 text-sm", tones[tone], className)}>{children}</div>;
}

export function Th({ children, className, align = "left" }: { children?: React.ReactNode; className?: string; align?: "left" | "right" }) {
  return (
    <th className={cn("whitespace-nowrap border-b border-line bg-[#fafafa] px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted", align === "right" ? "text-right" : "text-left", className)}>
      {children}
    </th>
  );
}

export function Td({ children, className, align = "left" }: { children?: React.ReactNode; className?: string; align?: "left" | "right" }) {
  return <td className={cn("border-b border-line px-3 py-2.5 align-top text-sm", align === "right" ? "tabular text-right" : "", className)}>{children}</td>;
}

export function Table({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-x-auto", className)}>
      <table className="w-full border-collapse">{children}</table>
    </div>
  );
}

export function DefList({ items }: { items: [React.ReactNode, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(120px,auto)_1fr] gap-x-4 gap-y-2 text-sm">
      {items.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
