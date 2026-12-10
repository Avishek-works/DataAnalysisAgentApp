"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/domain/settings";
import { cn } from "@/lib/shared/cn";
import { inputClass } from "./controls";
import { buttonClass } from "./ui";

type NumKey = {
  [K in keyof AppSettings]: AppSettings[K] extends number ? K : never;
}[keyof AppSettings];
type BoolKey = {
  [K in keyof AppSettings]: AppSettings[K] extends boolean ? K : never;
}[keyof AppSettings];

type Field =
  | { kind: "number"; key: NumKey; label: string; min: number; max: number; unit?: string; help: string }
  | { kind: "bool"; key: BoolKey; label: string; help: string; warn?: string }
  | { kind: "dateOrder"; key: "dateOrder"; label: string; help: string };

const GROUPS: { title: string; description: string; fields: Field[] }[] = [
  {
    title: "Segmentation",
    description: "How contacts are assigned to segments A–G. Every contact is in exactly one segment.",
    fields: [
      {
        kind: "number",
        key: "highPriorityMinDelivered",
        label: "Delivered messages for a high-priority follow-up",
        min: 1,
        max: 20,
        unit: "messages",
        help: "Delivered messages needed for a high-priority follow-up (segment B). Fewer delivered messages → potential lead (segment C).",
      },
      {
        kind: "number",
        key: "failureMinFailed",
        label: "Failed attempts before a delivery failure",
        min: 1,
        max: 20,
        unit: "attempts",
        help: "A contact with no delivered message and at least this many failed attempts (all attempts failed) goes to segment E.",
      },
      {
        kind: "bool",
        key: "countSentAsDelivered",
        label: "Treat “sent” without delivery confirmation as delivered",
        help: "Only for vendors that never report delivery.",
        warn: "When on, messages that may never have arrived count towards follow-up thresholds and attribution. Leave off whenever delivery reports are available.",
      },
      {
        kind: "bool",
        key: "countReadAsEngagement",
        label: "Count read receipts as engagement",
        help: "Off by default: a read receipt is not evidence of interest. When on, contacts with read messages move to “Engaged but not converted” (segment D).",
      },
    ],
  },
  {
    title: "Attribution & comparison",
    description: "How registrations are linked to campaigns and how campaigns are compared.",
    fields: [
      {
        kind: "number",
        key: "attributionWindowDays",
        label: "Attribution window",
        min: 1,
        max: 365,
        unit: "days",
        help: "Without a referral code, a registration is only probably attributed to a campaign that delivered a message within this many days before it.",
      },
      {
        kind: "number",
        key: "minSampleSize",
        label: "Minimum sample for ranking",
        min: 5,
        max: 100000,
        unit: "reached contacts",
        help: "Campaigns, influencers and templates below this are shown with their sample size but not ranked or compared.",
      },
    ],
  },
  {
    title: "Calling priority",
    description: "Explainable 0–100 score used to order the calling list.",
    fields: [
      { kind: "number", key: "priorityHighThreshold", label: "High-priority score from", min: 1, max: 100, unit: "points", help: "Scores at or above this are High priority." },
      {
        kind: "number",
        key: "priorityMediumThreshold",
        label: "Medium-priority score from",
        min: 1,
        max: 100,
        unit: "points",
        help: "Scores at or above this (and below the high threshold) are Medium; anything lower is Low. Must be lower than the high threshold.",
      },
      {
        kind: "number",
        key: "notInterestedCooldownDays",
        label: "Cool-down after “Not interested”",
        min: 0,
        max: 365,
        unit: "days",
        help: "Contacts who said they are not interested are kept off calling lists for this long.",
      },
      {
        kind: "number",
        key: "maxUnreachableAttempts",
        label: "Unanswered calls before pausing",
        min: 1,
        max: 20,
        unit: "calls",
        help: "After this many consecutive “Unable to reach” outcomes the contact is no longer suggested for calls.",
      },
    ],
  },
  {
    title: "Dates",
    description: "Interpretation of imported spreadsheets. Times without a zone are read as IST.",
    fields: [
      {
        kind: "dateOrder",
        key: "dateOrder",
        label: "Ambiguous numeric dates",
        help: "Applies to dates such as 04/05/2026 in future imports. Dates that can only be read one way (e.g. 25/12/2026) are always read correctly.",
      },
    ],
  },
  {
    title: "Data retention & privacy",
    description: "Personal data is kept only as long as needed.",
    fields: [
      {
        kind: "number",
        key: "uploadRetentionDays",
        label: "Keep uploaded source files for",
        min: 1,
        max: 3650,
        unit: "days",
        help: "Original uploaded files are deleted afterwards. Import history and imported records remain.",
      },
      {
        kind: "number",
        key: "rawRowRetentionDays",
        label: "Keep raw source-row snapshots for",
        min: 7,
        max: 3650,
        unit: "days",
        help: "Per-row copies of the original spreadsheet values (used for audit and error reports) are cleared afterwards.",
      },
      {
        kind: "bool",
        key: "maskPhonesInExports",
        label: "Mask mobile numbers in data exports",
        help: "Contact and segment exports show masked numbers. Calling-list exports always include full numbers so the team can call.",
      },
    ],
  },
  {
    title: "AI",
    description: "Optional narrative layer for weekly reports.",
    fields: [
      {
        kind: "bool",
        key: "aiNarrativeEnabled",
        label: "Allow AI-written report narratives",
        help: "Requires ANTHROPIC_API_KEY on the server. Only aggregated metrics and campaign, influencer and broker names are sent; any number not present in the computed data causes the AI text to be rejected.",
      },
    ],
  },
];

