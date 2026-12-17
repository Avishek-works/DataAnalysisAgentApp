"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Loader2, Search } from "lucide-react";
import { cn } from "@/lib/shared/cn";
import { apiFetch } from "@/lib/client/api";
import { buttonClass, type ButtonVariant } from "./ui";

/** Update URL search params (resetting pagination) without a full reload. */
export function useQueryNav() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const set = (updates: Record<string, string | null>, resetPage = true) => {
    const q = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(updates)) {
      if (v === null || v === "") q.delete(k);
      else q.set(k, v);
    }
    if (resetPage) q.delete("page");
    const s = q.toString();
    start(() => router.push(s ? `${pathname}?${s}` : pathname, { scroll: false }));
  };
  return { params, set, pending };
}

export const inputClass =
  "h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-subtle focus:border-ink focus:outline-none disabled:opacity-60";

export function SearchBox({ placeholder = "Search name or mobile…", param = "q" }: { placeholder?: string; param?: string }) {
  const { params, set, pending } = useQueryNav();
  const [v, setV] = useState(params.get(param) ?? "");
  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get(param) ?? "") !== v) set({ [param]: v.trim() || null });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v]);
  return (
    <div className="relative max-w-full">
      <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-subtle" />
      <input value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} aria-label={placeholder} className={cn(inputClass, "w-64 max-w-full pl-8")} />
      {pending ? <Loader2 size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 animate-spin text-subtle" /> : null}
    </div>
  );
}

export function SelectFilter({
  param,
  options,
  allLabel,
  label,
  className,
}: {
  param: string;
  options: { value: string; label: string }[];
  allLabel: string;
  label: string;
  className?: string;
}) {
  const { params, set } = useQueryNav();
  return (
    <select
      aria-label={label}
      value={params.get(param) ?? ""}
      onChange={(e) => set({ [param]: e.target.value || null })}
      className={cn(inputClass, "max-w-full pr-8", className)}
    >
      <option value="">{allLabel}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

const RANGES = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "all", label: "All time" },
];

export function FilterBar({
  campaigns,
  influencers,
  brokers,
  showSegment = true,
  segments,
}: {
  campaigns: { id: string; name: string }[];
  influencers: string[];
  brokers: string[];
  showSegment?: boolean;
  segments?: { value: string; label: string }[];
}) {
  const { params, set, pending } = useQueryNav();
  const custom = Boolean(params.get("from") || params.get("to"));
  const range = custom ? "custom" : params.get("range") ?? "all";
  const anyFilter = ["range", "from", "to", "campaign", "influencer", "broker", "segment"].some((k) => params.get(k));
  return (
    <div className="no-print mb-6 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-2.5">
      <div className="flex flex-wrap items-center rounded-md border border-line-strong p-0.5" role="group" aria-label="Date range">
        {RANGES.map((r) => (
          <button
            key={r.value}
            onClick={() => set({ range: r.value === "all" ? null : r.value, from: null, to: null })}
            className={cn("rounded px-2.5 py-1 text-xs font-medium", range === r.value ? "bg-ink text-white" : "text-muted hover:text-ink")}
            aria-pressed={range === r.value}
          >
            {r.label}
          </button>
        ))}
      </div>
      <input
        type="date"
        aria-label="From date"
        className={cn(inputClass, "h-8 w-36 max-w-full text-xs", custom && "border-ink")}
        value={params.get("from") ?? ""}
        onChange={(e) => set({ from: e.target.value || null, range: null })}
      />
      <span className="text-xs text-muted">to</span>
      <input
        type="date"
        aria-label="To date"
        className={cn(inputClass, "h-8 w-36 max-w-full text-xs", custom && "border-ink")}
        value={params.get("to") ?? ""}
        onChange={(e) => set({ to: e.target.value || null, range: null })}
      />
      <SelectFilter param="campaign" label="Campaign" allLabel="All campaigns" options={campaigns.map((c) => ({ value: c.id, label: c.name }))} className="h-8 max-w-[min(13rem,100%)] text-xs" />
      <SelectFilter param="influencer" label="Influencer" allLabel="All influencers" options={influencers.map((i) => ({ value: i, label: i }))} className="h-8 max-w-[min(12rem,100%)] text-xs" />
      <SelectFilter param="broker" label="Broker" allLabel="All brokers" options={brokers.map((b) => ({ value: b, label: b }))} className="h-8 max-w-[min(10rem,100%)] text-xs" />
      {showSegment && segments ? <SelectFilter param="segment" label="Contact status" allLabel="All contact statuses" options={segments} className="h-8 max-w-[min(12rem,100%)] text-xs" /> : null}
      {anyFilter ? (
        <button
          className="ml-1 text-xs font-medium text-accent hover:underline"
          onClick={() => set({ range: null, from: null, to: null, campaign: null, influencer: null, broker: null, segment: null })}
        >
          Clear filters
        </button>
      ) : null}
      {pending ? <Loader2 size={14} className="ml-auto animate-spin text-subtle" /> : null}
    </div>
  );
}

/** A button that runs an API mutation, optionally after a confirmation prompt. */
export function ActionButton({
  url,
  method = "POST",
  body,
  confirm,
  children,
  variant = "secondary",
  size = "md",
  onDone,
  className,
  successMessage,
}: {
  url: string;
  method?: "POST" | "PATCH" | "DELETE" | "PUT";
  body?: unknown;
  confirm?: string;
  children: React.ReactNode;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  onDone?: (data: unknown) => void;
  className?: string;
  successMessage?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async () => {
    if (confirm && !window.confirm(confirm)) return;
    setBusy(true);
    setMsg(null);
    try {
      const data = await apiFetch(url, { method, json: body ?? {} });
      if (successMessage) setMsg({ ok: true, text: successMessage });
      onDone?.(data);
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button type="button" onClick={run} disabled={busy} className={cn(buttonClass(variant, size), className)}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : null}
        {children}
      </button>
      {msg ? <span className={cn("text-xs", msg.ok ? "text-[#0a6b1a]" : "text-accent")}>{msg.text}</span> : null}
    </span>
  );
}
