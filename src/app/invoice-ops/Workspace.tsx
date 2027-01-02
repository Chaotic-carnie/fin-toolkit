"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  CircleHelp,
  ClipboardCheck,
  Copy,
  FileCheck2,
  FilePenLine,
  FileQuestion,
  Files,
  FolderOpen,
  History as HistoryIcon,
  Layers3,
  LoaderCircle,
  Play,
  RefreshCw,
  ScanLine,
  Split,
  Upload,
} from "lucide-react";
import { type Source, type Form } from "~/lib/invoice-ops/capture";
import { type EventRow, type Run } from "~/lib/invoice-ops/decision";
import {
  digest,
  pool,
  standard,
  type Snapshot,
} from "~/lib/invoice-ops/import";
import {
  cases,
  describe,
  manualCases,
  processInput,
  sampleFile,
} from "./client";
import { Preview, Ready, Result, Timeline, Manual } from "./Inspect";
import { History, Orders, Dialog, ImportForm } from "./Records";
import "./workspace.css";

const tabs = ["Process", "History", "Review", "Orders"] as const;
type Tab = (typeof tabs)[number];
const routes = [Files, HistoryIcon, ClipboardCheck, BookOpen];
const icons = [FileCheck2, Split, Copy, FileQuestion, ScanLine, FilePenLine];
const storage = "invoiceops-v2-runs";
const cap = 100;

