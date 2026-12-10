"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, CircleCheck, Download, FileSpreadsheet, LoaderCircle, RotateCcw, TriangleAlert, Upload } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { FIELDS } from "@/lib/domain/fields";
import { cn } from "@/lib/shared/cn";
import { REPORT_TYPE_LABELS, REPORT_TYPES, type ReportType } from "@/lib/shared/constants";
import { formatDateTime, formatNumber } from "@/lib/shared/format";
import { inputClass } from "./controls";
import { Badge, Card, CardHeader, Notice, Table, Td, Th, buttonClass } from "./ui";

// ---------------------------------------------------------------------------
// API shapes (mirrors src/lib/server/ingest/service.ts and importer.ts)
// ---------------------------------------------------------------------------

type Mapping = Record<string, string | null>;

interface SheetInfo {
  name: string;
  headerRow: number; // 0-based
  columns: string[];
  rowCount: number;
}

interface FieldMatch {
  field: string;
  column: string | null;
  confidence: number;
}

interface PreviewResult {
  total: number;
  valid: number;
  invalid: number;
  review: number;
  duplicateInFile: number;
  alreadyImported: number;
  blank: number;
  topIssues: { issue: string; count: number }[];
  sample: { rowNumber: number; fields: Record<string, string | null>; issues: string[]; fatal: string | null }[];
}

interface UploadAnalysis {
  importId: string;
  fileName: string;
  sheets: SheetInfo[];
  sheet: string;
  reportType: ReportType;
  typeConfident: boolean;
  typeScores: Record<ReportType, number>;
  mapping: Mapping;
  matches: FieldMatch[];
  duplicateOf: { id: string; fileName: string; createdAt: string } | null;
  preview: PreviewResult;
}

interface RemapResult {
  sheet: SheetInfo;
  mapping: Mapping;
  matches: FieldMatch[];
  preview: PreviewResult;
}

interface ImportStatus {
  id: string;
  status: string;
  fileName: string;
  reportType: string | null;
  totalRows: number;
  importedRows: number;
  updatedRows: number;
  duplicateRows: number;
  invalidRows: number;
  reviewRows: number;
  blankRows: number;
  error: string | null;
}

type Step = "upload" | "map" | "importing" | "done";

const ACCEPT = ".xlsx,.xls,.csv";
const EXTENSIONS = [".xlsx", ".xls", ".csv"];

/** Field key → key used in the normalised preview sample. */
function sampleKey(type: ReportType, field: string): string {
  if (field === "campaign") return type === "registration" ? "campaignRef" : "campaignName";
  return field;
}

function showValue(v: string | null | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  if (v === "true") return "yes";
  if (v === "false") return "";
  if (v.startsWith("invalid:")) return `invalid (${v.slice(8)})`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return formatDateTime(v);
  return v;
}

function StepBar({ step }: { step: Step }) {
  const steps: { key: Step[]; label: string }[] = [
    { key: ["upload"], label: "Upload file" },
    { key: ["map"], label: "Map & validate" },
    { key: ["importing", "done"], label: "Import" },
  ];
  const current = steps.findIndex((s) => s.key.includes(step));
  return (
    <ol className="mb-5 flex flex-wrap items-center gap-2 text-xs" aria-label="Import steps">
      {steps.map((s, i) => (
        <li key={s.label} className="flex items-center gap-2">
          <span
            className={cn(
              "flex h-5 w-5 items-center justify-center rounded-full border text-[11px] font-semibold",
              i < current ? "border-ink bg-ink text-white" : i === current ? "border-accent bg-accent text-white" : "border-line-strong text-muted",
            )}
            aria-current={i === current ? "step" : undefined}
          >
            {i + 1}
          </span>
          <span className={cn(i === current ? "font-semibold text-ink" : "text-muted")}>{s.label}</span>
          {i < steps.length - 1 ? <span className="mx-1 h-px w-8 bg-line-strong" aria-hidden /> : null}
        </li>
      ))}
    </ol>
  );
}

function Tile({ label, value, tone = "neutral", hint }: { label: string; value: number; tone?: "neutral" | "bad" | "warn" | "good"; hint?: string }) {
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2.5">
      <div className="text-[11px] font-medium text-muted">{label}</div>
      <div
        className={cn(
          "tabular mt-0.5 text-lg font-semibold",
          tone === "bad" && value > 0 && "text-accent",
          tone === "warn" && value > 0 && "text-[#8a5200]",
          tone === "good" && "text-[#0a6b1a]",
        )}
      >
        {formatNumber(value)}
      </div>
      {hint ? <div className="text-[11px] text-subtle">{hint}</div> : null}
    </div>
  );
}

