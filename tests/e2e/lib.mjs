// Shared helpers for the black-box test suites (run against a live `next start`).
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import Papa from "papaparse";

export const BASE = process.env.BASE || "http://localhost:3124";
export const PORT = new URL(BASE).port;
export const OUT = path.resolve("docs/test-report");
export const SAMPLES = path.resolve("samples");
fs.mkdirSync(path.join(OUT, "screens"), { recursive: true });

export const PW = "TestPass12345";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const assert = (c, m) => {
  if (!c) throw new Error(m || "assertion failed");
};
export class Warn extends Error {}
export const warn = (m) => {
  throw new Warn(m);
};

export function readState() {
  try {
    return JSON.parse(fs.readFileSync(path.join(OUT, "state.json"), "utf8"));
  } catch {
    return {};
  }
}
export function writeState(patch) {
  fs.writeFileSync(path.join(OUT, "state.json"), JSON.stringify({ ...readState(), ...patch }, null, 1));
}
export function writeJson(name, data) {
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(data, null, 1));
}

/** Tiny HTTP client with a cookie jar (cookies are replayed verbatim). */
export class Client {
  constructor() {
    this.jar = {};
    this.lastSetCookie = [];
  }
  async req(method, url, { json, form, headers = {} } = {}) {
    const h = { ...headers };
    const c = Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join("; ");
    if (c) h.cookie = c;
    let body;
    if (json !== undefined) {
      h["content-type"] = "application/json";
      body = JSON.stringify(json);
    } else if (form) body = form;
    const t = performance.now();
    const res = await fetch(BASE + url, { method, headers: h, body, redirect: "manual" });
    const sc = res.headers.getSetCookie?.() ?? [];
    this.lastSetCookie = sc;
    for (const s of sc) {
      const kv = s.split(";")[0];
      const i = kv.indexOf("=");
      const k = kv.slice(0, i);
      const v = kv.slice(i + 1);
      if (v === "" || /expires=Thu, 01 Jan 1970/i.test(s) || /max-age=0/i.test(s)) delete this.jar[k];
      else this.jar[k] = v;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      status: res.status,
      headers: res.headers,
      buf,
      ms: Math.round(performance.now() - t),
      get text() {
        return buf.toString("utf8");
      },
      get json() {
        try {
          return JSON.parse(buf.toString("utf8"));
        } catch {
          return null;
        }
      },
    };
  }
  get = (u, o) => this.req("GET", u, o);
  post = (u, json, o) => this.req("POST", u, { json, ...o });
  patch = (u, json, o) => this.req("PATCH", u, { json, ...o });
  put = (u, json, o) => this.req("PUT", u, { json, ...o });
  del = (u, o) => this.req("DELETE", u, o);
  async login(email, password = PW) {
    const r = await this.post("/api/auth/login", { email, password });
    assert(r.status === 200, `login ${email} -> ${r.status} ${r.text.slice(0, 80)}`);
    return this;
  }
  cookies() {
    return Object.entries(this.jar).map(([name, value]) => ({ name, value, url: BASE }));
  }
}

/** Test recorder. Statuses: PASS | FAIL | WARN | SKIP. */
export function suite(name) {
  const results = [];
  async function tc(id, area, title, fn) {
    const t = Date.now();
    let status = "PASS";
    let note = "";
    try {
      const r = await fn();
      if (typeof r === "string") note = r;
    } catch (e) {
      if (e instanceof Warn) {
        status = "WARN";
        note = e.message;
      } else {
        status = "FAIL";
        note = String(e && e.message ? e.message : e).slice(0, 500);
      }
    }
    const row = { id, area, title, status, ms: Date.now() - t, note };
    results.push(row);
    console.log(`${status.padEnd(4)} ${id} ${title}${note ? "  – " + note.slice(0, 110) : ""}`);
  }
  return { results, tc, save: () => writeJson(`results-${name}.json`, results) };
}

export function parseCsv(text) {
  return Papa.parse(text.replace(/^﻿/, ""), { header: true, skipEmptyLines: true }).data;
}

/** Visible text of an HTML document (scripts/styles/comments removed). */
export function txt(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function kpi(html, label) {
  const m = txt(html).match(new RegExp(label + "\\s+([\\d,]+)"));
  return m ? Number(m[1].replace(/,/g, "")) : null;
}

export function listLinks(html, prefix) {
  const re = new RegExp(`href="${prefix}/([0-9a-f-]{36})"[^>]*>([^<]*)<`, "g");
  const out = [];
  const seen = new Set();
  let m;
  while ((m = re.exec(html))) {
    if (!seen.has(m[1])) {
      seen.add(m[1]);
      out.push({ id: m[1], name: m[2] });
    }
  }
  return out;
}

export function procInfo() {
  try {
    const out = execSync(
      `powershell -NoProfile -Command "$p=(Get-NetTCPConnection -LocalPort ${PORT} -State Listen | Select -First 1).OwningProcess; $x=Get-Process -Id $p; '{0} {1}' -f [int]($x.WorkingSet64/1MB), [int]$x.CPU"`,
      { encoding: "utf8" },
    )
      .trim()
      .split(" ");
    return { rssMB: Number(out[0]), cpuSec: Number(out[1]) };
  } catch {
    return null;
  }
}

export const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
export const pctile = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : null;
};

export const SEG_LABEL = {
  converted: "Converted users",
  high_priority: "High-priority follow-ups",
  potential: "Potential leads",
  engaged: "Engaged but not converted",
  delivery_failure: "Delivery failures",
  needs_review: "Unmatched / needs verification",
  opted_out: "Opted out / do not contact",
};
export const DEFAULT_SETTINGS = {
  highPriorityMinDelivered: 2,
  failureMinFailed: 1,
  countSentAsDelivered: false,
  countReadAsEngagement: false,
  attributionWindowDays: 30,
  minSampleSize: 30,
  notInterestedCooldownDays: 60,
  maxUnreachableAttempts: 4,
  priorityHighThreshold: 55,
  priorityMediumThreshold: 30,
  dateOrder: "DMY",
  uploadRetentionDays: 30,
  rawRowRetentionDays: 180,
  maskPhonesInExports: false,
  aiNarrativeEnabled: false,
};