export function SettingsForm({ initial, readOnly, aiConfigured }: { initial: AppSettings; readOnly: boolean; aiConfigured: boolean }) {
  const router = useRouter();
  const [base, setBase] = useState<AppSettings>(initial);
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (readOnly) return;
    const f = new FormData(e.currentTarget);
    const next = { ...base } as AppSettings;
    const errs: Record<string, string> = {};
    for (const g of GROUPS) {
      for (const field of g.fields) {
        if (field.kind === "number") {
          const raw = String(f.get(field.key) ?? "").trim();
          const n = Number(raw);
          if (!raw || !Number.isInteger(n) || n < field.min || n > field.max) {
            errs[field.key] = `Enter a whole number from ${field.min} to ${field.max}.`;
          } else {
            next[field.key] = n;
          }
        } else if (field.kind === "bool") {
          next[field.key] = f.get(field.key) === "on";
        } else {
          next.dateOrder = f.get("dateOrder") === "MDY" ? "MDY" : "DMY";
        }
      }
    }
    if (!errs.priorityMediumThreshold && !errs.priorityHighThreshold && next.priorityMediumThreshold >= next.priorityHighThreshold) {
      errs.priorityMediumThreshold = "Must be lower than the high-priority threshold.";
    }
    setErrors(errs);
    if (Object.keys(errs).length) {
      setMsg({ ok: false, text: "Please correct the highlighted fields." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ changed?: string[] }>("/api/settings", { method: "PUT", json: next });
      setBase(next);
      const n = res.changed?.length ?? 0;
      setMsg({ ok: true, text: n ? `Saved – segments and scores recalculated (${n} setting${n === 1 ? "" : "s"} changed).` : "Saved – no changes." });
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form key={formKey} onSubmit={onSubmit} noValidate>
      <fieldset disabled={readOnly || busy} className="divide-y divide-line">
        {GROUPS.map((g) => (
          <div key={g.title} className="grid gap-4 px-5 py-5 lg:grid-cols-[240px_1fr]">
            <div>
              <h3 className="text-sm font-semibold">{g.title}</h3>
              <p className="mt-1 text-xs text-muted">{g.description}</p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {g.fields.map((field) => {
                const err = errors[field.key];
                if (field.kind === "bool") {
                  return (
                    <div key={field.key} className="md:col-span-2">
                      <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                        <input type="checkbox" name={field.key} defaultChecked={base[field.key]} className="mt-0.5 accent-[#c8102e]" />
                        <span>
                          <span className="font-medium">{field.label}</span>
                          <span className="mt-0.5 block text-xs text-muted">{field.help}</span>
                          {field.key === "aiNarrativeEnabled" && !aiConfigured ? (
                            <span className="mt-1 block text-xs text-[#8a5200]">ANTHROPIC_API_KEY is not configured on the server, so this has no effect yet.</span>
                          ) : null}
                          {field.warn ? (
                            <span className="mt-1 flex items-start gap-1 text-xs text-[#8a5200]">
                              <AlertTriangle size={12} className="mt-0.5 shrink-0" /> {field.warn}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    </div>
                  );
                }
                if (field.kind === "dateOrder") {
                  return (
                    <label key={field.key} className="block">
                      <span className="mb-1 block text-xs font-medium text-ink">{field.label}</span>
                      <select name="dateOrder" defaultValue={base.dateOrder} className={cn(inputClass, "w-full")}>
                        <option value="DMY">Day first – DD/MM/YYYY (India)</option>
                        <option value="MDY">Month first – MM/DD/YYYY</option>
                      </select>
                      <span className="mt-1 block text-xs text-muted">{field.help}</span>
                    </label>
                  );
                }
                return (
                  <label key={field.key} className="block">
                    <span className="mb-1 block text-xs font-medium text-ink">{field.label}</span>
                    <span className="flex items-center gap-2">
                      <input
                        type="number"
                        name={field.key}
                        min={field.min}
                        max={field.max}
                        step={1}
                        defaultValue={base[field.key]}
                        aria-invalid={Boolean(err)}
                        className={cn(inputClass, "w-28", err && "border-accent")}
                      />
                      {field.unit ? <span className="text-xs text-muted">{field.unit}</span> : null}
                    </span>
                    <span className={cn("mt-1 block text-xs", err ? "text-accent" : "text-muted")}>{err ?? field.help}</span>
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </fieldset>
      {!readOnly ? (
        <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-4">
          <button type="submit" disabled={busy} className={buttonClass("primary")}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : null}
            {busy ? "Saving and recalculating…" : "Save settings"}
          </button>
          <button
            type="button"
            disabled={busy}
            className={buttonClass("ghost")}
            onClick={() => {
              setBase(DEFAULT_SETTINGS);
              setErrors({});
              setFormKey((k) => k + 1);
              setMsg({ ok: true, text: "Defaults loaded – review and save to apply." });
            }}
          >
            Restore defaults
          </button>
          {msg ? <span className={cn("text-sm", msg.ok ? "text-[#0a6b1a]" : "text-accent")}>{msg.text}</span> : null}
        </div>
      ) : (
        <p className="border-t border-line px-5 py-3 text-xs text-muted">Only administrators can change these settings.</p>
      )}
    </form>
  );
}
