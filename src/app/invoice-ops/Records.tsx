import { useState, type ReactNode } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  FileUp,
  Inbox,
  Search,
  X,
} from "lucide-react";
import { money, tolerance, type Book } from "~/lib/invoice-ops/book";
import { ledger, type Run } from "~/lib/invoice-ops/decision";
import { parseBook, snapshot, type Snapshot } from "~/lib/invoice-ops/import";
import { asEntries, describe, download, samples } from "./client";
import { Badge } from "./Inspect";

export function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <dialog
      className="modal panel"
      aria-label={title}
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      onCancel={close}
    >
      <div className="dialoghead">
        <h2>{title}</h2>
        <button aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function ImportForm({
  done,
  close,
}: {
  done: (s: Snapshot) => void;
  close: () => void;
}) {
  const [po, setPo] = useState<File>(),
    [sup, setSup] = useState<File>(),
    [err, setErr] = useState("");
  async function submit() {
    try {
      if (!po || po.size > 250000 || (sup && sup.size > 250000))
        throw Error("Use CSV files under 250 KB.");
      const book = parseBook(
        await po.text(),
        sup ? await sup.text() : undefined,
      );
      done(await snapshot(book));
    } catch (e) {
      setErr(describe(e));
    }
  }
  return (
    <Dialog title="Import procurement data" close={close}>
      <p>
        Use synthetic data. Each pair of CSVs keeps its own balances and history
        in this tab. Reimport the same rows after a refresh to resume.
      </p>
      <div className="buttons">
        <a className="textLink" download href={samples + "purchase_orders.csv"}>
          <Download /> Order template
        </a>
        <a className="textLink" download href={samples + "vendors.csv"}>
          <Download /> Supplier template
        </a>
      </div>
      <label>
        Purchase orders
        <input
          type="file"
          accept=".csv"
          onChange={(e) => setPo(e.target.files?.[0])}
        />
      </label>
      <label>
        Supplier register
        <input
          type="file"
          accept=".csv"
          onChange={(e) => setSup(e.target.files?.[0])}
        />
      </label>
      <p>
        Use both files for the templates above. Only the older six-column order
        format works by itself.
      </p>
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
      <button disabled={!po} className="primary" onClick={submit}>
        <FileUp /> Load records
      </button>
    </Dialog>
  );
}
export function Orders({
  runs,
  book,
  open,
  importData,
  restore,
}: {
  runs: Run[];
  book: Book;
  open: (id: string) => void;
  importData: () => void;
  restore?: () => void;
}) {
  const [q, setQ] = useState("");
  const history = asEntries(runs);
  const items = book.orders
    .map((order) => ({
      ...ledger(order, history),
      v: book.vendors.find((v) => v.id === order.vendor)!,
    }))
    .filter(({ order, v }) =>
      [order.id, order.currency, v.id, v.name, v.status, order.state]
        .join(" ")
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
    );
  return (
    <div className="records">
      <div className="pageHead">
        <div>
          <div className="eyebrow">Procurement</div>
          <h1>Purchase orders</h1>
          <p>
            Balances include opening usage and approved invoices in this
            dataset.
          </p>
        </div>
        <div className="buttons">
          {restore && (
            <button className="secondary" onClick={restore}>
              Use sample orders
            </button>
          )}
          <button className="primary" onClick={importData}>
            <FileUp /> Import CSV
          </button>
        </div>
      </div>
      <div className="filters">
        <label className="search">
          <Search />
          <input
            aria-label="Search purchase orders"
            placeholder="Search orders, suppliers or status"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <span className="muted">{items.length} orders</span>
      </div>
      <div className="panel list orderlist">
        <div className="tr header">
          <span>Order / supplier</span>
          <span>Terms</span>
          <span>Order value</span>
          <span>Used</span>
          <span>Remaining</span>
          <span>Approvals</span>
        </div>
        {items.map(({ order: o, v, used, before, related }) => (
          <div key={o.id} className="tr">
            <span>
              <strong>{o.id}</strong>
              <small>
                {v.name} · {v.id}
              </small>
            </span>
            <span>
              {v.status === "BLOCKED"
                ? "Blocked supplier"
                : o.state !== "OPEN"
                  ? o.state
                  : o.split
                    ? "Split allowed"
                    : "One invoice"}
              <small>± {money(tolerance(o), o.currency)}</small>
            </span>
            <span>
              {money(o.value, o.currency)}
              <small>{o.currency}</small>
            </span>
            <span>
              {money(used, o.currency)}
              <small>{money(o.opening, o.currency)} opening</small>
            </span>
            <strong>
              {money(before, o.currency)}
              <small>
                {o.state !== "OPEN" ||
                v.status === "BLOCKED" ||
                before <= 0 ||
                (!o.split && used > 0)
                  ? "Unavailable"
                  : "Open"}
              </small>
            </strong>
            <span>
              {related.length
                ? related.map((id) => (
                    <button
                      key={id}
                      className="textLink"
                      onClick={() => open(id)}
                    >
                      {id}
                    </button>
                  ))
                : "—"}
            </span>
          </div>
        ))}
        {!items.length && (
          <div className="empty">No matching purchase orders.</div>
        )}
      </div>
      <p className="muted">
        Tolerance is the lower of the fixed cap and the percentage of original
        order value. The remaining amount excludes tolerance.
      </p>
    </div>
  );
}
export function History({
  runs,
  review,
  open,
  work,
  note,
}: {
  runs: Run[];
  review: boolean;
  open: (id: string) => void;
  work: () => void;
  note: (id: string, s: string) => void;
}) {
  const [q, setQ] = useState(""),
    [filter, setFilter] = useState("All"),
    [editing, setEditing] = useState<Run>(),
    [draft, setDraft] = useState("");
  const status = (r: Run) => r.decision?.entry.status ?? "Failed";
  const rows = [...runs].reverse().filter((r) => {
    const d = r.decision;
    return (
      (review
        ? ["Held", "Failed"].includes(status(r))
        : filter === "All" || filter === status(r)) &&
      [
        r.id,
        r.file,
        r.note,
        d?.source.values.vendor,
        d?.source.values.number,
        d?.entry.po,
        d?.action,
        d?.reason,
        d?.headline,
        r.failure,
        d?.code,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q.toLowerCase().trim())
    );
  });
  return (
    <div className="records">
      <div className="pageHead">
        <div>
          <div className="eyebrow">Current dataset</div>
          <h1>{review ? "Review queue" : "Run history"}</h1>
          <p>
            {review
              ? "Check the source and record your follow-up. Notes never change a decision."
              : "Open any run to inspect its evidence, checks and effect on the order."}
          </p>
        </div>
        <button
          className="secondary"
          onClick={() => download("InvoiceOps-history.json", rows)}
          disabled={!rows.length}
        >
          <Download /> Export results
        </button>
      </div>
      {!review && (
        <div className="summaryStats panel">
          {["All", "Approved", "Held", "Rejected", "Failed"].map((s) => (
            <button
              className={s}
              aria-pressed={filter === s}
              key={s}
              onClick={() => setFilter(s)}
            >
              <span>{s === "All" ? "All runs" : s}</span>
              <strong>
                {s === "All"
                  ? runs.length
                  : runs.filter((r) => status(r) === s).length}
              </strong>
            </button>
          ))}
        </div>
      )}
      <div className="filters">
        <label className="search">
          <Search />
          <input
            aria-label="Search runs"
            placeholder="Search invoice, supplier, reason or action"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <span className="muted">
          {rows.length} {rows.length === 1 ? "result" : "results"}
        </span>
      </div>
      <div className={"panel list " + (review ? "reviewlist" : "")}>
        {rows.length > 0 && (
          <div className="tr header">
            <span>Invoice</span>
            <span>Amount</span>
            <span>Result</span>
            <span>{review ? "Reason and next action" : "Reason"}</span>
            <span>{review ? "Follow-up" : "Run"}</span>
          </div>
        )}
        {rows.map((r) => {
          const d = r.decision,
            e = d?.entry;
          const show = (text: string | undefined, fallback: string) =>
            text?.trim().length ? text : fallback;
          return (
            <div key={r.id} className="tr">
              <button className="vendorLink" onClick={() => open(r.id)}>
                <strong>{show(d?.source.values.vendor, r.file)}</strong>
                <small>
                  {show(d?.source.values.number, "No number")} ·{" "}
                  {show(e?.po, "No PO")}
                </small>
              </button>
              <span>{e ? money(e.gross, e.currency) : "—"}</span>
              <span>
                <Badge status={status(r)} />
              </span>
              <span>
                {d?.headline ?? "Processing failed"}
                <small>
                  {review
                    ? (d?.action ?? r.failure)
                    : r.file +
                      " · " +
                      new Date(r.at).toLocaleTimeString("en-GB")}
                </small>
              </span>
              <span>
                {review ? (
                  <>
                    <button
                      className="textLink"
                      onClick={() => {
                        setEditing(r);
                        setDraft(r.note ?? "");
                      }}
                    >
                      {r.note ? "Edit note" : "Add note"}
                    </button>
                    {r.note && <small>{r.note}</small>}
                  </>
                ) : (
                  r.id
                )}
              </span>
              <button
                className="open"
                onClick={() => open(r.id)}
                aria-label={"Open " + r.id}
              >
                <ChevronRight />
              </button>
            </div>
          );
        })}
        {!rows.length && (
          <div className="empty">
            <Inbox />
            <h2>
              {q || filter !== "All"
                ? "No matching runs"
                : review
                  ? "Nothing needs review"
                  : "No invoices processed yet"}
            </h2>
            <button className="textLink" onClick={work}>
              Process an invoice <ArrowRight />
            </button>
          </div>
        )}
      </div>
      {editing && (
        <Dialog
          title={"Follow-up · " + editing.id}
          close={() => setEditing(undefined)}
        >
          <p>{editing.decision?.action ?? editing.failure}</p>
          <label>
            Review note
            <textarea
              maxLength={350}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Record who needs to confirm the issue and what you requested."
            />
          </label>
          <button
            className="primary"
            onClick={() => {
              note(editing.id, draft.trim());
              setEditing(undefined);
            }}
          >
            <Check /> Save note
          </button>
        </Dialog>
      )}
    </div>
  );
}
