"use client";

import { useEffect, useState } from "react";
import { parse } from "csv-parse/browser/esm/sync";
import {
  APPROVED_VENDORS,
  MAX_RUNS,
  DEMO_CASES,
  DEMO_PURCHASE_ORDERS,
  type Invoice,
  type PurchaseOrder,
  type Evaluation,
  validatePORecords,
} from "~/lib/invoice-ops/invoice";
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  ClipboardCheck,
  Download,
  FileText,
  History,
  Loader2,
  Play,
  ShieldCheck,
  Trash2,
  UploadCloud,
  Workflow,
  XCircle,
} from "lucide-react";

type Mode = "sample" | "manual" | "pdf";
type StepEvent = {
  stage: string;
  details: string;
  at: string;
  data?: { evaluation?: Evaluation };
};
type SavedRun = {
  id: string;
  time: string;
  source: string;
  evaluation: Evaluation;
  steps: StepEvent[];
};
const HISTORY_KEY = "invoice-ops-runs-v1";
const EMPTY_INVOICE: Invoice = {
  vendorName: "",
  invoiceNumber: "",
  invoiceDate: "",
  poNumber: "",
  currency: "USD",
  amount: "",
};

function badgeClass(status: string) {
  return status === "APPROVE"
    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
    : status === "REVIEW"
      ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
      : status === "REJECT"
        ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
        : "border-blue-500/40 bg-blue-500/10 text-blue-300";
}

function saveFile(
  filename: string,
  content: string,
  mime = "application/json",
) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const element = document.createElement("a");
  element.href = url;
  element.download = filename;
  element.click();
  URL.revokeObjectURL(url);
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
}: {
  label: string;
  value: string | number;
  onChange: (text: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-[11px] font-bold tracking-widest text-slate-400 uppercase">
        {label}
      </span>
      <input
        step={type === "number" ? "0.01" : undefined}
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-lg border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white transition-colors outline-none focus:border-blue-500"
      />
    </label>
  );
}

