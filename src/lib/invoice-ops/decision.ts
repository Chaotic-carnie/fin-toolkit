import {
  identity,
  key,
  money,
  tolerance,
  type Book,
  type Order,
} from "~/lib/invoice-ops/book";
import type { Capture } from "~/lib/invoice-ops/capture";

export type Verdict = "Approved" | "Held" | "Rejected";
export type Entry = {
  id: string;
  status: Verdict;
  vendor: string;
  po: string;
  number: string;
  gross: number | null;
  date: string;
  currency: string;
  subtotal: number | null;
  tax: number | null;
  hash: string;
};
export type Check = {
  code: string;
  title: string;
  detail: string;
  result: "pass" | "hold" | "block" | "skip";
  action?: string;
};
export type EventRow = { stage: string; details: string; at: string };
export type Impact = {
  order: Order;
  before: number;
  after: number;
  cap: number;
  projected: number | null;
  used: number;
  related: string[];
};
export type Decision = {
  entry: Entry;
  source: Capture;
  checks: Check[];
  impact: Impact | null;
  candidates: string[];
  prior: string;
  headline: string;
  reason: string;
  action: string;
  code: string;
};
export type Run = {
  id: string;
  snapshot: string;
  file: string;
  sample?: string;
  at: string;
  events: EventRow[];
  decision?: Decision;
  failure?: string;
  note?: string;
  notedAt?: string;
};

