"use client";

import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";
import { cn } from "@/lib/shared/cn";
import { formatDayKey, formatNumber, formatPercent } from "@/lib/shared/format";

export const COLORS = {
  good: "#0aac23",
  critical: "#dc3c3d",
  pending: "#c2c2c2",
  blue: "#257de0",
  aqua: "#00b894",
  violet: "#6a4ce2",
  gray: "#9a9aa3",
};
const GRID = "#e7e7e7";
const AXIS = "#c2c2c2";
const TICK = { fill: "#666666", fontSize: 11 };

export interface Series {
  key: string;
  label: string;
  color: string;
}

function TableView({ columns, rows }: { columns: string[]; rows: (string | number)[][] }) {
  return (
    <div className="max-h-72 overflow-auto">
      <table className="w-full text-xs">
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={c} className={cn("sticky top-0 border-b border-line bg-[#fafafa] px-2 py-1.5 font-semibold text-muted", i ? "text-right" : "text-left")}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j} className={cn("border-b border-line px-2 py-1.5", j ? "tabular text-right" : "")}>
                  {typeof v === "number" ? formatNumber(v) : v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ChartCard({
  title,
  subtitle,
  caveat,
  table,
  children,
  empty,
  height = 240,
}: {
  title: string;
  subtitle?: string;
  caveat?: string;
  table: { columns: string[]; rows: (string | number)[][] };
  children: React.ReactNode;
  empty?: boolean;
  height?: number;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");
  return (
    <div className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-4">
        <div>
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          {subtitle ? <p className="mt-0.5 text-xs text-muted">{subtitle}</p> : null}
        </div>
        <div className="flex shrink-0 rounded-md border border-line p-0.5 text-[11px]" role="group" aria-label="View">
          {(["chart", "table"] as const).map((v) => (
            <button key={v} onClick={() => setView(v)} className={cn("rounded px-2 py-0.5 capitalize", view === v ? "bg-ink text-white" : "text-muted")} aria-pressed={view === v}>
              {v}
            </button>
          ))}
        </div>
      </div>
      <div className="px-3 pb-3">
        {empty ? (
          <div className="flex items-center justify-center text-sm text-muted" style={{ height }}>
            No data for the selected filters
          </div>
        ) : view === "chart" ? (
          <div style={{ height }}>{children}</div>
        ) : (
          <TableView {...table} />
        )}
        {caveat ? <p className="px-2 pt-1 text-[11px] text-muted">{caveat}</p> : null}
      </div>
    </div>
  );
}

function Legend({ series }: { series: Series[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 px-2 pb-1 text-[11px] text-muted">
      {series.map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} aria-hidden />
          {s.label}
        </span>
      ))}
    </div>
  );
}

function Tip({ active, payload, label, fmtLabel, valueFormatter }: Pick<Partial<TooltipContentProps<number, string>>, "active" | "payload" | "label"> & { fmtLabel?: (l: string) => string; valueFormatter?: (v: number, key: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-md">
      <div className="mb-1 font-medium text-ink">{fmtLabel ? fmtLabel(String(label)) : String(label)}</div>
      {payload.map((p) => (
        <div key={String(p.dataKey)} className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-muted">
            <span className="h-2 w-2 rounded-sm" style={{ background: p.color }} />
            {p.name}
          </span>
          <span className="tabular text-ink">{valueFormatter ? valueFormatter(Number(p.value), String(p.dataKey)) : formatNumber(Number(p.value))}</span>
        </div>
      ))}
    </div>
  );
}

const dayLabel = (granularity: "day" | "week") => (k: string) => (granularity === "week" ? `Week of ${formatDayKey(k)}` : formatDayKey(k));

export function StackedTimeChart({
  title,
  subtitle,
  data,
  series,
  granularity,
  caveat,
}: {
  title: string;
  subtitle?: string;
  data: Record<string, string | number>[];
  series: Series[];
  granularity: "day" | "week";
  caveat?: string;
}) {
  const fmt = dayLabel(granularity);
  return (
    <ChartCard
      title={title}
      subtitle={subtitle ?? (granularity === "week" ? "Weekly" : "Daily")}
      caveat={caveat}
      empty={!data.length}
      table={{ columns: [granularity === "week" ? "Week of" : "Day", ...series.map((s) => s.label)], rows: data.map((d) => [fmt(String(d.key)), ...series.map((s) => Number(d[s.key] ?? 0))]) }}
    >
      <Legend series={series} />
      <ResponsiveContainer width="100%" height="88%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }} barCategoryGap="18%">
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="key" tickFormatter={(k) => formatDayKey(String(k))} tick={TICK} axisLine={{ stroke: AXIS }} tickLine={false} minTickGap={16} />
          <YAxis tick={TICK} axisLine={false} tickLine={false} allowDecimals={false} />
          <Tooltip cursor={{ fill: "rgba(0,0,0,0.04)" }} content={<Tip fmtLabel={fmt} />} />
          {series.map((s, i) => (
            <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.color} stroke="#fff" strokeWidth={1} radius={i === series.length - 1 ? [3, 3, 0, 0] : 0} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

export function RateLineChart({
  title,
  subtitle,
  data,
  caveat,
}: {
  title: string;
  subtitle?: string;
  data: { key: string; cohort: number; converted: number; rate: number }[];
  caveat?: string;
}) {
  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      caveat={caveat}
      empty={!data.length}
      table={{ columns: ["Week of", "Contacts reached", "Converted", "Rate"], rows: data.map((d) => [formatDayKey(d.key), d.cohort, d.converted, formatPercent(d.rate)]) }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 12, right: 12, left: -8, bottom: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="key" tickFormatter={(k) => formatDayKey(String(k))} tick={TICK} axisLine={{ stroke: AXIS }} tickLine={false} />
          <YAxis tickFormatter={(v) => `${Math.round(v * 100)}%`} tick={TICK} axisLine={false} tickLine={false} />
          <Tooltip
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const d = payload[0].payload as (typeof data)[number];
              return (
                <div className="rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-md">
                  <div className="mb-1 font-medium">Week of {formatDayKey(d.key)}</div>
                  <div>
                    {formatPercent(d.rate)} converted · {formatNumber(d.converted)} of {formatNumber(d.cohort)} reached
                  </div>
                </div>
              );
            }}
          />
          <Line type="monotone" dataKey="rate" stroke={COLORS.blue} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: "#fff", fill: COLORS.blue }} activeDot={{ r: 5 }} />
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

/** Horizontal ranked bars, labelled with value and optional sample size. */
export function RankedBars({
  title,
  subtitle,
  rows,
  valueFormat = "number",
  color = COLORS.blue,
  caveat,
  valueLabel = "Value",
}: {
  title: string;
  subtitle?: string;
  rows: { label: string; value: number; note?: string; color?: string; muted?: boolean }[];
  valueFormat?: "number" | "percent";
  color?: string;
  caveat?: string;
  valueLabel?: string;
}) {
  const max = Math.max(...rows.map((r) => r.value), 0) || 1;
  const fmt = (v: number) => (valueFormat === "percent" ? formatPercent(v) : formatNumber(v));
  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      caveat={caveat}
      empty={!rows.length}
      height={Math.max(120, rows.length * 34 + 8)}
      table={{ columns: ["Item", valueLabel, "Note"], rows: rows.map((r) => [r.label, fmt(r.value), r.note ?? ""]) }}
    >
      <ul className="space-y-1.5 px-2 pt-1">
        {rows.map((r) => (
          <li key={r.label} className="group grid grid-cols-[minmax(110px,38%)_1fr_auto] items-center gap-3 text-xs" title={`${r.label}: ${fmt(r.value)}${r.note ? ` (${r.note})` : ""}`}>
            <span className={cn("truncate", r.muted ? "text-muted" : "text-ink")}>{r.label}</span>
            <span className="h-4 rounded-sm bg-bg">
              <span
                className="block h-4 rounded-r-[3px] transition-opacity group-hover:opacity-80"
                style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%`, background: r.color ?? color, opacity: r.muted ? 0.45 : 1 }}
              />
            </span>
            <span className="tabular whitespace-nowrap text-right text-ink">
              {fmt(r.value)}
              {r.note ? <span className="ml-1.5 text-muted">{r.note}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}

export function Histogram({ title, subtitle, data, color = COLORS.violet, xLabel, caveat }: { title: string; subtitle?: string; data: { bucket: string; count: number }[]; color?: string; xLabel: string; caveat?: string }) {
  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      caveat={caveat}
      empty={!data.some((d) => d.count)}
      table={{ columns: [xLabel, "Converted contacts"], rows: data.map((d) => [d.bucket, d.count]) }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 12, right: 8, left: -16, bottom: 0 }} barCategoryGap="22%">
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="bucket" tick={TICK} axisLine={{ stroke: AXIS }} tickLine={false} interval={0} />
          <YAxis tick={TICK} axisLine={false} tickLine={false} allowDecimals={false} />
          <Tooltip cursor={{ fill: "rgba(0,0,0,0.04)" }} content={<Tip />} />
          <Bar dataKey="count" name="Converted contacts" fill={color} radius={[3, 3, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

/** Part-to-whole: a single segmented bar with direct labels. */
export function PartBar({ title, subtitle, parts, caveat }: { title: string; subtitle?: string; parts: { label: string; value: number; color: string }[]; caveat?: string }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <ChartCard title={title} subtitle={subtitle} caveat={caveat} empty={!total} height={96} table={{ columns: ["Status", "Messages", "Share"], rows: parts.map((p) => [p.label, p.value, formatPercent(total ? p.value / total : 0)]) }}>
      <div className="px-2 pt-2">
        <div className="flex h-5 w-full gap-[2px] overflow-hidden rounded">
          {parts.filter((p) => p.value > 0).map((p) => (
            <div key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} title={`${p.label}: ${formatNumber(p.value)} (${formatPercent(p.value / total)})`} />
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs">
          {parts.map((p) => (
            <span key={p.label} className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm" style={{ background: p.color }} aria-hidden />
              <span className="text-muted">{p.label}</span>
              <span className="tabular font-medium text-ink">{formatNumber(p.value)}</span>
              <span className="tabular text-muted">({formatPercent(total ? p.value / total : 0)})</span>
            </span>
          ))}
        </div>
      </div>
    </ChartCard>
  );
}
