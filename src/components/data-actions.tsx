"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { cn } from "@/lib/shared/cn";
import { formatNumber } from "@/lib/shared/format";
import { buttonClass, type ButtonVariant } from "./ui";

type Kind = "demo-seed" | "demo-clear" | "purge" | "recompute";

function describe(kind: Kind, data: Record<string, unknown>): string {
  const n = (k: string) => formatNumber(Number(data[k] ?? 0));
  switch (kind) {
    case "demo-seed":
      return `Demo dataset regenerated with ${n("contacts")} synthetic contacts.`;
    case "demo-clear":
      return "All demo records were deleted. Live data was not touched.";
    case "purge":
      return `Deleted ${n("files")} stored upload file(s) and cleared ${n("rows")} raw source-row snapshot(s).`;
    case "recompute":
      return `Recalculated ${n("contacts")} contacts and ${n("registrations")} registrations in ${n("ms")} ms.`;
  }
}

/** Maintenance action that reports what the server actually did. */
export function DataAction({
  kind,
  url,
  method = "POST",
  confirm,
  label,
  busyLabel,
  variant = "secondary",
}: {
  kind: Kind;
  url: string;
  method?: "POST" | "DELETE";
  confirm?: string;
  label: string;
  busyLabel?: string;
  variant?: ButtonVariant;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div className="flex flex-col items-start gap-1.5">
      <button
        type="button"
        disabled={busy}
        className={buttonClass(variant)}
        onClick={async () => {
          if (confirm && !window.confirm(confirm)) return;
          setBusy(true);
          setMsg(null);
          try {
            const data = await apiFetch<Record<string, unknown>>(url, { method, json: {} });
            setMsg({ ok: true, text: describe(kind, data) });
            router.refresh();
          } catch (err) {
            setMsg({ ok: false, text: (err as Error).message });
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? <Loader2 size={14} className="animate-spin" /> : null}
        {busy ? busyLabel ?? "Working…" : label}
      </button>
      {msg ? <span className={cn("text-xs", msg.ok ? "text-[#0a6b1a]" : "text-accent")}>{msg.text}</span> : null}
    </div>
  );
}