export default function Workspace({ assisted }: { assisted: boolean }) {
  const [tab, setTab] = useState<Tab>("Process"),
    [modal, setModal] = useState(""),
    [alert, setAlert] = useState(""),
    [warning, warn] = useState("");
  const [snap, setSnap] = useState<Snapshot>(standard),
    [history, save] = useState<Run[]>([]),
    [ready, init] = useState(false);
  const [scenario, pick] = useState(0),
    [part, step] = useState(0),
    [file, setFile] = useState<File>(),
    [manual, edit] = useState<Form>(),
    [code, setCode] = useState("");
  const [selected, choose] = useState(""),
    [busy, setBusy] = useState(false),
    [events, trace] = useState<EventRow[]>([]),
    [quote, mark] = useState<Source>();
  const [drag, setDrag] = useState(false);
  const upload = useRef<HTMLInputElement>(null),
    match = useRef<HTMLInputElement>(null),
    memory = useRef(new Map<string, File>()),
    lock = useRef(false),
    ticket = useRef(0);
  const source = useRef<HTMLDivElement>(null),
    output = useRef<HTMLDivElement>(null),
    view = useRef<HTMLDivElement>(null);
  const runs = history.filter((r) => r.snapshot === snap.id),
    run = runs.find((r) => r.id === selected);
  const review = runs.filter(
    (r) => !r.decision || r.decision.entry.status === "Held",
  ).length;
  const example = cases[scenario],
    name = example?.files[part],
    next = example?.files[part + 1];
  const isSample = snap.id === pool;
  function reset() {
    ticket.current++;
    choose("");
    mark(undefined);
    setTab("Process");
    setAlert("");
    setCode("");
    edit(undefined);
    setFile(undefined);
    pick(-1);
    step(0);
    trace([]);
    if (view.current) view.current.scrollTop = 0;
    if (output.current) output.current.scrollTop = 0;
  }
  async function load(i: number, n = 0) {
    reset();
    const token = ticket.current;
    pick(i);
    step(n);
    try {
      const f = await sampleFile(cases[i]!.files[n]!);
      if (token === ticket.current) setFile(f);
    } catch (e) {
      if (token === ticket.current) setAlert(describe(e));
    }
  }
  useEffect(() => {
    try {
      const previous = JSON.parse(
        sessionStorage.getItem(storage) ?? "[]",
      ) as Run[];
      if (
        !Array.isArray(previous) ||
        previous.length > cap ||
        previous.some((r) => !r?.id || !r.snapshot)
      )
        throw Error("Invalid session");
      save(previous);
    } catch {
      warn("Could not read session storage. This page will use memory only.");
    }
    init(true);
    let current = true;
    const initial = ticket.current;
    void sampleFile("happy")
      .then((f) => {
        if (current && ticket.current === initial) setFile(f);
      })
      .catch((e: unknown) => {
        if (current) setAlert(describe(e));
      });
    return () => {
      current = false;
    };
  }, []);
  useEffect(() => {
    if (!ready || warning) return;
    try {
      sessionStorage.setItem(storage, JSON.stringify(history));
    } catch {
      warn(
        "Tab storage is full. Export your results before you leave. New runs are in memory only.",
      );
    }
  }, [history, ready, warning]);
  function change(s: Snapshot) {
    setSnap(s);
    setModal("");
    void load(0);
  }
  function uploaded(f?: File) {
    if (!f || busy) return;
    if (!/\.pdf$/i.test(f.name) || f.size > 12 * 1024 * 1024) {
      setAlert("Choose a .pdf file of up to 12 MB.");
      return;
    }
    reset();
    setFile(f);
  }
  async function reattach(f?: File) {
    if (!f || !run) return;
    if (
      f.size <= 12 * 1024 * 1024 &&
      (await digest(await f.arrayBuffer())) === run.decision?.source.hash
    ) {
      setFile(f);
      setAlert("");
    } else setAlert("This file does not match the original fingerprint.");
  }
  function go(t: Tab) {
    setTab(t);
    setAlert("");
    if (view.current) view.current.scrollTop = 0;
  }
  async function inspect(id: string) {
    const old = runs.find((r) => r.id === id);
    if (!old) return;
    reset();
    choose(id);
    const token = ticket.current;
    if (old.sample) {
      try {
        const f = await sampleFile(old.sample);
        if (token === ticket.current) {
          if (
            old.decision?.source.hash &&
            (await digest(await f.arrayBuffer())) !== old.decision.source.hash
          )
            throw Error("The bundled PDF has changed. Reattach the original.");
          if (token === ticket.current) setFile(f);
        }
      } catch (e) {
        setAlert(describe(e));
      }
    } else if (old.file === "Manual entry")
      edit(old.decision?.source.values ?? manualCases[0]!.fields);
    else setFile(memory.current.get(old.id));
  }
  async function execute(advance = false) {
    if (lock.current || history.length >= cap || !ready) return;
    lock.current = true;
    setBusy(true);
    choose("");
    mark(undefined);
    setAlert("");
    trace([]);
    const id = "R" + String(history.length + 1).padStart(3, "0");
    const sample = advance ? next : name;
    const base = {
      id,
      snapshot: snap.id,
      at: new Date().toISOString(),
      file: manual
        ? "Manual entry"
        : sample
          ? sample + ".pdf"
          : (file?.name ?? "Upload"),
      sample,
    };
    let seen: EventRow[] = [];
    if (output.current) {
      output.current.scrollTop = 0;
      if (window.innerWidth < 960)
        output.current.scrollIntoView({ block: "start" });
    }
    try {
      let current = file;
      if (advance && next) {
        current = await sampleFile(next);
        step(part + 1);
        setFile(current);
      }
      const result = await processInput(
        id,
        snap,
        runs,
        current,
        manual,
        code.trim(),
        (rows) => {
          seen = rows;
          trace(rows);
        },
      );
      if (current && !sample) {
        if (memory.current.size >= 8)
          memory.current.delete(memory.current.keys().next().value!);
        memory.current.set(id, current);
      }
      save((prev) => [...prev, { ...base, ...result }]);
    } catch (e) {
      const failure = describe(e);
      save((prev) => [
        ...prev,
        {
          ...base,
          failure,
          events: [
            ...seen,
            { stage: "error", details: failure, at: new Date().toISOString() },
          ],
        },
      ]);
    } finally {
      choose(id);
      setBusy(false);
      lock.current = false;
      setCode("");
      if (output.current) output.current.scrollTop = 0;
    }
  }
  function focus(l: Source) {
    mark(l);
    if (window.innerWidth < 960)
      source.current?.scrollIntoView({ block: "start" });
  }
  function fresh() {
    try {
      sessionStorage.removeItem(storage);
      warn("");
    } catch {
      warn("Memory only for this session.");
    }
    save([]);
    memory.current.clear();
    change(standard);
  }
  const disabled = busy || !ready;
  return (
    <div
      className="ioDesk"
      onDragOver={(e) => {
        e.preventDefault();
        if (!busy && e.dataTransfer.types.includes("Files")) setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setDrag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (e.dataTransfer.files.length === 1)
          uploaded(e.dataTransfer.files[0]);
        else setAlert("Choose one PDF at a time.");
      }}
    >
      <header className="top">
        <div className="brand">
          <span>
            <Layers3 />
          </span>
          Invoice<span>Ops</span>
        </div>
        <nav aria-label="Invoice workspace">
          {tabs.map((t, i) => {
            const Icon = routes[i]!;
            return (
              <button
                key={t}
                aria-current={tab === t ? "page" : undefined}
                disabled={disabled}
                onClick={() => go(t)}
              >
                <Icon />
                {t}
                {t === "Review" && review > 0 && <b>{review}</b>}
                {t === "History" && runs.length > 0 && <b>{runs.length}</b>}
              </button>
            );
          })}
        </nav>
        <div className="right">
          <button
            aria-label="How it works"
            title="How it works"
            onClick={() => setModal("help")}
          >
            <CircleHelp />
          </button>
          <button
            className="reset"
            disabled={disabled}
            onClick={() => setModal("reset")}
          >
            <RefreshCw />
            Reset
          </button>
          <Link href="/" prefetch={false} title="Peeyush Labs home">
            Peeyush Labs
          </Link>
        </div>
      </header>
      <input
        hidden
        type="file"
        ref={upload}
        accept="application/pdf,.pdf"
        aria-label="Choose invoice PDF"
        onChange={(e) => {
          uploaded(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        hidden
        type="file"
        ref={match}
        accept=".pdf"
        aria-label="Original file"
        onChange={(e) => {
          void reattach(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {(alert || warning || history.length >= cap) && (
        <div role="alert" className="notice">
          {alert ||
            warning ||
            "100 runs saved. Export your reports and reset to continue."}
        </div>
      )}
      {drag && (
        <div className="drag">
          <Upload />
          Drop one PDF to open it
        </div>
      )}
      <div className="content" ref={view}>
        {tab === "Process" ? (
          <div className="work">
            <aside>
              <div className="asideHead">
                <h1>Invoice desk</h1>
                <p>Check an invoice against its order.</p>
              </div>
              <div className="inputs">
                <button
                  className="dropzone"
                  disabled={disabled}
                  onClick={() => upload.current?.click()}
                >
                  <Upload />
                  <span>
                    <strong>Upload PDF</strong>
                    <small>or drop a file · 12 MB max</small>
                  </span>
                </button>
                <button
                  className="manualBtn"
                  disabled={disabled}
                  onClick={() => {
                    reset();
                    edit({ ...manualCases[0]!.fields });
                  }}
                >
                  <FilePenLine /> Enter fields
                </button>
              </div>
              <div className="eyebrow">Sample invoices</div>
              <div className="cases">
                {cases.map((c, i) => {
                  const Icon = icons[i]!;
                  return (
                    <button
                      key={i}
                      disabled={disabled}
                      aria-pressed={i === scenario}
                      onClick={() => load(i)}
                    >
                      <Icon />
                      <span>
                        {c.title}
                        <small>{c.supplier}</small>
                      </span>
                      {c.files.length > 1 ? (
                        <em>{c.files.length}</em>
                      ) : (
                        <ChevronRight />
                      )}
                    </button>
                  );
                })}
              </div>
              <button
                className="book"
                disabled={disabled}
                onClick={() => go("Orders")}
              >
                <FolderOpen />
                <span>
                  {isSample ? "Sample orders" : "CSV · " + snap.id.slice(4, 12)}
                  <small>
                    {snap.book.orders.length} orders ·{" "}
                    {snap.book.vendors.length} suppliers
                  </small>
                </span>
                <ChevronRight />
              </button>
            </aside>
            <div className="sourceWrap" ref={source}>
              {!manual && !file && example ? (
                <div className="panel center">
                  <LoaderCircle className="spin" />
                  Loading sample
                </div>
              ) : manual ? (
                <Manual form={manual} set={edit} disabled={disabled || !!run} />
              ) : (
                <Preview
                  file={file}
                  quote={quote}
                  key={file?.name + String(part)}
                  clear={() => mark(undefined)}
                  onPick={() => match.current?.click()}
                >
                  {example && example.files.length > 1 && (
                    <div className="sequence">
                      {example.steps.map((s, i) => (
                        <button
                          aria-label={s}
                          aria-pressed={part === i}
                          key={i}
                          disabled={disabled}
                          onClick={() => load(scenario, i)}
                        >
                          <b>{i + 1}</b>
                          <span>{s}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </Preview>
              )}
            </div>
            {!run && !busy && (
              <button
                className="primary quickrun"
                disabled={
                  disabled || (!file && !manual) || history.length >= cap
                }
                onClick={() => execute()}
              >
                <Play fill="currentColor" /> Run invoice
              </button>
            )}
            <section
              className="panel output"
              aria-label="Invoice decision"
              ref={output}
            >
              <div className="live" role="status" aria-live="polite">
                {busy
                  ? events.at(-1)?.details
                  : run
                    ? (run.decision?.entry.status ?? "Processing failed")
                    : ""}
              </div>
              {busy ? (
                <>
                  <div className="processing">
                    <LoaderCircle className="spin" /> Processing invoice
                  </div>
                  <Timeline events={events} busy />
                </>
              ) : run ? (
                <Result
                  run={run}
                  key={run.id}
                  goTo={inspect}
                  quote={quote}
                  focus={focus}
                  extra={
                    <div className="resultbuttons">
                      {next && !run.failure ? (
                        <button
                          className="primary"
                          disabled={history.length >= cap}
                          onClick={() => execute(true)}
                        >
                          Run next PDF{" "}
                          <span>
                            {part + 2}/{example.files.length}
                          </span>
                          <ArrowRight />
                        </button>
                      ) : manual ? (
                        <button
                          className="secondary"
                          onClick={() => choose("")}
                        >
                          Edit and run again
                        </button>
                      ) : scenario < 0 && run.sample ? (
                        <button
                          className="secondary"
                          onClick={() => go("History")}
                        >
                          Back to history
                        </button>
                      ) : (
                        <button
                          className="secondary"
                          disabled={!file || history.length >= cap}
                          onClick={() => execute()}
                        >
                          <RefreshCw /> Run again
                        </button>
                      )}
                      {run.decision?.entry.status === "Held" && (
                        <button
                          className="textLink"
                          onClick={() => go("Review")}
                        >
                          Review queue <ArrowRight />
                        </button>
                      )}
                    </div>
                  }
                />
              ) : (
                <>
                  <div className="eyebrow">
                    <span className="dot" />{" "}
                    {isSample ? "Sample orders" : "Imported orders"}
                  </div>
                  <h2 className="readyTitle">
                    {manual
                      ? "Manual entry"
                      : (example?.title ?? "Your invoice")}
                  </h2>
                  <p>
                    {example && example.files.length > 1
                      ? `File ${part + 1} of ${example.files.length} · ${example.steps[part]}`
                      : manual
                        ? "Review your entries before running the checks."
                        : (example?.supplier ??
                          "Use synthetic documents only.")}
                  </p>
                  <button
                    className="primary run"
                    disabled={
                      disabled || (!file && !manual) || history.length >= cap
                    }
                    onClick={() => execute()}
                  >
                    <Play fill="currentColor" /> Run invoice
                  </button>
                  {assisted && !example && !manual && (
                    <details>
                      <summary>Optional assisted reading</summary>
                      <p>
                        Entering a valid code sends this file to OpenAI. Confirm
                        the readings before taking action. Leave blank for local
                        reading.
                      </p>
                      <input
                        type="password"
                        autoComplete="off"
                        value={code}
                        placeholder="Access code"
                        onChange={(e) => setCode(e.target.value)}
                      />
                    </details>
                  )}
                  <Ready manual={!!manual} />
                  <div className="privacy">
                    <Check />{" "}
                    <span>
                      Use synthetic data only. No payments are sent.{" "}
                      <button
                        className="textLink"
                        onClick={() => setModal("help")}
                      >
                        How data is handled
                      </button>
                    </span>
                  </div>
                </>
              )}
            </section>
          </div>
        ) : tab === "Orders" ? (
          <Orders
            runs={runs}
            book={snap.book}
            open={inspect}
            importData={() => setModal("csv")}
            restore={isSample ? undefined : () => change(standard)}
          />
        ) : (
          <History
            key={tab}
            runs={runs}
            open={inspect}
            work={() => go("Process")}
            review={tab === "Review"}
            note={(id, note) =>
              save((prev) =>
                prev.map((r) =>
                  r.id === id
                    ? { ...r, note, notedAt: new Date().toISOString() }
                    : r,
                ),
              )
            }
          />
        )}
      </div>
      {modal === "help" && (
        <Dialog title="How InvoiceOps works" close={() => setModal("")}>
          <h3>Try a real PDF</h3>
          <p>
            Run the clean invoice, then select its total to locate the source.
            For split billing, process the three PDFs in order. Each approval
            changes the available balance in this tab.
          </p>
          <h3>What leaves the browser</h3>
          <p>
            Standard reading uses PDF.js and English OCR locally. The site
            receives text, source positions, a file fingerprint, procurement
            records and prior decision details to run its checks. Standard mode
            keeps the PDF bytes on this device.
          </p>
          <h3>What persists</h3>
          <p>
            History and source excerpts use this tab’s session storage. The last
            eight uploaded files stay in memory until refresh or reset. Use
            synthetic data only. Other tabs have independent balances. There is
            no payment or accounting connection.
          </p>
          <button className="primary" onClick={() => setModal("")}>
            Got it
          </button>
        </Dialog>
      )}
      {modal === "reset" && (
        <Dialog title="Reset this tab?" close={() => setModal("")}>
          <p>
            This clears all {history.length} runs, notes and imported balances
            in this tab. Download anything you need from History first.
          </p>
          <div className="buttons">
            <button className="secondary" onClick={() => setModal("")}>
              Cancel
            </button>
            <button className="primary" onClick={fresh}>
              Reset workspace
            </button>
          </div>
        </Dialog>
      )}
      {modal === "csv" && (
        <ImportForm close={() => setModal("")} done={change} />
      )}
    </div>
  );
}
