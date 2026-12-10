"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { cn } from "@/lib/shared/cn";
import { inputClass } from "./controls";
import { buttonClass } from "./ui";

export interface CampaignFormValues {
  id: string;
  name: string;
  influencer: string | null;
  broker: string | null;
  referralLink: string | null;
  referralCode: string | null;
  template: string | null;
  incentive: string | null;
  status: string;
  startDate: string | null;
  endDate: string | null;
}

export function CampaignForm({ c, canEdit }: { c: CampaignFormValues; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const field = (name: keyof CampaignFormValues, label: string, opts: { type?: string; wide?: boolean; help?: string } = {}) => (
    <label className={cn("block", opts.wide && "md:col-span-2")}>
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      <input name={name} type={opts.type ?? "text"} defaultValue={(c[name] as string) ?? ""} disabled={!canEdit} className={cn(inputClass, "w-full")} />
      {opts.help ? <span className="mt-1 block text-[11px] text-subtle">{opts.help}</span> : null}
    </label>
  );
  return (
    <form
      className="grid gap-4 p-5 md:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const v = (k: string) => (String(f.get(k) ?? "").trim() || null);
        setBusy(true);
        setMsg(null);
        try {
          await apiFetch(`/api/campaigns/${c.id}`, {
            method: "PATCH",
            json: {
              name: v("name") ?? c.name,
              influencer: v("influencer"),
              broker: v("broker"),
              referralLink: v("referralLink"),
              referralCode: v("referralCode"),
              template: v("template"),
              incentive: v("incentive"),
              status: v("status") ?? "active",
              startDate: v("startDate"),
              endDate: v("endDate"),
            },
          });
          setMsg({ ok: true, text: "Saved. Attribution and segments were recalculated." });
          router.refresh();
        } catch (err) {
          setMsg({ ok: false, text: (err as Error).message });
        } finally {
          setBusy(false);
        }
      }}
    >
      {field("name", "Campaign name")}
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-muted">Status</span>
        <select name="status" defaultValue={c.status} disabled={!canEdit} className={cn(inputClass, "w-full")}>
          {["active", "paused", "completed", "draft"].map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </label>
      {field("influencer", "Influencer")}
      {field("broker", "Broker / platform")}
      {field("referralCode", "Referral code", { help: "Used for confirmed attribution when the broker report includes referral codes." })}
      {field("incentive", "Incentive / offer")}
      {field("referralLink", "Referral / tracking link", { wide: true })}
      {field("template", "Message template", { wide: true })}
      {field("startDate", "Start date", { type: "date", help: "Leave empty to use the first message date." })}
      {field("endDate", "End date", { type: "date", help: "Leave empty to use the last message date." })}
      {canEdit ? (
        <div className="flex items-center gap-3 md:col-span-2">
          <button disabled={busy} className={buttonClass("primary")}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : null} Save campaign
          </button>
          {msg ? <span className={cn("text-sm", msg.ok ? "text-[#0a6b1a]" : "text-accent")}>{msg.text}</span> : null}
        </div>
      ) : null}
    </form>
  );
}
