"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { cn } from "@/lib/shared/cn";
import { CALL_OUTCOME_LABELS, type CallOutcome } from "@/lib/shared/constants";
import { formatDate, formatNumber } from "@/lib/shared/format";
import { inputClass } from "./controls";
import { Badge, buttonClass, PriorityBadge } from "./ui";

export interface CallingRow {
  id: string;
  name: string | null;
  maskedPhone: string;
  tier: string;
  score: number;
  reason: string | null;
  nextAction: string | null;
  delivered: number;
  lastMessageAt: string | null;
  campaign: string | null;
  registered: boolean;
  lastCallOutcome: string | null;
  lastCallAt: string | null;
  nextFollowUpAt: string | null;
  followUpDue: boolean;
  assignee: string | null;
}

export function CallingTable({ rows, users, canAssign }: { rows: CallingRow[]; users: { id: string; name: string }[]; canAssign: boolean }) {
  const router = useRouter();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [assignee, setAssignee] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const allOn = rows.length > 0 && rows.every((r) => sel.has(r.id));
  const toggle = (id: string) => setSel((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  return (
    <>
      {canAssign ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-[#fafafa] px-3 py-2 text-xs">
          <span className="text-muted">{sel.size} selected</span>
          <select value={assignee} onChange={(e) => setAssignee(e.target.value)} className={cn(inputClass, "h-8 text-xs")} aria-label="Assign to">
            <option value="">Assign to…</option>
            <option value="__none">Unassign</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </select>
          <button
            disabled={!sel.size || !assignee || busy}
            className={buttonClass("secondary", "sm")}
            onClick={async () => {
              setBusy(true);
              setMsg(null);
              try {
                const r = await apiFetch<{ updated: number }>("/api/calling/assign", { method: "POST", json: { contactIds: [...sel], userId: assignee === "__none" ? null : assignee } });
                setMsg(`${r.updated} contacts updated.`);
                setSel(new Set());
                router.refresh();
              } catch (e) {
                setMsg((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <Loader2 size={12} className="animate-spin" /> : null} Apply
          </button>
          {msg ? <span className="text-muted">{msg}</span> : null}
        </div>
      ) : null}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
              {canAssign ? (
                <th className="w-8 border-b border-line bg-[#fafafa] px-3 py-2">
                  <input type="checkbox" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(rows.map((r) => r.id)))} aria-label="Select all" />
                </th>
              ) : null}
              <th className="border-b border-line bg-[#fafafa] px-3 py-2">Contact</th>
              <th className="border-b border-line bg-[#fafafa] px-3 py-2">Priority</th>
              <th className="border-b border-line bg-[#fafafa] px-3 py-2">Reason</th>
              <th className="border-b border-line bg-[#fafafa] px-3 py-2 text-right">Delivered</th>
              <th className="border-b border-line bg-[#fafafa] px-3 py-2">Last message</th>
              <th className="border-b border-line bg-[#fafafa] px-3 py-2">Campaign</th>
              <th className="border-b border-line bg-[#fafafa] px-3 py-2">Registration</th>
              <th className="border-b border-line bg-[#fafafa] px-3 py-2">Suggested next action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const due = r.followUpDue;
              return (
                <tr key={r.id} className={cn("align-top hover:bg-[#fafafa]", sel.has(r.id) && "bg-accent-soft/40")}>
                  {canAssign ? (
                    <td className="border-b border-line px-3 py-2.5">
                      <input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Select ${r.name ?? "contact"}`} />
                    </td>
                  ) : null}
                  <td className="border-b border-line px-3 py-2.5">
                    <Link href={`/contacts/${r.id}`} className="font-medium hover:underline">{r.name ?? "(no name)"}</Link>
                    <div className="tabular text-xs text-muted">{r.maskedPhone}</div>
                    {r.assignee ? <div className="text-xs text-muted">→ {r.assignee}</div> : null}
                  </td>
                  <td className="border-b border-line px-3 py-2.5">
                    <PriorityBadge tier={r.tier} score={r.score} />
                    {due ? <div className="mt-1"><Badge tone="accent">Follow-up due</Badge></div> : null}
                  </td>
                  <td className="max-w-xs border-b border-line px-3 py-2.5 text-xs">{r.reason}</td>
                  <td className="tabular border-b border-line px-3 py-2.5 text-right">{formatNumber(r.delivered)}</td>
                  <td className="whitespace-nowrap border-b border-line px-3 py-2.5 text-muted">{formatDate(r.lastMessageAt)}</td>
                  <td className="max-w-40 border-b border-line px-3 py-2.5 text-muted">{r.campaign ?? "—"}</td>
                  <td className="border-b border-line px-3 py-2.5">{r.registered ? <Badge tone="good">Registered</Badge> : <Badge>Not registered</Badge>}</td>
                  <td className="max-w-xs border-b border-line px-3 py-2.5 text-xs">
                    <div>{r.nextAction}</div>
                    {r.lastCallOutcome ? (
                      <div className="mt-0.5 text-muted">
                        Last call: {CALL_OUTCOME_LABELS[r.lastCallOutcome as CallOutcome] ?? r.lastCallOutcome} · {formatDate(r.lastCallAt)}
                      </div>
                    ) : null}
                    <Link href={`/contacts/${r.id}#log-call`} className="mt-1 inline-block font-medium text-accent hover:underline">Log call →</Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!rows.length ? <p className="px-4 py-10 text-center text-sm text-muted">No contacts match these filters.</p> : null}
    </>
  );
}