function MatchBadge({ column, manual, match, required }: { column: string | null; manual: boolean; match?: FieldMatch; required?: boolean }) {
  if (!column) return required ? <Badge tone="accent">required</Badge> : <span className="text-xs text-subtle">—</span>;
  if (manual) return <Badge tone="info">manual</Badge>;
  if (match && match.column === column && match.confidence >= 0.9) return <Badge tone="good">exact</Badge>;
  if (match && match.column === column && match.confidence >= 0.6) return <Badge tone="warn">likely</Badge>;
  return <Badge>set</Badge>;
}

export function ImportWizard({ maxUploadMb = 25 }: { maxUploadMb?: number }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("upload");
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const [analysis, setAnalysis] = useState<UploadAnalysis | null>(null);
  const [sheets, setSheets] = useState<SheetInfo[]>([]);
  const [sheetName, setSheetName] = useState("");
  const [reportType, setReportType] = useState<ReportType>("message");
  const [headerRow, setHeaderRow] = useState(0);
  const [headerInput, setHeaderInput] = useState("1");
  const [mapping, setMapping] = useState<Mapping>({});
  const [matches, setMatches] = useState<FieldMatch[]>([]);
  const [manual, setManual] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState<"remap" | "preview" | "commit" | null>(null);

  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [pollWarning, setPollWarning] = useState(false);

  const sheet = sheets.find((s) => s.name === sheetName) ?? sheets[0];
  const fields = FIELDS[reportType];
  const matchByField = useMemo(() => new Map(matches.map((m) => [m.field, m])), [matches]);
  const missingRequired = fields.filter((f) => f.required && !mapping[f.key]);
  const columnUse = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of fields) {
      const c = mapping[f.key];
      if (c) m.set(c, (m.get(c) ?? 0) + 1);
    }
    return m;
  }, [fields, mapping]);

  const setHeader = (row: number) => {
    setHeaderRow(row);
    setHeaderInput(String(row + 1));
  };

  const reset = () => {
    setStep("upload");
    setError(null);
    setAnalysis(null);
    setSheets([]);
    setMapping({});
    setMatches([]);
    setManual(new Set());
    setPreview(null);
    setStale(false);
    setStatus(null);
    setPollWarning(false);
  };

  // -------------------------------------------------------------------------
  // Step 1: upload
  // -------------------------------------------------------------------------
  const upload = async (file: File) => {
    setError(null);
    const dot = file.name.lastIndexOf(".");
    const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : "";
    if (!EXTENSIONS.includes(ext)) {
      setError("Only .xlsx, .xls and .csv files are accepted.");
      return;
    }
    if (file.size === 0) {
      setError("The file is empty.");
      return;
    }
    if (file.size > maxUploadMb * 1024 * 1024) {
      setError(`The file is larger than the ${maxUploadMb} MB limit.`);
      return;
    }
    setUploading(file.name);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/imports", { method: "POST", body: fd, credentials: "same-origin" });
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      const data = (await res.json().catch(() => ({}))) as Partial<UploadAnalysis> & { error?: string };
      if (!res.ok) throw new Error(data.error ?? `Upload failed (${res.status}).`);
      const a = data as UploadAnalysis;
      const info = a.sheets.find((s) => s.name === a.sheet) ?? a.sheets[0];
      setAnalysis(a);
      setSheets(a.sheets);
      setSheetName(info?.name ?? a.sheet);
      setReportType(a.reportType);
      setHeader(info?.headerRow ?? 0);
      setMapping(a.mapping);
      setMatches(a.matches);
      setManual(new Set());
      setPreview(a.preview);
      setStale(false);
      setStep("map");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(null);
    }
  };

  // -------------------------------------------------------------------------
  // Step 2: mapping & validation
  // -------------------------------------------------------------------------
  const remap = async (next: { sheet?: string; reportType?: ReportType; headerRow?: number | null }) => {
    if (!analysis) return;
    const body = {
      sheet: next.sheet ?? sheetName,
      reportType: next.reportType ?? reportType,
      // null → let the server auto-detect the header row (used when switching sheets)
      headerRow: next.headerRow === null ? undefined : (next.headerRow ?? headerRow),
    };
    setBusy("remap");
    setError(null);
    try {
      const r = await apiFetch<RemapResult>(`/api/imports/${analysis.importId}/remap`, { method: "POST", json: body });
      setSheetName(r.sheet.name);
      setReportType(body.reportType);
      setSheets((prev) => prev.map((s) => (s.name === r.sheet.name ? r.sheet : s)));
      setHeader(r.sheet.headerRow);
      setMapping(r.mapping);
      setMatches(r.matches);
      setManual(new Set());
      setPreview(r.preview);
      setStale(false);
    } catch (e) {
      setError((e as Error).message);
      setHeaderInput(String(headerRow + 1));
    } finally {
      setBusy(null);
    }
  };

  const mappingBody = () => ({ sheet: sheetName, headerRow, reportType, mapping });

  const validate = async () => {
    if (!analysis) return;
    setBusy("preview");
    setError(null);
    try {
      const p = await apiFetch<PreviewResult>(`/api/imports/${analysis.importId}/preview`, { method: "POST", json: mappingBody() });
      setPreview(p);
      setStale(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const setField = (field: string, column: string | null) => {
    setMapping((m) => ({ ...m, [field]: column }));
    setManual((s) => new Set(s).add(field));
    setStale(true);
  };

  const applyHeaderRow = () => {
    const n = Number.parseInt(headerInput, 10);
    if (!Number.isFinite(n) || n < 1 || n > 51) {
      setHeaderInput(String(headerRow + 1));
      return;
    }
    if (n - 1 !== headerRow) void remap({ headerRow: n - 1 });
  };

  // -------------------------------------------------------------------------
  // Step 3: commit + poll
  // -------------------------------------------------------------------------
  const startImport = async () => {
    if (!analysis) return;
    setBusy("commit");
    setError(null);
    try {
      await apiFetch(`/api/imports/${analysis.importId}/commit`, { method: "POST", json: mappingBody() });
      setStatus(null);
      setPollWarning(false);
      setStep("importing");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const importId = analysis?.importId;
  useEffect(() => {
    if (step !== "importing" || !importId) return;
    let cancelled = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const s = await apiFetch<ImportStatus>(`/api/imports/${importId}`);
        if (cancelled) return;
        failures = 0;
        setPollWarning(false);
        setStatus(s);
        if (s.status === "completed" || s.status === "failed") {
          setStep("done");
          return;
        }
      } catch {
        failures++;
        if (failures >= 3 && !cancelled) setPollWarning(true);
      }
      if (!cancelled) timer = setTimeout(tick, 1500);
    };
    timer = setTimeout(tick, 800);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [step, importId]);

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------
  const sampleFields = fields.filter((f) => mapping[f.key]).slice(0, 6);
  const issueTotal = status ? status.invalidRows + status.reviewRows + status.duplicateRows + status.updatedRows : 0;

  return (
    <div className="min-w-0">
      <StepBar step={step} />
      {error ? (
        <Notice tone="accent" className="mb-4">
          <span className="inline-flex items-start gap-2">
            <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden />
            <span role="alert">{error}</span>
          </span>
        </Notice>
      ) : null}

      {step === "upload" ? (
        <Card>
          <CardHeader title="Upload a report" subtitle="WhatsApp message report, WhatsApp delivery / failure report or broker registration report" />
          <div className="p-5">
            <label
              onDragOver={(e) => {
                e.preventDefault();
                if (!uploading) setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const f = e.dataTransfer.files?.[0];
                if (f && !uploading) void upload(f);
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-14 text-center transition-colors",
                dragging ? "border-accent bg-accent-soft/40" : "border-line-strong bg-[#fafafa] hover:border-ink",
                uploading && "pointer-events-none opacity-80",
              )}
            >
              <input
                type="file"
                accept={ACCEPT}
                className="sr-only"
                disabled={Boolean(uploading)}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void upload(f);
                  e.target.value = "";
                }}
              />
              {uploading ? (
                <>
                  <LoaderCircle size={28} className="mb-3 animate-spin text-muted" aria-hidden />
                  <div className="text-sm font-medium text-ink">Uploading and analysing {uploading}…</div>
                  <div className="mt-1 text-xs text-muted">Reading sheets, detecting the report type and proposing a column mapping.</div>
                </>
              ) : (
                <>
                  <Upload size={28} className="mb-3 text-muted" aria-hidden />
                  <div className="text-sm font-medium text-ink">Drag a file here, or click to choose</div>
                  <div className="mt-1 text-xs text-muted">.xlsx or .csv · up to {maxUploadMb} MB · nothing is imported until you confirm</div>
                </>
              )}
            </label>
          </div>
        </Card>
      ) : null}

      {step === "map" && analysis && sheet ? (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <FileSpreadsheet size={18} className="shrink-0 text-muted" aria-hidden />
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">{analysis.fileName}</div>
                  <div className="text-xs text-muted">
                    {formatNumber(sheet.rowCount)} data rows in “{sheet.name}” · {sheet.columns.length} columns · header on row {headerRow + 1}
                  </div>
                </div>
              </div>
              <button type="button" onClick={reset} className={buttonClass("ghost", "sm")} disabled={busy !== null}>
                <ArrowLeft size={13} /> Choose another file
              </button>
            </div>
          </Card>

          {analysis.duplicateOf ? (
            <Notice tone="warn">
              This exact file was already imported on {formatDateTime(analysis.duplicateOf.createdAt)} ({analysis.duplicateOf.fileName}). Importing it again is safe:
              its rows will be detected as duplicates and nothing will be double counted.{" "}
              <Link href={`/imports/${analysis.duplicateOf.id}`} className="font-medium underline">
                View that import
              </Link>
            </Notice>
          ) : null}

          <Card>
            <CardHeader title="Report settings" subtitle="Check that the report type and header row were detected correctly" />
            <div className="grid gap-4 p-5 md:grid-cols-3">
              {sheets.length > 1 ? (
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-muted">Sheet</span>
                  <select
                    value={sheetName}
                    disabled={busy !== null}
                    onChange={(e) => void remap({ sheet: e.target.value, headerRow: null })}
                    className={cn(inputClass, "w-full")}
                  >
                    {sheets.map((s) => (
                      <option key={s.name} value={s.name}>
                        {s.name} ({formatNumber(s.rowCount)} rows)
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-muted">Report type</span>
                <select
                  value={reportType}
                  disabled={busy !== null}
                  onChange={(e) => void remap({ reportType: e.target.value as ReportType })}
                  className={cn(inputClass, "w-full")}
                >
                  {REPORT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {REPORT_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-[11px] text-subtle">
                  {reportType === analysis.reportType
                    ? analysis.typeConfident
                      ? "Detected automatically from the column headers."
                      : "Detected automatically, but with low certainty – please confirm."
                    : `Changed manually (detected: ${REPORT_TYPE_LABELS[analysis.reportType]}).`}
                </span>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-muted">Header row</span>
                <input
                  type="number"
                  min={1}
                  max={51}
                  value={headerInput}
                  disabled={busy !== null}
                  onChange={(e) => setHeaderInput(e.target.value)}
                  onBlur={applyHeaderRow}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      applyHeaderRow();
                    }
                  }}
                  className={cn(inputClass, "w-full")}
                />
                <span className="mt-1 block text-[11px] text-subtle">Row number that holds the column names (title rows above it are ignored).</span>
              </label>
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Column mapping"
              subtitle="Fields with * are required. Adjust any column the system matched incorrectly."
              action={busy === "remap" ? <LoaderCircle size={15} className="animate-spin text-muted" aria-label="Updating" /> : null}
            />
            <Table>
              <thead>
                <tr>
                  <Th>Field</Th>
                  <Th>Source column</Th>
                  <Th>Match</Th>
                  <Th>Sample (normalised)</Th>
                </tr>
              </thead>
              <tbody>
                {fields.map((f) => {
                  const col = mapping[f.key] ?? null;
                  const samples =
                    preview && !stale && col
                      ? preview.sample
                          .map((s) => showValue(s.fields[sampleKey(reportType, f.key)]))
                          .filter(Boolean)
                          .slice(0, 2)
                      : [];
                  return (
                    <tr key={f.key} className="hover:bg-[#fafafa]">
                      <Td>
                        <div className="font-medium">
                          {f.label}
                          {f.required ? <span className="ml-0.5 text-accent">*</span> : null}
                        </div>
                        {f.help ? <div className="mt-0.5 text-[11px] text-muted">{f.help}</div> : null}
                      </Td>
                      <Td className="w-[34%]">
                        <select
                          aria-label={`Source column for ${f.label}`}
                          value={col ?? ""}
                          disabled={busy !== null}
                          onChange={(e) => setField(f.key, e.target.value || null)}
                          className={cn(inputClass, "h-8 w-full text-xs", f.required && !col && "border-accent")}
                        >
                          <option value="">— not mapped —</option>
                          {sheet.columns.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                        {col && (columnUse.get(col) ?? 0) > 1 ? (
                          <div className="mt-1 text-[11px] text-[#8a5200]">This column is mapped to more than one field.</div>
                        ) : null}
                      </Td>
                      <Td>
                        <MatchBadge column={col} manual={manual.has(f.key)} match={matchByField.get(f.key)} required={f.required} />
                      </Td>
                      <Td className="max-w-[260px] text-xs text-muted">
                        {samples.length ? samples.map((v, i) => <div key={i} className="truncate" title={v}>{v}</div>) : col && stale ? "Validate to refresh" : ""}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>

          <Card>
            <CardHeader
              title="Validation"
              subtitle={stale ? "The mapping changed – validate again to refresh these results." : "Every row of the selected sheet was checked; nothing has been imported yet."}
              action={
                <button type="button" onClick={validate} disabled={busy !== null || missingRequired.length > 0} className={buttonClass(stale ? "primary" : "secondary", "sm")}>
                  {busy === "preview" ? <LoaderCircle size={13} className="animate-spin" /> : <RotateCcw size={13} />}
                  Validate mapping
                </button>
              }
            />
            {preview ? (
              <div className={cn("space-y-4 p-5", stale && "opacity-50")}>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
                  <Tile label="Rows detected" value={preview.total} />
                  <Tile label="Valid rows" value={preview.valid} tone="good" />
                  <Tile label="Invalid – not imported" value={preview.invalid} tone="bad" />
                  <Tile label="Imported, flagged for review" value={preview.review} tone="warn" />
                  <Tile label="Duplicates within file" value={preview.duplicateInFile} />
                  <Tile
                    label={reportType === "delivery" ? "Match sent messages by ID" : "Already imported earlier"}
                    value={preview.alreadyImported}
                    hint={reportType === "delivery" ? "statuses will be updated" : "not counted twice"}
                  />
                  <Tile label="Blank rows skipped" value={preview.blank} />
                </div>

                {preview.topIssues.length ? (
                  <div>
                    <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Most common issues</h3>
                    <ul className="divide-y divide-line rounded-md border border-line text-sm">
                      {preview.topIssues.map((i) => (
                        <li key={i.issue} className="flex items-center justify-between gap-4 px-3 py-2">
                          <span>{i.issue}</span>
                          <span className="tabular shrink-0 text-muted">{formatNumber(i.count)} rows</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="text-sm text-[#0a6b1a]">No data-quality issues found.</p>
                )}

                {preview.sample.length && sampleFields.length ? (
                  <div>
                    <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">First rows as they will be imported</h3>
                    <div className="rounded-md border border-line">
                      <Table>
                        <thead>
                          <tr>
                            <Th>Row</Th>
                            {sampleFields.map((f) => (
                              <Th key={f.key}>{f.label}</Th>
                            ))}
                            <Th>Issues</Th>
                          </tr>
                        </thead>
                        <tbody>
                          {preview.sample.map((r) => (
                            <tr key={r.rowNumber}>
                              <Td className="tabular text-xs text-muted">{r.rowNumber}</Td>
                              {sampleFields.map((f) => {
                                const v = showValue(r.fields[sampleKey(reportType, f.key)]);
                                return (
                                  <Td key={f.key} className={cn("max-w-[200px] truncate text-xs", v.startsWith("invalid") && "text-accent")}>
                                    <span title={v}>{v || <span className="text-subtle">—</span>}</span>
                                  </Td>
                                );
                              })}
                              <Td className="min-w-[180px] text-xs">
                                {r.fatal ? <div className="font-medium text-accent">{r.fatal}</div> : null}
                                {r.issues.map((i, k) => (
                                  <div key={k} className="text-[#8a5200]">
                                    {i}
                                  </div>
                                ))}
                                {!r.fatal && !r.issues.length ? <span className="text-subtle">OK</span> : null}
                              </Td>
                            </tr>
                          ))}
                        </tbody>
                      </Table>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="p-5 text-sm text-muted">Validate the mapping to see how the rows will be imported.</p>
            )}
          </Card>

          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-5 py-4">
            <button
              type="button"
              onClick={startImport}
              disabled={busy !== null || stale || !preview || missingRequired.length > 0 || preview.valid === 0}
              className={buttonClass("primary")}
            >
              {busy === "commit" ? <LoaderCircle size={14} className="animate-spin" /> : null}
              Import {preview && !stale ? formatNumber(preview.valid) : ""} rows
            </button>
            <span className="text-xs text-muted">
              {missingRequired.length
                ? `Map ${missingRequired.map((f) => `"${f.label}"`).join(", ")} before importing.`
                : stale
                  ? "Validate the updated mapping before importing."
                  : preview && preview.valid === 0
                    ? "No valid rows to import – check the mapping and header row."
                    : preview && preview.invalid
                      ? `${formatNumber(preview.invalid)} invalid rows will be listed in the issues report, not imported.`
                      : "Segments, attribution and calling priorities are recalculated automatically afterwards."}
            </span>
          </div>
        </div>
      ) : null}

      {step === "importing" ? (
        <Card>
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <LoaderCircle size={30} className="mb-3 animate-spin text-muted" aria-hidden />
            <div className="text-sm font-semibold">Importing {analysis?.fileName}…</div>
            <p className="mt-1 max-w-md text-sm text-muted">
              Rows are being matched, de-duplicated and saved in a single transaction. Segments, attribution and calling priorities are recalculated when
              it finishes. You can leave this page – the import continues in the background.
            </p>
            {pollWarning ? <p className="mt-3 text-xs text-accent">Having trouble checking progress – still trying…</p> : null}
            {importId ? (
              <Link href={`/imports/${importId}`} className="mt-4 text-xs font-medium text-accent hover:underline">
                Open the import record
              </Link>
            ) : null}
          </div>
        </Card>
      ) : null}

      {step === "done" && status && importId ? (
        status.status === "completed" ? (
          <Card>
            <div className="flex items-start gap-3 border-b border-line px-5 py-4">
              <CircleCheck size={20} className="mt-0.5 shrink-0 text-[#0a8f1f]" aria-hidden />
              <div>
                <h2 className="text-sm font-semibold">Import complete</h2>
                <p className="mt-0.5 text-xs text-muted">
                  {status.fileName} · {REPORT_TYPE_LABELS[status.reportType as ReportType] ?? "Report"} · segments and calling priorities have been
                  recalculated.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 p-5 md:grid-cols-4 xl:grid-cols-7">
              <Tile label="Rows processed" value={status.totalRows} />
              <Tile label="Imported" value={status.importedRows} tone="good" />
              <Tile label="Updated existing" value={status.updatedRows} />
              <Tile label="Duplicates (skipped)" value={status.duplicateRows} />
              <Tile label="Invalid – not imported" value={status.invalidRows} tone="bad" />
              <Tile label="Needs manual review" value={status.reviewRows} tone="warn" />
              <Tile label="Blank rows skipped" value={status.blankRows} />
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-4">
              <Link href={`/imports/${importId}`} className={buttonClass("secondary", "sm")}>
                View import details
              </Link>
              {issueTotal > 0 ? (
                <>
                  <a href={`/api/imports/${importId}/errors?format=xlsx`} className={buttonClass("secondary", "sm")}>
                    <Download size={13} /> Download issues (Excel)
                  </a>
                  <a href={`/api/imports/${importId}/errors?format=csv`} className={buttonClass("ghost", "sm")}>
                    CSV
                  </a>
                </>
              ) : null}
              <Link href="/segments" className={buttonClass("primary", "sm")}>
                Go to segmentation
              </Link>
              <button type="button" onClick={reset} className={cn(buttonClass("ghost", "sm"), "ml-auto")}>
                <Upload size={13} /> Import another file
              </button>
            </div>
          </Card>
        ) : (
          <Card>
            <div className="p-5">
              <Notice tone="accent">
                <div className="font-medium">The import failed.</div>
                <div className="mt-1">{status.error ?? "Processing failed. No records from this file were saved."}</div>
              </Notice>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={() => setStep("map")} className={buttonClass("secondary", "sm")}>
                  <ArrowLeft size={13} /> Back to mapping
                </button>
                <button type="button" onClick={reset} className={buttonClass("ghost", "sm")}>
                  Start over
                </button>
              </div>
            </div>
          </Card>
        )
      ) : null}
    </div>
  );
}
