import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import { DataAction } from "@/components/data-actions";
import { SettingsForm } from "@/components/settings-form";
import { Badge, Card, CardHeader, DefList, Notice, PageHeader, Table, Td, Th } from "@/components/ui";
import { CreateUserForm, UsersTable, type AdminUser } from "@/components/user-admin";
import { cn } from "@/lib/shared/cn";
import { can, ROLE_LABELS, type Permission, type Role } from "@/lib/shared/constants";
import { formatDateTime, formatNumber } from "@/lib/shared/format";
import { requirePageUser, type SessionUser } from "@/lib/server/auth";
import { getDataset } from "@/lib/server/dataset";
import { getDb, schema } from "@/lib/server/db";
import { listUsers } from "@/lib/server/queries/contacts";
import { aiConfigured, getSettings } from "@/lib/server/settings";

export const metadata = { title: "Settings" };

type Tab = "rules" | "team" | "data" | "audit";

const TABS: { key: Tab; label: string; permission: Permission | null }[] = [
  { key: "rules", label: "Business rules", permission: null },
  { key: "team", label: "Team & access", permission: "users:manage" },
  { key: "data", label: "Data & demo", permission: "demo:manage" },
  { key: "audit", label: "Audit log", permission: "audit:read" },
];

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const requested = (Array.isArray(params.tab) ? params.tab[0] : params.tab) as Tab | undefined;
  const tab: Tab = TABS.some((t) => t.key === requested) ? (requested as Tab) : "rules";
  const def = TABS.find((t) => t.key === tab)!;
  const allowed = !def.permission || can(user.role, def.permission);

  return (
    <>
      <PageHeader title="Settings" description="Business rules, team access, data management and the audit trail." />
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-line" aria-label="Settings sections">
        {TABS.filter((t) => !t.permission || can(user.role, t.permission) || t.key === tab).map((t) => (
          <Link
            key={t.key}
            href={t.key === "rules" ? "/settings" : `/settings?tab=${t.key}`}
            aria-current={t.key === tab ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium",
              t.key === tab ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {!allowed ? (
        <Notice tone="warn">This section is available to administrators only.</Notice>
      ) : tab === "rules" ? (
        <RulesTab user={user} />
      ) : tab === "team" ? (
        <TeamTab user={user} />
      ) : tab === "data" ? (
        <DataTab user={user} />
      ) : (
        <AuditTab />
      )}
    </>
  );
}

async function RulesTab({ user }: { user: SessionUser }) {
  const s = await getSettings();
  const configured = aiConfigured();
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
      <Card>
        <CardHeader title="Business rules" subtitle="Changes apply immediately: segments, attribution and calling scores are recalculated for live and demo data." />
        <SettingsForm initial={s} readOnly={!can(user.role, "settings:write")} aiConfigured={configured} />
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader title="AI narrative status" />
          <div className="space-y-3 px-5 py-4 text-sm">
            <DefList
              items={[
                ["Server key", configured ? <Badge tone="good">Configured</Badge> : <Badge>Not configured</Badge>],
                ["Enabled in settings", s.aiNarrativeEnabled ? <Badge tone="good">Yes</Badge> : <Badge>No</Badge>],
                ["Model", <span key="m" className="font-mono text-xs">{process.env.ANTHROPIC_MODEL?.trim() || "claude-opus-5-5"}</span>],
                ["In use", configured && s.aiNarrativeEnabled ? "Available in report generation" : "Rule-based narrative only"],
              ]}
            />
            <p className="text-xs leading-relaxed text-muted">
              Every metric, segment, score and attribution is computed by the system. When enabled, the AI only rewrites the weekly-report narrative
              from aggregated figures and campaign, influencer and broker names – never contact names or mobile numbers. Any number in the AI text that
              is not in the computed data causes the AI text to be rejected and the rule-based narrative to be used.
            </p>
          </div>
        </Card>
        <Notice tone="warn">
          Compliance with Indian data-protection law (DPDP Act), WhatsApp Business policies and financial-promotion rules has not been verified by this
          tool. Complete a separate legal and compliance review before production use.
        </Notice>
      </div>
    </div>
  );
}

async function TeamTab({ user }: { user: SessionUser }) {
  const users = await listUsers();
  const rows: AdminUser[] = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    active: u.active,
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
  }));
  const counts = users.reduce<Record<string, number>>((a, u) => ((a[u.role] = (a[u.role] ?? 0) + (u.active ? 1 : 0)), a), {});
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Team members"
          subtitle={Object.entries(counts)
            .map(([r, n]) => `${n} active ${ROLE_LABELS[r as Role] ?? r}`)
            .join(" · ")}
        />
        <UsersTable users={rows} currentUserId={user.id} />
      </Card>
      <Card>
        <CardHeader title="Add a team member" subtitle="Passwords are stored as bcrypt hashes. Changing a role, password or status signs the user out everywhere." />
        <CreateUserForm />
      </Card>
    </div>
  );
}

