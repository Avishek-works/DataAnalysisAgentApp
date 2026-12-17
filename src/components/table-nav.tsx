import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/shared/cn";
import { formatNumber } from "@/lib/shared/format";

type Params = Record<string, string | string[] | undefined>;

export function hrefWith(path: string, params: Params, updates: Record<string, string | number | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === "string" && v) q.set(k, v);
  }
  for (const [k, v] of Object.entries(updates)) {
    if (v === null || v === "") q.delete(k);
    else q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

export function SortTh({
  label,
  col,
  path,
  params,
  defaultSort,
  align = "left",
}: {
  label: string;
  col: string;
  path: string;
  params: Params;
  defaultSort: string;
  align?: "left" | "right";
}) {
  const sort = (params.sort as string) ?? defaultSort;
  const dir = (params.dir as string) ?? "desc";
  const active = sort === col;
  const next = active && dir === "desc" ? "asc" : "desc";
  return (
    <th className={cn("whitespace-nowrap border-b border-line bg-[#fafafa] px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted", align === "right" ? "text-right" : "text-left")}>
      <Link href={hrefWith(path, params, { sort: col, dir: next, page: null })} className={cn("inline-flex items-center gap-1 hover:text-ink", active && "text-ink")} scroll={false}>
        {label}
        {active ? dir === "desc" ? <ArrowDown size={11} /> : <ArrowUp size={11} /> : null}
      </Link>
    </th>
  );
}

export function Pagination({ path, params, page, pageSize, total }: { path: string; params: Params; page: number; pageSize: number; total: number }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(total, page * pageSize);
  const link = "inline-flex h-8 items-center gap-1 rounded-md border border-line-strong bg-surface px-2.5 text-xs font-medium hover:bg-bg";
  const off = "pointer-events-none opacity-40";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs text-muted">
      <span>
        Showing <span className="tabular text-ink">{formatNumber(from)}</span>–<span className="tabular text-ink">{formatNumber(to)}</span> of{" "}
        <span className="tabular text-ink">{formatNumber(total)}</span>
      </span>
      <div className="flex items-center gap-2">
        <Link href={hrefWith(path, params, { page: page - 1 > 1 ? page - 1 : null })} className={cn(link, page <= 1 && off)} aria-disabled={page <= 1} scroll={false}>
          <ChevronLeft size={13} /> Prev
        </Link>
        <span className="tabular">
          Page {page} of {pages}
        </span>
        <Link href={hrefWith(path, params, { page: page + 1 })} className={cn(link, page >= pages && off)} aria-disabled={page >= pages} scroll={false}>
          Next <ChevronRight size={13} />
        </Link>
      </div>
    </div>
  );
}
