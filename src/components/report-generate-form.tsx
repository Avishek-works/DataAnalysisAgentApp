"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { cn } from "@/lib/shared/cn";
import { inputClass } from "./controls";
import { buttonClass } from "./ui";

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 86400000;

/** IST calendar day (YYYY-MM-DD) `offset` days from today. */
function istDay(offset = 0): string {
  const wall = new Date(Date.now() + IST_OFFSET_MS);
  const d = new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate() + offset));
  return d.toISOString().slice(0, 10);
}

/** Monday-to-Sunday week that ended most recently (IST). */
function lastCompleteWeek(): { from: string; to: string } {
  const wall = new Date(Date.now() + IST_OFFSET_MS);
  const dow = (wall.getUTCDay() + 6) % 7; // 0 = Monday
  return { from: istDay(-dow - 7), to: istDay(-dow - 1) };
}

const dayFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
function label(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  if (!y || !m || !d) return key;
  return dayFmt.format(new Date(Date.UTC(y, m - 1, d)));
}

type Preset = "week" | "7d" | "30d" | "custom";

const PRESETS: { value: Preset; label: string }[] = [
  { value: "week", label: "Last complete week (Mon–Sun)" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "custom", label: "Custom" },
];

export function ReportGenerateForm({
  campaigns,
  influencers,
  brokers,
  aiAvailable,
}: {
  campaigns: { id: string; name: string }[];
  influencers: string[];
  brokers: string[];
  aiAvailable: boolean;
}) {
  const router = useRouter();
  const [week] = useState(() => lastCompleteWeek());
  const [preset, setPreset] = useState<Preset>("week");
  const [customFrom, setCustomFrom] = useState(week.from);
  const [customTo, setCustomTo] = useState(week.to);
  const [campaign, setCampaign] = useState("");
  const [influencer, setInfluencer] = useState("");
  const [broker, setBroker] = useState("");
  const [useAi, setUseAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const range = useMemo(() => {
    switch (preset) {
      case "week":
        return week;
      case "7d":
        // the last seven complete days (today is still in progress)
        return { from: istDay(-7), to: istDay(-1) };
      case "30d":
        return { from: istDay(-30), to: istDay(-1) };
      default:
        return { from: customFrom, to: customTo };
    }
  }, [preset, week, customFrom, customTo]);

  const days = range.from && range.to ? Math.round((Date.parse(range.to) - Date.parse(range.from)) / DAY_MS) + 1 : 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!range.from || !range.to) {
      setError("Choose both a start and an end date.");
      return;
    }
    if (range.from > range.to) {
      setError("The start date must be on or before the end date.");
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{ id: string }>("/api/reports", {
        method: "POST",
        json: {
          from: range.from,
          to: range.to,
          campaign: campaign || null,
          influencer: influencer || null,
          broker: broker || null,
          useAi: aiAvailable && useAi,
        },
      });
      router.push(`/reports/${res.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4 p-5">
      <fieldset>
        <legend className="mb-1.5 text-xs font-medium text-muted">Reporting period</legend>
        <div className="grid gap-1.5">
          {PRESETS.map((p) => (
            <label key={p.value} className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="radio" name="preset" value={p.value} checked={preset === p.value} onChange={() => setPreset(p.value)} className="accent-[#c8102e]" />
              {p.label}
            </label>
          ))}
        </div>
        {preset === "custom" ? (
          <div className="mt-2 flex items-center gap-2">
            <input type="date" aria-label="From" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className={cn(inputClass, "h-8 w-full text-xs")} />
            <span className="text-xs text-muted">to</span>
            <input type="date" aria-label="To" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className={cn(inputClass, "h-8 w-full text-xs")} />
          </div>
        ) : null}
        <p className="mt-2 text-xs text-muted">
          {range.from && range.to ? (
            <>
              {label(range.from)} – {label(range.to)} · {days} day{days === 1 ? "" : "s"}, compared with the previous {days} days
            </>
          ) : (
            "Select dates"
          )}
        </p>
      </fieldset>

      <div className="grid gap-3">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Campaign (optional)</span>
          <select value={campaign} onChange={(e) => setCampaign(e.target.value)} className={cn(inputClass, "w-full")}>
            <option value="">All campaigns</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Influencer (optional)</span>
          <select value={influencer} onChange={(e) => setInfluencer(e.target.value)} className={cn(inputClass, "w-full")}>
            <option value="">All influencers</option>
            {influencers.map((i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Broker / platform (optional)</span>
          <select value={broker} onChange={(e) => setBroker(e.target.value)} className={cn(inputClass, "w-full")}>
            <option value="">All brokers</option>
            {brokers.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className={cn("rounded-md border border-line p-3", !aiAvailable && "bg-bg")}>
        <label className={cn("flex items-start gap-2 text-sm", aiAvailable ? "cursor-pointer" : "cursor-not-allowed text-muted")}>
          <input
            type="checkbox"
            checked={aiAvailable && useAi}
            disabled={!aiAvailable}
            onChange={(e) => setUseAi(e.target.checked)}
            className="mt-0.5 accent-[#c8102e]"
          />
          <span>
            <span className="inline-flex items-center gap-1 font-medium">
              <Sparkles size={13} /> Write the narrative with AI (aggregated figures only)
            </span>
            <span className="mt-0.5 block text-xs text-muted">
              {aiAvailable
                ? "Only aggregated metrics and campaign, influencer and broker names are sent – never contact names or numbers. Any figure the AI writes that is not in the computed data causes its text to be rejected."
                : "An administrator must configure ANTHROPIC_API_KEY and enable AI narrative in Settings. The rule-based narrative is always available."}
            </span>
          </span>
        </label>
      </div>

      {error ? (
        <p className="text-sm text-accent" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={busy} className={cn(buttonClass("primary"), "w-full")}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : null}
        {busy ? (useAi && aiAvailable ? "Generating – the AI narrative can take up to a minute…" : "Generating…") : "Generate report"}
      </button>
    </form>
  );
}
