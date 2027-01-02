import { useState, useEffect, useRef, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  Download,
  FileSearch,
  FileText,
  Focus,
  LoaderCircle,
  Minus,
  Plus,
  ScanLine,
  ShieldCheck,
  UploadCloud,
  XCircle,
} from "lucide-react";
import {
  fields,
  type Field,
  type Form,
  type Source,
} from "~/lib/invoice-ops/capture";
import { currencies, money } from "~/lib/invoice-ops/book";
import type { Run, Decision, EventRow } from "~/lib/invoice-ops/decision";
import { describe, download, eventNames, manualCases, reader } from "./client";

export function Preview({
  file,
  onPick,
  quote,
  clear,
  children,
}: {
  file?: File;
  onPick: () => void;
  quote?: Source;
  clear: () => void;
  children?: ReactNode;
}) {
  const [page, setPage] = useState(1),
    [pages, setPages] = useState(1),
    [zoom, setZoom] = useState(100),
    [src, setSrc] = useState(""),
    [err, setErr] = useState("");
  const mark = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (quote) setPage(quote.page);
  }, [quote]);
  useEffect(() => {
    let current = true,
      url = "";
    setSrc("");
    setErr("");
    if (file)
      void reader()
        .then((m) => m.preview(file, page))
        .then(({ image, pages }) => {
          if (current) {
            url = URL.createObjectURL(image);
            setSrc(url);
            setPages(pages);
          }
        })
        .catch((e: unknown) => {
          if (current) setErr(describe(e));
        });
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, page]);
  useEffect(() => {
    if (src && quote)
      mark.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [src, quote, zoom]);
  const [x = 0, y = 0, w = 0, h = 0] = quote?.box ?? [];
  return (
    <section className="sourcePane panel" aria-label="Source document">
      <div className="bar">
        <FileText />
        <strong title={file?.name}>{file?.name ?? "Source PDF"}</strong>
        {file && (
          <>
            <button
              title="Download source PDF"
              aria-label="Download source PDF"
              onClick={() => {
                const a = document.createElement("a");
                a.href = URL.createObjectURL(file);
                a.download = file.name;
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 1500);
              }}
            >
              <Download />
            </button>
            <span className="vline" />
            <button
              aria-label="Zoom out"
              disabled={zoom <= 70}
              onClick={() => setZoom(zoom - 15)}
            >
              <Minus />
            </button>
            <button aria-label="Reset zoom" onClick={() => setZoom(100)}>
              {zoom}%
            </button>
            <button
              aria-label="Zoom in"
              disabled={zoom >= 250}
              onClick={() => setZoom(zoom + 15)}
            >
              <Plus />
            </button>
          </>
        )}
      </div>
      {children}
      <div className="paperwell">
        {!file ? (
          <div className="center">
            <UploadCloud />
            <p>
              Original files stay in memory. Reattach this PDF to see its
              highlights.
            </p>
            <button className="secondary" onClick={onPick}>
              Reattach PDF
            </button>
          </div>
        ) : err ? (
          <div className="center" role="alert">
            <AlertTriangle />
            {err}
          </div>
        ) : !src ? (
          <div className="center">
            <LoaderCircle className="spin" />
            Opening document
          </div>
        ) : (
          <div className="sheet" style={{ width: zoom + "%" }}>
            {/* The image is a private, transient canvas rendering with an exact page-relative overlay. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={file.name + " page " + page}
              onLoad={() => {
                if (quote)
                  mark.current?.scrollIntoView({
                    block: "nearest",
                    inline: "nearest",
                  });
              }}
            />
            {quote?.page === page && (
              <div
                className="highlight"
                ref={mark}
                style={{
                  left: x * 100 + "%",
                  top: y * 100 + "%",
                  height: h * 100 + "%",
                  width: w * 100 + "%",
                }}
              />
            )}
          </div>
        )}
      </div>
      <div className="bar bottom">
        <span>
          {quote ? (
            <>
              <Focus />
              {quote.method} · “{quote.text}”
            </>
          ) : (
            <>
              <FileSearch />
              Original PDF
            </>
          )}
        </span>
        <div>
          {pages > 1 && (
            <button
              aria-label="Previous page"
              disabled={page <= 1}
              onClick={() => {
                clear();
                setPage(page - 1);
              }}
            >
              <ChevronLeft />
            </button>
          )}{" "}
          {page} / {pages}{" "}
          {pages > 1 && (
            <button
              aria-label="Next page"
              disabled={page >= pages}
              onClick={() => {
                clear();
                setPage(page + 1);
              }}
            >
              <ChevronRight />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

export function Manual({
  form,
  set,
  disabled,
}: {
  form: Form;
  set: (f: Form) => void;
  disabled: boolean;
}) {
  return (
    <section className="panel manual">
      <h2>Invoice fields</h2>
      <p>
        Enter a record or edit an example. Every field you enter goes through
        the same order checks.
      </p>
      <label>
        Start from
        <select
          disabled={disabled}
          value=""
          onChange={(e) => set(manualCases[Number(e.target.value)]!.fields)}
        >
          <option value="" disabled>
            Choose a starting point
          </option>
          {manualCases.map((c, i) => (
            <option key={c.label} value={i}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <div className="pairs">
        {(Object.keys(fields) as Field[]).map((k) => (
          <label key={k}>
            {fields[k]}
            {k === "currency" ? (
              <select
                disabled={disabled}
                value={form[k]}
                onChange={(e) => set({ ...form, [k]: e.target.value })}
              >
                {currencies.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            ) : (
              <input
                maxLength={160}
                disabled={disabled}
                value={form[k]}
                type={k === "date" ? "date" : "text"}
                onChange={(e) => set({ ...form, [k]: e.target.value })}
              />
            )}
          </label>
        ))}
      </div>
      <p>
        Enter the gross total. If you include tax, enter its subtotal too. Use
        the supplier’s registered name or ID.
      </p>
    </section>
  );
}
const pipeline = [
  [ScanLine, "Read the invoice", "Extract text or run OCR on a scan."],
  [FileSearch, "Verify the amounts", "Check items, subtotal and tax."],
  [ShieldCheck, "Match the order", "Check the supplier, PO and prior bills."],
  [CircleCheck, "Record the decision", "Only approvals reduce the balance."],
] as const;
export function Ready({ manual }: { manual: boolean }) {
  return (
    <div className="ready">
      <div className="eyebrow">Processing steps</div>
      {pipeline.map(([Icon, name, desc], i) => (
        <div className="stage" key={name}>
          <div className="stageIcon">
            <Icon />
          </div>
          <div>
            <strong>{manual && !i ? "Read your entries" : name}</strong>
            <p>{manual && !i ? "Use the fields you supplied." : desc}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
export function Timeline({
  events,
  busy,
}: {
  events: EventRow[];
  busy: boolean;
}) {
  return (
    <div className="timeline">
      {events.map((e, i) => (
        <div className="stage" key={i}>
          <div className="stageIcon">
            {busy && i === events.length - 1 ? (
              <LoaderCircle className="spin" />
            ) : e.stage === "error" ? (
              <AlertTriangle />
            ) : (
              <Check />
            )}
          </div>
          <div>
            <strong>{eventNames[e.stage] ?? e.stage}</strong>
            <time>{new Date(e.at).toISOString().slice(11, 23)}</time>
            <p>{e.details}</p>
          </div>
        </div>
      ))}
      <p className="muted">Event times in UTC</p>
    </div>
  );
}
export function Badge({ status }: { status: string }) {
  const Icon =
    status === "Approved"
      ? CircleCheck
      : status === "Rejected"
        ? XCircle
        : status === "Held"
          ? Clock3
          : AlertTriangle;
  return (
    <span className={"badge " + status}>
      <Icon />
      {status}
    </span>
  );
}
function Evidence({
  d,
  focus,
  quote,
}: {
  d: Decision;
  focus: (l: Source) => void;
  quote?: Source;
}) {
  const s = d.source;
  return (
    <div className="evidence">
      <p>
        {s.methods.join(" · ")}{" "}
        {s.hash && " · Select a value to locate it on the page."}
      </p>
      {(Object.keys(fields) as Field[]).map((k) => {
        if (
          !s.values[k] &&
          ["due", "tax", "subtotal", "supplierId"].includes(k)
        )
          return null;
        const quotes = s.evidence[k];
        return (
          <div key={k} className="fieldrow">
            <span>{fields[k]}</span>
            <div>
              {quotes?.length ? (
                quotes.map((q, i) => (
                  <button
                    key={i}
                    className={quote === q ? "chosen" : ""}
                    onClick={() => focus(q)}
                    title={q.text}
                  >
                    {i ? q.text : s.values[k]}
                    <Focus />
                  </button>
                ))
              ) : (
                <strong>{s.values[k] || "Missing"}</strong>
              )}
            </div>
          </div>
        );
      })}
      {s.items.length > 0 && (
        <>
          <h3>Line items</h3>
          {s.items.map((i) => (
            <button
              className="item"
              key={i.source.page + "-" + i.source.text}
              onClick={() => focus(i.source)}
            >
              <span>{i.description}</span>
              <span>
                {i.qty} × {money(i.rate, s.values.currency)} {i.ok ? "=" : "≠"}{" "}
                {money(i.amount, s.values.currency)} <Focus />
              </span>
            </button>
          ))}
        </>
      )}
      {quote && (
        <p className="excerpt">
          Page {quote.page} · {quote.method}{" "}
          {quote.confidence !== null
            ? " · OCR score " + quote.confidence + "/100"
            : ""}
          <br />“{quote.text}”
        </p>
      )}
    </div>
  );
}
function Summary({
  d,
  goTo,
  focus,
}: {
  d: Decision;
  goTo: (id: string) => void;
  focus: (l: Source) => void;
}) {
  const { source: s, impact: b, entry: e } = d;
  const line = s.evidence.gross?.[0];
  const code = b?.order.currency ?? e.currency;
  return (
    <>
      <div className="invoiceLine">
        <span>
          {s.values.vendor || e.vendor || "Unknown supplier"}
          <small>{s.values.number || "No invoice number"}</small>
        </span>
        <button
          className="amount"
          disabled={!line}
          title="Locate the invoice total"
          onClick={() => line && focus(line)}
        >
          {money(e.gross, e.currency)}
          {line && <Focus />}
        </button>
      </div>
      <h2>{d.headline}</h2>
      <p>{d.reason}</p>
      {d.prior && (
        <button className="textLink" onClick={() => goTo(d.prior)}>
          Open earlier run {d.prior} <ArrowRight />
        </button>
      )}
      {b && (
        <div className="balance">
          <div>
            <strong>{b.order.id}</strong>
            <span>
              {b.order.split ? "Split billing" : "Single invoice"} · {code}
            </span>
          </div>
          <div className="balanceValues">
            <span>
              Before<b>{money(b.before, code)}</b>
            </span>
            <ArrowRight />
            <span>
              After<b>{money(b.after, code)}</b>
            </span>
          </div>
          <div className="meter">
            <i
              style={{
                width: Math.min(100, (100 * b.used) / b.order.value) + "%",
              }}
            />
            <b
              style={{
                width:
                  Math.min(100, (100 * (b.before - b.after)) / b.order.value) +
                  "%",
              }}
            />
          </div>
          <div className="balanceFoot">
            <span>Order {money(b.order.value, code)}</span>
            <span>Tolerance {money(b.cap, code)}</span>
          </div>
          {b.related.length > 0 && (
            <div className="related">
              Earlier approvals{" "}
              {b.related.map((id) => (
                <button key={id} onClick={() => goTo(id)}>
                  {id}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className={"action " + e.status}>
        <strong>Next action</strong>
        <p>{d.action}</p>
      </div>
      <div className="checks">
        {d.checks.map((c) => (
          <details key={c.code}>
            <summary>
              <span className={c.result}>
                {c.result === "pass" ? (
                  <CircleCheck />
                ) : c.result === "skip" ? (
                  <Minus />
                ) : (
                  <AlertTriangle />
                )}
              </span>
              {c.title}
              <ChevronRight />
            </summary>
            <p>{c.detail}</p>
          </details>
        ))}
      </div>
    </>
  );
}
export function Result({
  run,
  goTo,
  focus,
  quote,
  extra,
}: {
  run: Run;
  goTo: (id: string) => void;
  focus: (l: Source) => void;
  quote?: Source;
  extra: ReactNode;
}) {
  const [tab, setTab] = useState("Decision");
  const d = run.decision;
  return (
    <>
      <div className="resultHead">
        <Badge status={d?.entry.status ?? "Failed"} />
        <span className="muted">{run.id}</span>
        <button
          onClick={() => download("InvoiceOps-" + run.id + ".json", run)}
          className="textLink"
        >
          <Download /> Audit JSON
        </button>
      </div>
      {extra}
      {d ? (
        <>
          <div className="tabs">
            {["Decision", "Evidence", "Trace"].map((t) => (
              <button
                key={t}
                aria-pressed={t === tab}
                onClick={() => setTab(t)}
              >
                {t}
              </button>
            ))}
          </div>
          {tab === "Decision" ? (
            <Summary d={d} focus={focus} goTo={goTo} />
          ) : tab === "Evidence" ? (
            <Evidence d={d} focus={focus} quote={quote} />
          ) : (
            <Timeline events={run.events} busy={false} />
          )}
        </>
      ) : (
        <>
          <h2>Unable to process</h2>
          <p>{run.failure}</p>
          <p>
            No order balance changed. Check the file or enter the invoice
            details manually.
          </p>
          <Timeline events={run.events} busy={false} />
        </>
      )}
    </>
  );
}