function DecisionCard({ evaluation }: { evaluation: Evaluation }) {
  return (
    <div className="space-y-4 rounded-2xl border border-white/10 bg-slate-900/70 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold tracking-widest text-slate-400 uppercase">
            Decision engine output
          </p>
          <h3 className="mt-1 text-lg font-semibold text-white">
            {evaluation.invoice.invoiceNumber || "Unidentified invoice"}
          </h3>
        </div>
        <span
          className={`rounded-full border px-4 py-1.5 text-xs font-black tracking-widest ${badgeClass(evaluation.decision)}`}
        >
          {evaluation.decision}
        </span>
      </div>
      <p className="text-sm text-slate-300">
        {evaluation.invoice.vendorName || "Unknown vendor"} ·{" "}
        {evaluation.invoice.invoiceDate || "No date"} ·{" "}
        {evaluation.invoice.currency} {evaluation.invoice.amount ?? "No total"}{" "}
        · {evaluation.invoice.poNumber || "No PO"}
      </p>
      <p className="text-sm leading-relaxed text-slate-300">
        {evaluation.explanation}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-black/20 p-3">
          <p className="text-[11px] text-slate-400">Matched PO</p>
          <p className="mt-1 font-mono text-sm text-slate-200">
            {evaluation.matchingPO?.poNumber ?? "Not found"}
          </p>
        </div>
        <div className="rounded-lg bg-black/20 p-3">
          <p className="text-[11px] text-slate-400">
            Remaining PO before invoice
          </p>
          <p className="mt-1 font-mono text-sm text-slate-200">
            {evaluation.availableAmount === null
              ? "N/A"
              : `${evaluation.matchingPO?.currency} ${evaluation.availableAmount.toFixed(2)}`}
          </p>
        </div>
      </div>
      <div className="space-y-2">
        <p className="text-[11px] font-bold tracking-widest text-slate-400 uppercase">
          Rules and evidence
        </p>
        {evaluation.findings.map((item, index) => (
          <div
            key={`${item.code}-${index}`}
            className="flex gap-2.5 rounded-lg bg-black/20 p-3 text-xs leading-relaxed text-slate-300"
          >
            {item.severity === "reject" ? (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            ) : item.severity === "review" ? (
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            )}
            <span>
              <strong className="mr-1 text-slate-100">{item.code}:</strong>
              {item.description}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function WorkflowStudioPage() {
  const [mode, setMode] = useState<Mode>("sample");
  const [caseId, setCaseId] = useState(DEMO_CASES[0]!.id);
  const [invoice, setInvoice] = useState<Invoice>({
    ...DEMO_CASES[0]!.invoice,
  });
  const [poRecords, setPORecords] =
    useState<PurchaseOrder[]>(DEMO_PURCHASE_ORDERS);
  const [poSource, setPOSource] = useState("Bundled example dataset");
  const [pdf, setPDF] = useState<File | null>(null);
  const [accessCode, setAccessCode] = useState("");
  const [events, setEvents] = useState<StepEvent[]>([]);
  const [result, setResult] = useState<Evaluation | null>(null);
  const [history, setHistory] = useState<SavedRun[]>([]);
  const [activeRun, setActiveRun] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      const loaded = JSON.parse(
        sessionStorage.getItem(HISTORY_KEY) ?? "[]",
      ) as SavedRun[];
      if (Array.isArray(loaded)) setHistory(loaded);
    } catch {
      /* Corrupt local demo history is safe to ignore. */
    }
  }, []);

  const resetOutput = () => {
    setActiveRun(null);
    setResult(null);
    setEvents([]);
    setError("");
  };
  const selectCase = (id: string) => {
    const fixture = DEMO_CASES.find((item) => item.id === id);
    if (!fixture) return;
    setCaseId(id);
    setInvoice({ ...fixture.invoice });
    resetOutput();
  };
  const update = (key: keyof Invoice, value: string) => {
    resetOutput();
    setInvoice((old) => ({ ...old, [key]: value }));
  };

  const readPOCSV = async (file: File | undefined) => {
    if (!file) return;
    resetOutput();
    setReading(true);
    setPORecords([]);
    setPOSource("Choose a valid CSV or restore the sample data.");
    try {
      if (file.size > 250_000) throw new Error("PO CSV limit is 250 KB.");
      const parsed = parse(await file.text(), {
        bom: true,
        columns: (names: string[]) => {
          if (new Set(names).size !== names.length)
            throw new Error("Duplicate CSV column names.");
          return names;
        },
        skip_empty_lines: true,
        trim: true,
      });
      const validated = validatePORecords(parsed);
      if (!validated.length) throw new Error("The PO dataset is empty.");
      setPORecords(validated);
      setPOSource(`${file.name} (${validated.length} purchase orders)`);
      setError("");
    } catch (problem) {
      setError(
        problem instanceof Error ? problem.message : "Could not read PO CSV.",
      );
    } finally {
      setReading(false);
    }
  };

  const createPDFBase64 = async (file: File) => {
    if (
      file.type !== "application/pdf" &&
      !file.name.toLowerCase().endsWith(".pdf")
    )
      throw new Error("Select a PDF invoice.");
    if (file.size > 3_000_000) throw new Error("PDF limit is 3 MB.");
    const data = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < data.length; i += 0x8000)
      binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
    return btoa(binary);
  };

  const startRun = async () => {
    setRunning(true);
    setError("");
    setResult(null);
    setEvents([]);
    setActiveRun(null);
    let output: Evaluation | null = null;
    let timeline: StepEvent[] = [];
    try {
      const body: Record<string, unknown> = {
        poRecords,
        previousInvoices: history.map((item) => ({
          vendorName: item.evaluation.invoice.vendorName,
          invoiceNumber: item.evaluation.invoice.invoiceNumber,
          poNumber: item.evaluation.invoice.poNumber,
          amount: item.evaluation.invoice.amount,
          decision: item.evaluation.decision,
        })),
      };
      if (mode === "pdf") {
        if (!accessCode.trim()) throw new Error("Enter the PDF access code.");
        if (!pdf) throw new Error("Choose a PDF invoice first.");
        body.pdfBase64 = await createPDFBase64(pdf);
        body.pdfName = "invoice.pdf";
      } else body.invoice = invoice;
      const response = await fetch("/api/invoice-ops/invoice", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(mode === "pdf" ? { "x-workflow-access-code": accessCode } : {}),
        },
        body: JSON.stringify(body),
      });
      if (!response.ok || !response.body)
        throw new Error(`Workflow request failed (${response.status}).`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const parseLine = (line: string) => {
        if (!line.trim()) return;
        const event = JSON.parse(line) as StepEvent;
        timeline = [...timeline, event];
        setEvents(timeline);
        if (event.stage === "error") setError(event.details);
        if (event.stage === "complete" && event.data?.evaluation) {
          output = event.data.evaluation;
          setResult(output);
        }
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) !== -1) {
          parseLine(buffer.slice(0, nl));
          buffer = buffer.slice(nl + 1);
        }
      }
      if (buffer.trim()) parseLine(buffer);
      if (!output) {
        if (!timeline.some((item) => item.stage === "error"))
          throw new Error("No decision was produced.");
        return;
      }
      const completeOutput: Evaluation = output;
      const newRun: SavedRun = {
        id: crypto.randomUUID(),
        time: new Date().toISOString(),
        source:
          mode === "pdf"
            ? `AI PDF: ${pdf?.name ?? "invoice.pdf"}`
            : mode === "sample"
              ? "Sample invoice fields"
              : "Manual invoice fields",
        evaluation: completeOutput,
        steps: timeline,
      };
      const updated = [newRun, ...history];
      setHistory(updated);
      setActiveRun(newRun.id);
      try {
        sessionStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
      } catch {
        /* Browser may disable session storage. */
      }
    } catch (problem) {
      setError(
        problem instanceof Error ? problem.message : "Processing failed.",
      );
    } finally {
      setRunning(false);
    }
  };

  const showRun = (run: SavedRun) => {
    setActiveRun(run.id);
    setResult(run.evaluation);
    setEvents(run.steps);
    setError("");
  };
  const clearHistory = () => {
    setHistory([]);
    setAccessCode("");
    setPDF(null);
    setMode("sample");
    selectCase(DEMO_CASES[0]!.id);
    setPORecords(DEMO_PURCHASE_ORDERS);
    setPOSource("Bundled example dataset");
    try {
      sessionStorage.removeItem(HISTORY_KEY);
    } catch {
      /* storage disabled */
    }
  };
  const exportReport = () => {
    if (result)
      saveFile(
        `invoice-review-${result.invoice.invoiceNumber || "unknown"}.json`,
        JSON.stringify(
          {
            runId: activeRun,
            source: history.find((run) => run.id === activeRun)?.source,
            evaluation: result,
            timeline: events,
          },
          null,
          2,
        ),
      );
  };
  const exportPOCSV = () =>
    saveFile(
      "demo-purchase-orders.csv",
      [
        "poNumber,vendorName,currency,authorizedAmount,alreadyInvoiced,approved",
        ...DEMO_PURCHASE_ORDERS.map((item) =>
          [
            item.poNumber,
            item.vendorName,
            item.currency,
            item.authorizedAmount,
            item.alreadyInvoiced,
            item.approved,
          ].join(","),
        ),
      ].join("\n"),
      "text/csv",
    );

  const summary = {
    total: history.length,
    approved: history.filter((item) => item.evaluation.decision === "APPROVE")
      .length,
    reviews: history.filter((item) => item.evaluation.decision === "REVIEW")
      .length,
    rejected: history.filter((item) => item.evaluation.decision === "REJECT")
      .length,
  };

  return (
    <div className="w-full shrink-0 bg-[#020617] pb-24 [overflow-wrap:anywhere] text-white [color-scheme:dark] [&_button]:cursor-pointer [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-blue-300">
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 lg:px-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-[11px] font-bold tracking-[0.25em] text-blue-400 uppercase">
              <Workflow className="h-4 w-4" /> Accounts payable / Sandbox
            </div>
            <h1 className="text-3xl font-black tracking-tight md:text-5xl">
              Invoice<span className="text-blue-400">Ops</span>
            </h1>
            <p className="max-w-2xl text-sm text-slate-400">
              Match an invoice to a purchase order and inspect the decision. Use
              synthetic data only.
            </p>
          </div>
          <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 px-4 py-3 text-xs text-blue-200">
            <ShieldCheck className="mr-2 inline h-4 w-4" /> Review only · No
            payments or ledger updates
          </div>
        </header>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Total runs", summary.total],
            ["Approved", summary.approved],
            ["Needs review", summary.reviews],
            ["Rejected", summary.rejected],
          ].map(([label, count]) => (
            <div
              key={label}
              className="rounded-xl border border-white/10 bg-white/[0.035] p-4"
            >
              <p className="text-[11px] font-bold tracking-widest text-slate-400 uppercase">
                {label}
              </p>
              <p className="mt-2 text-2xl font-bold">{count}</p>
            </div>
          ))}
        </div>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <fieldset
            disabled={running || reading}
            className="min-w-0 space-y-5 rounded-2xl border border-white/10 bg-[#0b1224] p-5"
          >
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-blue-400" />
              <h2 className="font-semibold">1. Submit invoice</h2>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(["sample", "manual", "pdf"] as const).map((nextMode) => (
                <button
                  key={nextMode}
                  aria-pressed={mode === nextMode}
                  onClick={() => {
                    if (mode === nextMode) return;
                    resetOutput();
                    setMode(nextMode);
                    setPDF(null);
                    setAccessCode("");
                    if (nextMode === "manual") setInvoice({ ...EMPTY_INVOICE });
                    if (nextMode === "sample") selectCase(caseId);
                  }}
                  className={`rounded-lg border px-2 py-2 text-xs font-semibold ${mode === nextMode ? "border-blue-400 bg-blue-500/15 text-blue-200" : "border-white/10 bg-white/5 text-slate-400 hover:text-white"}`}
                >
                  {nextMode === "sample"
                    ? "Demo cases"
                    : nextMode === "manual"
                      ? "Manual entry"
                      : "AI PDF upload"}
                </button>
              ))}
            </div>
            {mode === "sample" && (
              <div className="space-y-2">
                <p className="text-xs text-slate-400">
                  Choose a case and edit any field. Sample and manual runs use
                  rules only.
                </p>
                {DEMO_CASES.map((item) => (
                  <button
                    key={item.id}
                    aria-pressed={caseId === item.id}
                    onClick={() => selectCase(item.id)}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-3 text-left ${caseId === item.id ? "border-blue-500/50 bg-blue-500/10" : "border-white/10 bg-slate-950/50 hover:border-white/25"}`}
                  >
                    <span>
                      <strong className="block text-xs">{item.name}</strong>
                      <small className="mt-1 block text-[11px] text-slate-400">
                        {item.subtitle}
                      </small>
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
                  </button>
                ))}
              </div>
            )}
            {(mode === "sample" || mode === "manual") && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="Vendor name"
                  value={invoice.vendorName}
                  onChange={(value) => update("vendorName", value)}
                />
                <Field
                  label="Invoice #"
                  value={invoice.invoiceNumber}
                  onChange={(value) => update("invoiceNumber", value)}
                />
                <Field
                  label="Purchase order #"
                  value={invoice.poNumber}
                  onChange={(value) => update("poNumber", value)}
                />
                <Field
                  label="Date (YYYY-MM-DD)"
                  value={invoice.invoiceDate}
                  onChange={(value) => update("invoiceDate", value)}
                />
                <Field
                  label="Currency"
                  value={invoice.currency}
                  onChange={(value) => update("currency", value)}
                />
                <Field
                  label="Invoice total"
                  value={invoice.amount ?? ""}
                  type="number"
                  onChange={(value) => update("amount", value)}
                />
              </div>
            )}
            {mode === "pdf" && (
              <div className="space-y-4">
                <label className="block rounded-xl border border-dashed border-blue-500/40 bg-blue-500/5 p-6 text-center hover:border-blue-400">
                  <UploadCloud className="mx-auto mb-3 h-7 w-7 text-blue-400" />
                  <span className="block text-sm font-semibold">
                    {pdf?.name ?? "Choose a PDF invoice"}
                  </span>
                  <span className="mt-1 block text-xs text-slate-400">
                    Text PDFs and scanned PDFs; maximum 3 MB
                  </span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    className="mt-3 w-full text-xs text-slate-400 file:mr-2 file:rounded-md file:border-0 file:bg-blue-600 file:px-3 file:py-2 file:font-semibold file:text-white"
                    onChange={(event) => {
                      resetOutput();
                      setPDF(event.target.files?.[0] ?? null);
                    }}
                  />
                </label>
                <Field
                  label="Private demo access code"
                  value={accessCode}
                  type="password"
                  onChange={setAccessCode}
                  placeholder="Required for AI PDF processing"
                />
                <p className="text-xs leading-relaxed text-slate-400">
                  AI extraction requires server-side configuration and an access
                  code. PDF content is sent to OpenAI for extraction. Do not
                  upload sensitive documents.
                </p>
              </div>
            )}

            <div className="space-y-2 rounded-xl border border-white/10 bg-slate-950/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold">
                    2. Purchase-order data
                  </p>
                  <p className="mt-1 text-[11px] text-slate-400">{poSource}</p>
                </div>
                <button
                  onClick={exportPOCSV}
                  className="flex items-center gap-1 text-[11px] text-blue-300 hover:text-blue-200"
                >
                  <Download className="h-3 w-3" /> Sample CSV
                </button>
              </div>
              <label className="block text-xs text-slate-300">
                Use an actual PO CSV (columns: poNumber, vendorName, currency,
                authorizedAmount, alreadyInvoiced, approved)
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="mt-2 block w-full text-xs text-slate-400 file:mr-2 file:rounded-md file:border-0 file:bg-slate-800 file:px-3 file:py-2 file:text-white"
                  onChange={(event) => {
                    void readPOCSV(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
              </label>
              <button
                className="text-xs text-blue-300"
                onClick={() => {
                  resetOutput();
                  setPORecords(DEMO_PURCHASE_ORDERS);
                  setPOSource("Bundled example dataset");
                }}
              >
                Restore sample orders
              </button>
              <p className="text-xs text-slate-400">
                Approved vendors include only {APPROVED_VENDORS.join(", ")}.
                Other vendors need review.
              </p>
            </div>
            {history.length >= MAX_RUNS && (
              <p>
                Session full. Save your reports and clear the session to
                continue.
              </p>
            )}
            <button
              disabled={
                running || !poRecords.length || history.length >= MAX_RUNS
              }
              onClick={() => void startRun()}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3.5 text-sm font-black tracking-wide text-white transition-colors hover:bg-blue-500 disabled:cursor-wait disabled:opacity-50"
            >
              {running ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4" />
              )}
              {running ? "PROCESSING LIVE…" : "RUN WORKFLOW"}
            </button>
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300"
              >
                {error}
              </div>
            )}
          </fieldset>

          <section aria-live="polite" className="min-w-0 space-y-4">
            <div className="rounded-2xl border border-white/10 bg-[#0b1224] p-5">
              <div className="mb-4 flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4 text-blue-400" />
                <h2 className="font-semibold">3. Execution trace</h2>
              </div>
              {events.length ? (
                <ol className="space-y-2">
                  {events.map((event, index) => (
                    <li
                      key={`${index}-${event.stage}`}
                      className="flex gap-3 rounded-lg border border-white/5 bg-slate-950/50 p-3"
                    >
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold ${badgeClass(event.stage === "error" ? "REJECT" : "RUN")}`}
                      >
                        {index + 1}
                      </span>
                      <div>
                        <p className="text-xs font-bold tracking-wider text-white uppercase">
                          {event.stage}
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-slate-400">
                          {event.details}
                        </p>
                        <p className="mt-1 font-mono text-[11px] text-slate-400">
                          {new Date(event.at).toLocaleTimeString()}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="py-12 text-center text-sm text-slate-400">
                  <Workflow className="mx-auto mb-3 h-8 w-8 opacity-30" />
                  Run an invoice to see the checks and decision here.
                </div>
              )}
            </div>
            {result && (
              <>
                <DecisionCard evaluation={result} />
                <button
                  onClick={exportReport}
                  className="flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs text-slate-300 hover:bg-white/5"
                >
                  <Download className="h-4 w-4" /> Download decision & audit log
                  (JSON)
                </button>
              </>
            )}
          </section>
        </div>

        <section className="rounded-2xl border border-white/10 bg-[#0b1224] p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-blue-400" />
              <h2 className="font-semibold">4. Execution history</h2>
            </div>
            <button
              disabled={running || reading}
              onClick={clearHistory}
              className="flex items-center gap-1 text-xs text-slate-400 hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" /> Clear session
            </button>
          </div>
          <p className="mb-3 text-xs text-slate-400">
            This tab keeps up to {MAX_RUNS} decisions. Repeated vendor and
            invoice numbers are rejected. Approvals reduce the available balance
            by PO number. Clear the session before switching datasets.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[550px] text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[11px] tracking-wider text-slate-400 uppercase">
                  <th className="p-3">When</th>
                  <th className="p-3">Invoice</th>
                  <th className="p-3">Input</th>
                  <th className="p-3">Decision</th>
                  <th className="p-3">Inspect</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item) => (
                  <tr
                    key={item.id}
                    className={`border-b border-white/5 ${activeRun === item.id ? "bg-blue-500/5" : ""}`}
                  >
                    <td className="p-3 text-slate-400">
                      {new Date(item.time).toLocaleString()}
                    </td>
                    <td className="p-3 font-medium">
                      {item.evaluation.invoice.invoiceNumber || "(missing)"}
                    </td>
                    <td className="p-3 text-slate-400">{item.source}</td>
                    <td className="p-3">
                      <span
                        className={`rounded-full border px-2 py-1 text-[11px] font-bold ${badgeClass(item.evaluation.decision)}`}
                      >
                        {item.evaluation.decision}
                      </span>
                    </td>
                    <td className="p-3">
                      <button
                        disabled={running || reading}
                        onClick={() => showRun(item)}
                        className="text-blue-300 hover:text-blue-200"
                      >
                        View trace
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!history.length && (
              <p className="py-6 text-center text-xs text-slate-400">
                No runs yet. Your first completed run appears here.
              </p>
            )}
          </div>
        </section>
        <footer className="text-center text-[11px] text-slate-400">
          Portfolio demonstration • Deterministic approval rules; optional AI
          extraction for PDFs • No real accounting-system writes
        </footer>
      </div>
    </div>
  );
}
