"use client";

export class ApiError extends Error {}

export async function apiFetch<T = unknown>(url: string, init: RequestInit & { json?: unknown; noAuthRedirect?: boolean } = {}): Promise<T> {
  const { json, headers, noAuthRedirect, ...rest } = init;
  const res = await fetch(url, {
    ...rest,
    headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
    credentials: "same-origin",
  });
  if (res.status === 401 && !noAuthRedirect) {
    window.location.href = "/login";
    throw new ApiError("Session expired.");
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`);
  return data as T;
}
