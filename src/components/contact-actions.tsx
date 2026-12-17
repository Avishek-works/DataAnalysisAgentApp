"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Copy, Eye, Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { cn } from "@/lib/shared/cn";
import { CALL_OUTCOMES, CALL_OUTCOME_LABELS } from "@/lib/shared/constants";
import { inputClass } from "./controls";
import { buttonClass } from "./ui";

function useMutation() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const lock = useRef(false);
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    if (lock.current) return false; // ignore double-submit while a request is in flight
    lock.current = true;
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      if (ok) setMsg({ ok: true, text: ok });
      router.refresh();
      return true;
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return { busy, msg, run };
}

function Msg({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return <p className={cn("text-xs", msg.ok ? "text-[#0a6b1a]" : "text-accent")} role="status">{msg.text}</p>;
}

/** Masked by default; revealing is audit-logged server-side. */
export function RevealPhone({ contactId, masked }: { contactId: string; masked: string }) {
  const [phone, setPhone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (phone)
    return (
      <span className="inline-flex items-center gap-1.5">
        <span className="tabular font-medium">{phone}</span>
        <button type="button" onClick={() => navigator.clipboard?.writeText(phone.replace(/\s/g, ""))} className="text-muted hover:text-ink" aria-label="Copy number">
          <Copy size={13} />
        </button>
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="tabular">{masked}</span>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const r = await apiFetch<{ phone: string }>(`/api/contacts/${contactId}/phone`);
            setPhone(r.phone);
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
        className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-[11px] text-muted hover:text-ink"
        title="Show full number (logged)"
      >
        {busy ? <Loader2 size={11} className="animate-spin" /> : <Eye size={11} />} Show
      </button>
      {err ? <span className="text-xs text-accent">{err}</span> : null}
    </span>
  );
}

export function CallLogForm({ contactId, disabledReason }: { contactId: string; disabledReason?: string | null }) {
  const { busy, msg, run } = useMutation();
  const [outcome, setOutcome] = useState<string>("unable_to_reach");
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const follow = String(f.get("followUpAt") ?? "");
        const ok = await run(
          () =>
            apiFetch(`/api/contacts/${contactId}/calls`, {
              method: "POST",
              json: {
                outcome,
                notes: String(f.get("notes") ?? ""),
                followUpAt: follow ? new Date(`${follow}T10:00:00+05:30`).toISOString() : null,
              },
            }),
          "Call recorded. Priority recalculated.",
        );
        if (ok) form.reset();
      }}
    >
      {disabledReason ? <p className="rounded-md bg-accent-soft px-3 py-2 text-xs text-[#8f0b21]">{disabledReason}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Outcome</span>
          <select value={outcome} onChange={(e) => setOutcome(e.target.value)} className={cn(inputClass, "w-full")}>
            {CALL_OUTCOMES.map((o) => (
              <option key={o} value={o}>{CALL_OUTCOME_LABELS[o]}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Schedule follow-up (optional)</span>
          <input type="date" name="followUpAt" className={cn(inputClass, "w-full")} />
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-muted">Notes</span>
        <textarea name="notes" rows={2} maxLength={2000} className={cn(inputClass, "h-auto w-full py-2")} placeholder="What was discussed?" />
      </label>
      {outcome === "do_not_contact" ? <p className="text-xs text-accent">This will mark the contact as opted out and remove them from every follow-up list.</p> : null}
      <div className="flex items-center gap-3">
        <button disabled={busy} className={buttonClass("primary", "sm")}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : null} Record call
        </button>
        <Msg msg={msg} />
      </div>
    </form>
  );
}

export function NoteForm({ contactId }: { contactId: string }) {
  const { busy, msg, run } = useMutation();
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const body = String(new FormData(form).get("body") ?? "").trim();
        if (!body) return;
        if (await run(() => apiFetch(`/api/contacts/${contactId}/notes`, { method: "POST", json: { body } }))) form.reset();
      }}
    >
      <textarea name="body" rows={2} maxLength={4000} className={cn(inputClass, "h-auto w-full py-2")} placeholder="Add an internal note…" />
      <div className="flex items-center gap-3">
        <button disabled={busy} className={buttonClass("secondary", "sm")}>Add note</button>
        <Msg msg={msg} />
      </div>
    </form>
  );
}

