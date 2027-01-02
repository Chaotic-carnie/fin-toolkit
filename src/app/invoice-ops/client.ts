import type { Decision, EventRow, Run } from "~/lib/invoice-ops/decision";
import type { Source, Form } from "~/lib/invoice-ops/capture";
import { digest, type Snapshot } from "~/lib/invoice-ops/import";
import { blank } from "~/lib/invoice-ops/capture";

export const cases = [
  {
    title: "Clean invoice",
    supplier: "Northline Industrial",
    files: ["happy"],
    steps: ["Original invoice"],
  },
  {
    title: "Split billing",
    supplier: "Harbor Freight Services",
    files: ["split-1", "split-2", "split-over"],
    steps: ["First dispatch", "Second dispatch", "Extra charge"],
  },
  {
    title: "Resent invoice",
    supplier: "Cedar IT Services",
    files: [
      "duplicate-original",
      "duplicate-original",
      "duplicate-reexport",
      "duplicate-conflict",
    ],
    steps: ["Original", "Same PDF", "New layout", "Changed tax"],
  },
  {
    title: "Missing PO",
    supplier: "Juniper Packaging",
    files: ["ambiguous-po"],
    steps: ["No reference"],
  },
  {
    title: "Scanned invoice",
    supplier: "Vale Office Supply",
    files: ["scanned"],
    steps: ["Image only"],
  },
  {
    title: "Missing fields",
    supplier: "Northline Industrial",
    files: ["missing-fields"],
    steps: ["Incomplete invoice"],
  },
];
export const samples = "/invoice-ops/samples/";
export const manualCases = [
  { label: "Blank form", fields: { ...blank, currency: "USD" } },
  {
    label: "Clean invoice",
    fields: {
      vendor: "Northline Industrial",
      supplierId: "VEN-101",
      number: "NL-260481",
      date: "2026-12-14",
      po: "PO-1001",
      currency: "USD",
      subtotal: "1000",
      tax: "100",
      gross: "1100",
      due: "",
    },
  },
  {
    label: "Partial bill",
    fields: {
      ...blank,
      vendor: "Harbor Freight Services",
      number: "HF-26089",
      po: "PO-1011",
      currency: "USD",
      date: "2026-12-24",
      gross: "200",
    },
  },
  {
    label: "Supplier mismatch",
    fields: {
      ...blank,
      vendor: "Cedar IT Services",
      number: "CI-26001",
      date: "2026-12-24",
      po: "PO-1001",
      currency: "USD",
      gross: "1100",
    },
  },
];
export type Progress = (stage: string, details: string) => void;
type Reader = {
  preview: (
    file: File,
    page: number,
  ) => Promise<{ pages: number; image: Blob }>;
  read: (
    file: File,
    progress: Progress,
  ) => Promise<{ lines: Source[]; methods: string[] }>;
};
const readerURL = "/invoice-ops/reader/read.mjs";
export const reader = () =>
  import(
    /* webpackIgnore: true */ /* turbopackIgnore: true */ readerURL
  ) as Promise<Reader>;
export const describe = (e: unknown) =>
  e instanceof Error
    ? e.message
    : "Processing was interrupted. Please try again.";

export async function sampleFile(file: string) {
  if (!cases.some((c) => c.files.includes(file)))
    throw Error("Unknown sample.");
  const res = await fetch(samples + file + ".pdf");
  if (!res.ok)
    throw Error("Unable to load this PDF. Check the site assets and retry.");
  return new File([await res.blob()], file + ".pdf", {
    type: "application/pdf",
  });
}
export function download(name: string, body: unknown) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }),
  );
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export function asEntries(runs: Run[]) {
  return runs.flatMap((r) => (r.decision ? [r.decision.entry] : []));
}
export const eventNames: Record<string, string> = {
  receive: "PDF received",
  extract: "PDF reader",
  ocr: "English OCR",
  intake: "Request received",
  extraction: "Field extraction",
  normalization: "Invoice checks",
  matching: "Order matching",
  controls: "Policy checks",
  complete: "Decision",
  error: "Action required",
};

export async function processInput(
  id: string,
  snapshot: Snapshot,
  runs: Run[],
  file: File | undefined,
  form: Form | undefined,
  code: string,
  update: (events: EventRow[]) => void,
) {
  const events: EventRow[] = [];
  const push = (event: EventRow) => {
    if (event.stage === "ocr" && events.at(-1)?.stage === "ocr") events.pop();
    events.push(event);
    update([...events]);
  };
  const progress = (stage: string, details: string) =>
    push({ stage, details, at: new Date().toISOString() });
  const body: Record<string, unknown> = {
    version: 2,
    id,
    book: snapshot.book,
    previousInvoices: asEntries(runs),
  };
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (form) body.manual = form;
  else if (file) {
    progress(
      "receive",
      file.name + " · " + Math.ceil(file.size / 1024) + " KB",
    );
    if (
      file.size > 12 * 1024 * 1024 ||
      !file.name.toLowerCase().endsWith(".pdf")
    )
      throw Error("Choose a PDF up to 12 MB.");
    const bytes = await file.arrayBuffer();
    if (code) {
      if (file.size > 3000000)
        throw Error("Assisted reading supports files up to 3 MB.");
      let text = "";
      const data = new Uint8Array(bytes);
      for (let i = 0; i < data.length; i += 16384)
        text += String.fromCharCode(...data.subarray(i, i + 16384));
      body.pdfBase64 = btoa(text);
      body.pdfName = file.name;
      headers["x-workflow-access-code"] = code;
    } else {
      body.hash = await digest(bytes);
      body.lines = (await (await reader()).read(file, progress)).lines;
    }
  } else throw Error("Select a PDF or enter invoice fields.");
  const response = await fetch("/api/invoice-ops/invoice", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(75000),
  });
  if (!response.ok || !response.body)
    throw Error(
      "Could not reach the decision service. Check the connection and retry.",
    );
  const stream = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "",
    decision: Decision | undefined;
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    buffer += value;
    const parts = buffer.split("\n");
    buffer = parts.pop() ?? "";
    for (const row of parts.filter(Boolean)) {
      const e = JSON.parse(row) as EventRow & { data?: { decision: Decision } };
      if (e.stage === "error") throw Error(e.details);
      push({ stage: e.stage, details: e.details, at: e.at });
      if (e.stage === "complete") decision = e.data?.decision;
    }
  }
  if (decision?.entry.id !== id)
    throw Error("Incomplete response. No balance changed.");
  return { events, decision };
}