async function DataTab({ user }: { user: SessionUser }) {
  const s = await getSettings();
  const dataset = await getDataset();
  const db = await getDb();
  const [contactCounts, importCounts] = await Promise.all([
    db
      .select({ dataset: schema.contacts.dataset, n: sql<number>`count(*)::int` })
      .from(schema.contacts)
      .groupBy(schema.contacts.dataset),
    db
      .select({ dataset: schema.imports.dataset, n: sql<number>`count(*)::int` })
      .from(schema.imports)
      .where(eq(schema.imports.status, "completed"))
      .groupBy(schema.imports.dataset),
  ]);
  const count = (rows: { dataset: string; n: number }[], d: string) => Number(rows.find((r) => r.dataset === d)?.n ?? 0);
  const usingPostgres = Boolean(process.env.DATABASE_URL?.trim());

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader title="Demo dataset" subtitle="Synthetic, clearly labelled sample data for training and evaluation" />
        <div className="space-y-4 px-5 py-4 text-sm">
          <p className="text-muted">
            The demo dataset is generated through the real import pipeline from fictional people, numbers, influencers and brokers. It is stored
            separately from live data, shown only in Demo mode with a banner, and never mixed with imported records. Uploads are disabled in demo mode.
          </p>
          <DefList items={[["Demo contacts", formatNumber(count(contactCounts, "demo"))], ["Demo imports", formatNumber(count(importCounts, "demo"))]]} />
          {can(user.role, "demo:manage") ? (
            <div className="flex flex-wrap gap-3">
              <DataAction
                kind="demo-seed"
                url="/api/demo"
                variant="primary"
                label={count(contactCounts, "demo") ? "Regenerate demo data" : "Generate demo data"}
                busyLabel="Generating – this can take 20–30 seconds…"
                confirm="Generate a fresh demo dataset? Existing demo records (including demo call logs and reports) are replaced. Live data is not affected."
              />
              <DataAction
                kind="demo-clear"
                url="/api/demo"
                method="DELETE"
                variant="danger"
                label="Delete demo data"
                confirm="Delete every demo record? Live data is not affected."
              />
            </div>
          ) : null}
          <p className="text-xs text-muted">Switch between live and demo data with the toggle in the top bar.</p>
        </div>
      </Card>

      <Card>
        <CardHeader title="Retention" subtitle="Applied automatically after every import, or on demand" />
        <div className="space-y-4 px-5 py-4 text-sm">
          <DefList
            items={[
              ["Uploaded source files", `deleted after ${formatNumber(s.uploadRetentionDays)} days`],
              ["Raw source-row snapshots", `cleared after ${formatNumber(s.rawRowRetentionDays)} days`],
              ["Import history & summaries", "kept"],
            ]}
          />
          {can(user.role, "data:delete") ? (
            <DataAction
              kind="purge"
              url="/api/data/purge"
              label="Apply retention now"
              busyLabel="Applying retention…"
              confirm="Delete stored upload files and raw source-row snapshots older than the retention periods? This cannot be undone."
            />
          ) : null}
          <p className="text-xs text-muted">
            Individual contacts can be erased (right to erasure) from their profile page; imports can be deleted from Data Imports. Retention periods are
            set under Business rules.
          </p>
        </div>
      </Card>

      <Card>
        <CardHeader title="Recalculate" subtitle={`Rebuild matching, attribution, segments and scores for the ${dataset} dataset`} />
        <div className="space-y-3 px-5 py-4 text-sm">
          <p className="text-muted">
            Recalculation runs automatically after imports, call logs and setting changes. Use this only after restoring a backup or to refresh
            time-based scores (e.g. recency) for a quiet period.
          </p>
          {can(user.role, "settings:write") ? (
            <DataAction kind="recompute" url="/api/data/recompute" label={`Recalculate ${dataset} data`} busyLabel="Recalculating…" />
          ) : null}
        </div>
      </Card>

      <Card>
        <CardHeader title="Storage" />
        <div className="px-5 py-4">
          <DefList
            items={[
              ["Database", usingPostgres ? "PostgreSQL (DATABASE_URL)" : "Embedded PGlite – development / evaluation only"],
              ["Uploaded files", "Server-side storage directory, outside the web root"],
              ["Upload limit", `${formatNumber(Number(process.env.MAX_UPLOAD_MB ?? 25))} MB per file`],
              ["Live contacts", formatNumber(count(contactCounts, "live"))],
              ["Live imports", formatNumber(count(importCounts, "live"))],
            ]}
          />
          {!usingPostgres ? (
            <Notice tone="warn" className="mt-4">
              The embedded database supports a single server process. Set DATABASE_URL to a PostgreSQL database before production use.
            </Notice>
          ) : null}
        </div>
      </Card>
    </div>
  );
}

async function AuditTab() {
  const db = await getDb();
  const rows = await db.select().from(schema.auditLogs).orderBy(desc(schema.auditLogs.createdAt), desc(schema.auditLogs.id)).limit(200);
  return (
    <Card>
      <CardHeader title="Audit log" subtitle="Latest 200 events, newest first. Includes sign-ins, imports, exports, phone reveals, changes and deletions." />
      {!rows.length ? (
        <p className="px-5 py-6 text-sm text-muted">No events recorded yet.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Time (IST)</Th>
              <Th>User</Th>
              <Th>Action</Th>
              <Th>Entity</Th>
              <Th>Details</Th>
              <Th>IP</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const details = r.details ? JSON.stringify(r.details) : "";
              return (
                <tr key={r.id} className="hover:bg-[#fafafa]">
                  <Td className="whitespace-nowrap text-xs text-muted">{formatDateTime(r.createdAt)}</Td>
                  <Td className="text-xs">{r.userEmail ?? "—"}</Td>
                  <Td>
                    <span className="font-mono text-xs">{r.action}</span>
                  </Td>
                  <Td className="whitespace-nowrap text-xs text-muted">
                    {r.entityType ?? "—"}
                    {r.entityId ? <span className="font-mono"> · {r.entityId.length > 12 ? `${r.entityId.slice(0, 8)}…` : r.entityId}</span> : null}
                  </Td>
                  <Td className="max-w-md">
                    <span className="block truncate font-mono text-[11px] text-muted" title={details}>
                      {details ? (details.length > 160 ? `${details.slice(0, 160)}…` : details) : "—"}
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap text-xs text-muted">{r.ip ?? "—"}</Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </Card>
  );
}
