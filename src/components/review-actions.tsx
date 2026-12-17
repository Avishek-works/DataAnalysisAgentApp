"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { cn } from "@/lib/shared/cn";
import { inputClass } from "./controls";
import { buttonClass } from "./ui";

/** Manual resolution of a segment-F item: link to a contact, confirm no match, or accept. */
export function ReviewActions({
  itemId,
  kind,
  status,
  candidates,
  hasRegistration,
}: {
  itemId: string;
  kind: string;
  status: string;
  candidates: { id: string; label: string }[];
  hasRegistration: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pick, setPick] = useState(candidates[0]?.id ?? "");
  const [manual, setManual] = useState("");
  const send = async (json: Record<string, unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await apiFetch(`/api/review/${itemId}`, { method: "POST", json });
      router.refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (status !== "open") {
    return (
      <button disabled={busy} onClick={() => window.confirm("Reopen this item and undo its resolution?") && send({ action: "reopen" })} className={buttonClass("ghost", "sm")}>
        Reopen
      </button>
    );
  }

  return (
    <div className="flex min-w-72 flex-col gap-2">
      {hasRegistration && kind !== "name_conflict" && kind !== "identifier_conflict" ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {candidates.length ? (
            <select value={pick} onChange={(e) => setPick(e.target.value)} className={cn(inputClass, "h-8 max-w-[min(14rem,100%)] text-xs")} aria-label="Candidate contact">
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
              <option value="">Other contact ID…</option>
            </select>
          ) : null}
          {!candidates.length || pick === "" ? (
            <input value={manual} onChange={(e) => setManual(e.target.value.trim())} placeholder="Paste contact ID" className={cn(inputClass, "h-8 w-56 text-xs")} aria-label="Contact ID" />
          ) : null}
          <button
            disabled={busy || !(pick || manual)}
            onClick={() => window.confirm("Link this registration to the selected contact? Only do this after verifying it is the same person.") && send({ action: "link", contactId: pick || manual })}
            className={buttonClass("primary", "sm")}
          >
            {busy ? <Loader2 size={12} className="animate-spin" /> : null} Link
          </button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        {hasRegistration && (kind === "unmatched_registration" || kind === "missing_phone" || kind === "low_confidence_match") ? (
          <button disabled={busy} onClick={() => send({ action: "no_match" })} className={buttonClass("secondary", "sm")}>
            Not a WhatsApp contact
          </button>
        ) : null}
        <button disabled={busy} onClick={() => send({ action: "dismiss" })} className={buttonClass("ghost", "sm")}>
          {kind === "name_conflict" ? "Same person – accept" : "Accept as is"}
        </button>
      </div>
      {err ? <p className="text-xs text-accent">{err}</p> : null}
    </div>
  );
}
