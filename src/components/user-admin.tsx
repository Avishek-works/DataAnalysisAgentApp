"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { KeyRound, Loader2, RefreshCw } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { cn } from "@/lib/shared/cn";
import { ROLE_LABELS, ROLES, type Role } from "@/lib/shared/constants";
import { formatDateTime } from "@/lib/shared/format";
import { inputClass } from "./controls";
import { Badge, buttonClass } from "./ui";

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  lastLoginAt: string | null;
}

function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = new Uint32Array(14);
  crypto.getRandomValues(bytes);
  let pw = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  // guarantee at least one letter and one digit
  if (!/\d/.test(pw)) pw = pw.slice(0, -1) + "7";
  if (!/[A-Za-z]/.test(pw)) pw = "k" + pw.slice(1);
  return pw;
}

export function CreateUserForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form
      className="grid gap-3 p-5 md:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        setBusy(true);
        setMsg(null);
        try {
          await apiFetch("/api/users", {
            method: "POST",
            json: { name: f.get("name"), email: f.get("email"), role: f.get("role"), password },
          });
          setMsg({ ok: true, text: `User created. Share the password through a secure channel.` });
          form.reset();
          router.refresh();
        } catch (err) {
          setMsg({ ok: false, text: (err as Error).message });
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-muted">Full name</span>
        <input name="name" required minLength={2} className={cn(inputClass, "w-full")} />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-muted">Work email</span>
        <input name="email" type="email" required className={cn(inputClass, "w-full")} />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-muted">Role</span>
        <select name="role" defaultValue="caller" className={cn(inputClass, "w-full")}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-[11px] text-subtle">
          Calling team: calling list, contacts, call outcomes. Analyst: plus imports, campaigns, reports, review queue. Administrator: everything incl. users, settings and deletion.
        </span>
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-muted">Initial password (10+ characters, letters and numbers)</span>
        <span className="flex gap-2">
          <input
            name="password"
            required
            minLength={10}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={cn(inputClass, "w-full font-mono")}
          />
          <button type="button" onClick={() => setPassword(generatePassword())} className={buttonClass("secondary")} title="Generate a strong password">
            <RefreshCw size={14} /> Generate
          </button>
        </span>
      </label>
      <div className="flex items-center gap-3 md:col-span-2">
        <button type="submit" disabled={busy} className={buttonClass("primary")}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : null} Create user
        </button>
        {msg ? <span className={cn("text-sm", msg.ok ? "text-[#0a6b1a]" : "text-accent")}>{msg.text}</span> : null}
      </div>
    </form>
  );
}

function UserRow({ u, isSelf }: { u: AdminUser; isSelf: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const patch = async (body: Record<string, unknown>, success: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(`/api/users/${u.id}`, { method: "PATCH", json: body });
      setMsg({ ok: true, text: success });
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr className={cn("hover:bg-[#fafafa]", !u.active && "opacity-60")}>
      <td className="border-b border-line px-3 py-2.5 text-sm">
        <div className="font-medium">
          {u.name} {isSelf ? <span className="text-xs font-normal text-muted">(you)</span> : null}
        </div>
        <div className="text-xs text-muted">{u.email}</div>
      </td>
      <td className="border-b border-line px-3 py-2.5">
        <select
          aria-label={`Role for ${u.name}`}
          value={u.role}
          disabled={busy}
          onChange={(e) => {
            const role = e.target.value as Role;
            if (window.confirm(`Change ${u.name}'s role to ${ROLE_LABELS[role]}? Their current sessions will be signed out.`)) {
              void patch({ role }, "Role updated.");
            }
          }}
          className={cn(inputClass, "h-8 text-xs")}
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </td>
      <td className="border-b border-line px-3 py-2.5">{u.active ? <Badge tone="good">Active</Badge> : <Badge>Deactivated</Badge>}</td>
      <td className="border-b border-line px-3 py-2.5 text-xs text-muted whitespace-nowrap">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "Never"}</td>
      <td className="border-b border-line px-3 py-2.5 text-right">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            className={buttonClass("secondary", "sm")}
            onClick={() => {
              const pw = window.prompt(`New password for ${u.name} (10+ characters, letters and numbers):`, generatePassword());
              if (pw) void patch({ password: pw }, "Password reset. Share it securely; their sessions were signed out.");
            }}
          >
            <KeyRound size={13} /> Reset password
          </button>
          <button
            type="button"
            disabled={busy || isSelf}
            title={isSelf ? "You cannot deactivate your own account" : undefined}
            className={buttonClass(u.active ? "danger" : "secondary", "sm")}
            onClick={() => {
              if (u.active && !window.confirm(`Deactivate ${u.name}? They will be signed out and unable to sign in.`)) return;
              void patch({ active: !u.active }, u.active ? "User deactivated." : "User reactivated.");
            }}
          >
            {u.active ? "Deactivate" : "Reactivate"}
          </button>
        </div>
        {msg ? <div className={cn("mt-1 text-xs", msg.ok ? "text-[#0a6b1a]" : "text-accent")}>{msg.text}</div> : null}
      </td>
    </tr>
  );
}

export function UsersTable({ users, currentUserId }: { users: AdminUser[]; currentUserId: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {["User", "Role", "Status", "Last sign-in", ""].map((h, i) => (
              <th
                key={i}
                className={cn(
                  "whitespace-nowrap border-b border-line bg-[#fafafa] px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted",
                  i === 4 ? "text-right" : "text-left",
                )}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <UserRow key={u.id} u={u} isSelf={u.id === currentUserId} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