export function AssignControl({ contactId, users, current, canAssignOthers, selfId }: { contactId: string; users: { id: string; name: string; active: boolean }[]; current: string | null; canAssignOthers: boolean; selfId: string }) {
  const { busy, msg, run } = useMutation();
  const options = canAssignOthers ? users.filter((u) => u.active) : users.filter((u) => u.id === selfId);
  return (
    <div className="space-y-1">
      <select
        disabled={busy}
        value={current ?? ""}
        onChange={(e) => run(() => apiFetch(`/api/contacts/${contactId}`, { method: "PATCH", json: { action: "assign", userId: e.target.value || null } }), "Assignment saved.")}
        className={cn(inputClass, "h-8 w-full text-xs")}
        aria-label="Assigned to"
      >
        <option value="">Unassigned</option>
        {options.map((u) => (
          <option key={u.id} value={u.id}>{u.name}</option>
        ))}
        {current && !options.some((u) => u.id === current) ? <option value={current}>{users.find((u) => u.id === current)?.name ?? "Other"}</option> : null}
      </select>
      <Msg msg={msg} />
    </div>
  );
}

export function FollowUpControl({ contactId, current }: { contactId: string; current: string | null }) {
  const { busy, msg, run } = useMutation();
  return (
    <div className="space-y-1">
      <input
        type="date"
        disabled={busy}
        defaultValue={current ?? ""}
        onChange={(e) =>
          run(
            () =>
              apiFetch(`/api/contacts/${contactId}`, {
                method: "PATCH",
                json: { action: "follow_up", at: e.target.value ? new Date(`${e.target.value}T10:00:00+05:30`).toISOString() : null },
              }),
            "Follow-up saved.",
          )
        }
        className={cn(inputClass, "h-8 w-full text-xs")}
        aria-label="Next follow-up"
      />
      <Msg msg={msg} />
    </div>
  );
}

export function StatusActions({
  contactId,
  optedOut,
  verified,
  converted,
  canVerify,
  canErase,
}: {
  contactId: string;
  optedOut: boolean;
  verified: boolean;
  converted: boolean;
  canVerify: boolean;
  canErase: boolean;
}) {
  const { busy, msg, run } = useMutation();
  const patch = (json: Record<string, unknown>, ok: string) => run(() => apiFetch(`/api/contacts/${contactId}`, { method: "PATCH", json }), ok);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {!optedOut ? (
          <button
            disabled={busy}
            className={buttonClass("danger", "sm")}
            onClick={() => {
              const reason = window.prompt("Record the opt-out. How did the person ask to stop promotional contact?");
              if (reason && reason.trim().length >= 3) patch({ action: "opt_out", reason }, "Opted out.");
            }}
          >
            Record opt-out
          </button>
        ) : canVerify ? (
          <button
            disabled={busy}
            className={buttonClass("secondary", "sm")}
            onClick={() => {
              const reason = window.prompt("Reversing an opt-out requires a verified, lawful reason (e.g. the person explicitly asked to resume). Enter the reason:");
              if (reason && reason.trim().length >= 3) patch({ action: "opt_in", reason }, "Opt-out reversed.");
            }}
          >
            Reverse opt-out
          </button>
        ) : null}
        {canVerify && !converted ? (
          <button
            disabled={busy}
            className={buttonClass("secondary", "sm")}
            onClick={() => {
              const note = window.prompt("Mark as converted only after verifying the registration (e.g. broker confirmation). What did you verify?");
              if (note && note.trim().length >= 3) patch({ action: "verify_converted", note }, "Marked as converted.");
            }}
          >
            Mark converted (verified)
          </button>
        ) : null}
        {canVerify && verified ? (
          <button disabled={busy} className={buttonClass("ghost", "sm")} onClick={() => window.confirm("Remove the manual conversion verification?") && patch({ action: "unverify_converted" }, "Verification removed.")}>
            Undo verification
          </button>
        ) : null}
        {canErase ? (
          <button
            disabled={busy}
            className={buttonClass("danger", "sm")}
            onClick={async () => {
              if (!window.confirm("Permanently erase this contact, its messages, call history, notes and linked registrations? Source-row copies containing the number are redacted. This cannot be undone.")) return;
              const ok = await run(() => apiFetch(`/api/contacts/${contactId}`, { method: "DELETE" }));
              if (ok) window.location.href = "/contacts";
            }}
          >
            Erase contact
          </button>
        ) : null}
      </div>
      <Msg msg={msg} />
    </div>
  );
}
