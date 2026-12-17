"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { cn } from "@/lib/shared/cn";
import { buttonClass } from "./ui";
import { inputClass } from "./controls";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      {children}
    </label>
  );
}

export function LoginForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true);
        setError(null);
        try {
          await apiFetch("/api/auth/login", { method: "POST", noAuthRedirect: true, json: { email: f.get("email"), password: f.get("password") } });
          window.location.href = "/";
        } catch (err) {
          setError((err as Error).message);
          setBusy(false);
        }
      }}
    >
      <Field label="Email">
        <input name="email" type="email" required autoComplete="username" className={cn(inputClass, "w-full")} />
      </Field>
      <Field label="Password">
        <input name="password" type="password" required autoComplete="current-password" className={cn(inputClass, "w-full")} />
      </Field>
      {error ? <p className="text-sm text-accent" role="alert">{error}</p> : null}
      <button disabled={busy} className={cn(buttonClass("primary"), "w-full")}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : null} Sign in
      </button>
    </form>
  );
}

export function SetupForm({ needsToken }: { needsToken: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (f.get("password") !== f.get("confirm")) {
          setError("Passwords do not match.");
          return;
        }
        setBusy(true);
        setError(null);
        try {
          await apiFetch("/api/auth/setup", {
            method: "POST",
            json: { name: f.get("name"), email: f.get("email"), password: f.get("password"), token: f.get("token") || undefined },
          });
          window.location.href = "/";
        } catch (err) {
          setError((err as Error).message);
          setBusy(false);
        }
      }}
    >
      <Field label="Your name">
        <input name="name" required minLength={2} className={cn(inputClass, "w-full")} />
      </Field>
      <Field label="Work email">
        <input name="email" type="email" required className={cn(inputClass, "w-full")} />
      </Field>
      <Field label="Password (10+ characters, letters and numbers)">
        <input name="password" type="password" required minLength={10} autoComplete="new-password" className={cn(inputClass, "w-full")} />
      </Field>
      <Field label="Confirm password">
        <input name="confirm" type="password" required minLength={10} autoComplete="new-password" className={cn(inputClass, "w-full")} />
      </Field>
      {needsToken ? (
        <Field label="Setup token (from the server's SETUP_TOKEN)">
          <input name="token" required className={cn(inputClass, "w-full")} />
        </Field>
      ) : null}
      {error ? <p className="text-sm text-accent" role="alert">{error}</p> : null}
      <button disabled={busy} className={cn(buttonClass("primary"), "w-full")}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : null} Create administrator
      </button>
    </form>
  );
}