export function checkedHistory(raw: unknown) {
  if (!Array.isArray(raw) || raw.length >= 100)
    throw Error("Start a fresh session after 100 decisions.");
  return raw.map((item: unknown) => {
    const i = item as Entry;
    if (
      !i ||
      !["Approved", "Held", "Rejected"].includes(i.status) ||
      ![i.id, i.vendor, i.po, i.number, i.date, i.currency, i.hash].every(
        (t) => typeof t === "string" && t.length <= 160,
      ) ||
      ![i.gross, i.subtotal, i.tax].every(
        (n) =>
          n === null ||
          (Number.isSafeInteger(n) && n >= 0 && n <= 999999999999),
      ) ||
      (i.status === "Approved" && (!i.gross || !i.po || !i.vendor || !i.number))
    )
      throw Error("Invalid session history.");
    return i;
  });
}
export function ledger(order: Order, history: Entry[]) {
  const related = history.filter(
    (i) => i.status === "Approved" && i.po === order.id,
  );
  const used = related.reduce((s, i) => s + i.gross!, order.opening),
    cap = tolerance(order);
  return {
    order,
    used,
    related: related.map((r) => r.id),
    before: order.value - used,
    cap,
  };
}
export function decide(
  id: string,
  source: Capture,
  book: Book,
  history: Entry[],
): Decision {
  const { values: v, gross, subtotal, tax, hash, issues } = source;
  const checks: Check[] = [];
  const add = (
    code: string,
    title: string,
    detail: string,
    result: Check["result"] = "pass",
    action?: string,
  ) => checks.push({ code, title, detail, result, action });
  const order = book.orders.find((p) => identity(p.id) === identity(v.po));
  const byId = book.vendors.find(
    (s) => identity(s.id) === identity(v.supplierId),
  );
  const byName = book.vendors.find((s) =>
    [s.name, ...s.aliases].some((n) => key(n) === key(v.vendor)),
  );
  const supplier = byId ?? byName;
  const conflict =
    (!!v.supplierId && !byId) ||
    (!!v.vendor && !byName) ||
    (byId && byName && byId.id !== byName.id);
  const vendor = supplier?.id ?? "";
  const number = identity(v.number);
  const entry: Entry = {
    id,
    status: "Held",
    vendor,
    po: order?.id ?? key(v.po),
    number,
    gross,
    date: v.date,
    currency: v.currency,
    subtotal,
    tax,
    hash,
  };
  const replay = hash ? history.find((i) => i.hash === hash) : undefined;
  const known =
    vendor && number
      ? history.find((i) => i.vendor === vendor && i.number === number)
      : undefined;
  const prior = replay ?? known;
  const same =
    known?.status === "Approved" &&
    ["po", "date", "gross", "currency", "tax", "subtotal"].every(
      (k) => known[k as keyof Entry] === entry[k as keyof Entry],
    ) &&
    !issues.length &&
    !conflict;
  if (replay)
    add(
      "DUPLICATE_FILE",
      "Same PDF received twice",
      "The file fingerprint matches " + replay.id + ".",
      "block",
      "Keep the original decision. Close this copy without posting it.",
    );
  else if (same)
    add(
      "DUPLICATE_INVOICE",
      "Invoice already approved",
      "The supplier, invoice number, date, PO, currency and amounts match " +
        known.id +
        ".",
      "block",
      "Keep the earlier approval. Close the new copy.",
    );
  else if (known)
    add(
      "IDENTITY_CONFLICT",
      "Invoice number reused",
      "The supplier used this number in " +
        known.id +
        " with different or unresolved details.",
      "hold",
      "Reconcile the two versions with the supplier before releasing either.",
    );
  else if (vendor && number)
    add(
      "NEW_IDENTITY",
      "Duplicate check",
      "No earlier record for this supplier and invoice number.",
    );
  else
    add(
      "NO_IDENTITY",
      "Duplicate check",
      "Supplier or invoice number unavailable.",
      "skip",
    );
  if (issues.length || !number)
    add(
      "DOCUMENT_REVIEW",
      "Document needs review",
      issues.join(" ") || "Invalid invoice number.",
      "hold",
      "Ask the supplier for a corrected, complete invoice and verify the source values.",
    );
  else
    add(
      "DOCUMENT_OK",
      "Invoice details",
      source.taxNote +
        (source.items.length
          ? " Checked " + source.items.length + " item rows."
          : ""),
    );
  if (byId?.status === "BLOCKED" || byName?.status === "BLOCKED")
    add(
      "VENDOR_BLOCKED",
      "Blocked supplier",
      "The supplier register blocks this vendor.",
      "block",
      "Send the record to procurement for vendor review.",
    );
  else if (!supplier || conflict)
    add(
      "VENDOR_UNVERIFIED",
      "Supplier needs confirmation",
      "The printed name and ID must identify one approved supplier.",
      "hold",
      "Verify the supplier name and ID with procurement.",
    );
  else add("VENDOR_OK", "Approved supplier", supplier.name + " · " + vendor);
  const candidates: string[] = [];
  if (!v.po) {
    if (
      supplier?.status === "APPROVED" &&
      !conflict &&
      gross !== null &&
      gross > 0
    )
      for (const p of book.orders) {
        const { before, used, cap } = ledger(p, history);
        if (
          p.vendor === vendor &&
          p.state === "OPEN" &&
          p.currency === v.currency &&
          before > 0 &&
          gross <= before + cap &&
          (p.split || (!used && Math.abs(before - gross) <= cap))
        )
          candidates.push(p.id);
      }
    add(
      "PO_REFERENCE_MISSING",
      candidates.length > 1
        ? "Multiple possible orders"
        : "Missing PO reference",
      candidates.length
        ? "No printed PO. Possible matches include " +
            candidates.slice(0, 4).join(", ") +
            "."
        : "The invoice does not identify a purchase order.",
      "hold",
      "Ask procurement for the correct PO number before booking this invoice.",
    );
  } else if (!order)
    add(
      "PO_UNKNOWN",
      "Unknown purchase order",
      v.po + " is absent from these records.",
      "hold",
      "Ask procurement to confirm the order number.",
    );
  else if (
    order.state !== "OPEN" ||
    order.vendor !== vendor ||
    order.currency !== v.currency
  ) {
    const why = [
      order.state !== "OPEN" && "the order is " + order.state.toLowerCase(),
      order.vendor !== vendor && "the supplier differs",
      order.currency !== v.currency && "the currency differs",
    ]
      .filter(Boolean)
      .join(" and ");
    add(
      "PO_MISMATCH",
      "Order mismatch",
      order.id + " cannot be used because " + why + ".",
      "hold",
      "Request the correct open order and verify supplier and currency.",
    );
  } else
    add(
      "PO_MATCH",
      "Purchase order",
      order.id + " is open for this supplier in " + order.currency + ".",
    );
  let impact: Impact | null = null;
  if (order) {
    const base = ledger(order, history),
      { before, used, cap } = base;
    const projected =
      gross !== null && gross > 0 && v.currency === order.currency
        ? before - gross
        : null;
    impact = { ...base, projected, after: before };
    const format = (n: number) => money(n, order.currency);
    if (projected === null || order.vendor !== vendor || order.state !== "OPEN")
      add(
        "BALANCE_SKIPPED",
        "Order balance",
        "Resolve the document or matching issue first.",
        "skip",
      );
    else if (before <= 0 || (!order.split && used > 0))
      add(
        "PO_CONSUMED",
        "Order already used",
        "No further invoices are allowed on " + order.id + ".",
        "hold",
        "Request a new or amended order from procurement.",
      );
    else if (projected < -cap)
      add(
        "PO_BALANCE_EXCEEDED",
        "Over balance by " + format(-projected),
        format(gross!) +
          " requested against " +
          format(before) +
          " remaining. Even with " +
          format(cap) +
          " tolerance, the request is " +
          format(-projected - cap) +
          " over the limit.",
        "hold",
        "Ask procurement to amend " +
          order.id +
          " or request a corrected invoice from the supplier.",
      );
    else if (!order.split && projected > cap)
      add(
        "SHORT_BILL",
        "One-time order billed short",
        format(projected) +
          " remains on an order that does not allow partial bills.",
        "hold",
        "Confirm whether procurement authorized split billing.",
      );
    else if (projected === 0)
      add(
        "EXACT_AMOUNT",
        "Exact match",
        format(gross!) +
          " matches the full remaining balance on " +
          order.id +
          ".",
      );
    else if (order.split && projected > 0)
      add(
        "SPLIT_AMOUNT",
        "Partial billing allowed",
        format(projected) + " remains after this invoice.",
      );
    else
      add(
        "WITHIN_TOLERANCE",
        "Within tolerance",
        format(Math.abs(projected)) +
          " variance is within the " +
          format(cap) +
          " cap.",
      );
  }
  const stop =
    checks.find((c) => c.result === "block") ??
    checks.find((c) => c.result === "hold");
  entry.status =
    stop?.result === "block" ? "Rejected" : stop ? "Held" : "Approved";
  if (!stop && impact) impact.after = impact.projected!;
  const main = stop ?? checks.at(-1)!;
  return {
    entry,
    source,
    checks,
    impact,
    candidates,
    prior: prior?.id ?? "",
    headline: main.title,
    reason: main.detail,
    action:
      main.action ??
      "Ready for the usual AP posting checks. This demo never sends money.",
    code: main.code,
  };
}
