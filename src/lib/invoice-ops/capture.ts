import { cents, currencies, key, money } from "~/lib/invoice-ops/book";

export type Source = {
  page: number;
  method: "Text" | "OCR";
  text: string;
  box: number[];
  confidence: number | null;
};
export const fields = {
  vendor: "Supplier",
  supplierId: "Supplier ID",
  number: "Invoice number",
  date: "Invoice date",
  po: "Purchase order",
  currency: "Currency",
  subtotal: "Subtotal",
  tax: "Tax",
  gross: "Invoice total",
  due: "Amount due",
};
export type Field = keyof typeof fields;
export type Form = Record<Field, string>;
export const blank: Form = {
  vendor: "",
  supplierId: "",
  number: "",
  date: "",
  po: "",
  currency: "",
  subtotal: "",
  tax: "",
  gross: "",
  due: "",
};
export type Item = {
  description: string;
  qty: string;
  rate: number;
  amount: number;
  source: Source;
  ok: boolean;
};
export type Capture = {
  values: Form;
  evidence: Partial<Record<Field, Source[]>>;
  items: Item[];
  issues: string[];
  gross: number | null;
  subtotal: number | null;
  tax: number | null;
  taxNote: string;
  methods: string[];
  hash: string;
};
export function validDate(s: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(s) &&
    !Number.isNaN(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}
function checkedLines(raw: unknown) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 2500)
    throw Error("Use a readable PDF of at most 12 pages.");
  return raw.map((row: unknown): Source => {
    const l = row as Source | null;
    if (
      !l ||
      !["Text", "OCR"].includes(l.method) ||
      !Number.isInteger(l.page) ||
      l.page < 1 ||
      l.page > 12 ||
      typeof l.text !== "string" ||
      l.text.length > 1500 ||
      !Array.isArray(l.box) ||
      l.box.length !== 4 ||
      !l.box.every((n) => Number.isFinite(n) && Math.abs(n) <= 2) ||
      (l.confidence !== null &&
        (!Number.isFinite(l.confidence) ||
          l.confidence < 0 ||
          l.confidence > 100))
    )
      throw Error("Invalid or unusually long document line.");
    return {
      page: l.page,
      text: l.text.trim(),
      method: l.method,
      box: l.box,
      confidence: l.confidence,
    };
  });
}
function rows(lines: Source[]) {
  const rows: Source[][] = [];
  for (const line of lines) {
    const prev = rows.at(-1)?.[0];
    const center = (l: Source) => l.box[1]! + l.box[3]! / 2;
    if (
      prev?.page === line.page &&
      Math.abs(center(prev) - center(line)) <
        Math.min(prev.box[3]!, line.box[3]!) * 0.6
    )
      rows.at(-1)!.push(line);
    else rows.push([line]);
  }
  return rows;
}
const labels: [Field, RegExp][] = [
  [
    "supplierId",
    /^(?:vendor|supplier)\s*(?:id|code|no\.?|number)(?:\s*[:#-]\s*|\s+)(.+)$/i,
  ],
  ["vendor", /^(?:vendor|supplier|from)(?:\s+name)?\s*[:：]\s*(.+)$/i],
  [
    "number",
    /^(?:tax\s+)?inv(?:oice)?\.?\s*(?:no\.?|num(?:ber)?|#|id|ref(?:erence)?)\s*[:#-]?\s*(\S+)$/i,
  ],
  [
    "date",
    /^(?:(?:invoice|issue|inv\.?)\s+date|dated?|issued(?: on)?)(?:\s*:\s*|\s+)(.+)$/i,
  ],
  [
    "po",
    /^(?:purchase\s+order|p\.?\s*o\.?)(?:\s*(?:no\.?|number|#|id|reference|ref))?(?:\s*[:#]\s*|\s+)(\S+)$/i,
  ],
  ["currency", /^(?:invoice\s+)?currency\s*:?\s*([A-Z]{3})$/i],
  [
    "subtotal",
    /^(?:sub[\s-]?total|net amount|taxable amount)(?:\s*\(.*?\))?\s*[:=]?\s*(.+)$/i,
  ],
  [
    "tax",
    /^(?:total\s+)?(?:tax(?:\s+amount)?|sales tax|gst|vat|igst)(?:\s*\(?[\d.]+\s*%\)?)?\s*[:=]?\s*(.+)$/i,
  ],
  ["due", /^(?:balance due|amount due|balance payable)\s*[:=]?\s*(.+)$/i],
  [
    "gross",
    /^(?:(?:invoice|grand|gross)\s+total|gross amount|total(?:\s+(?:due|payable|amount|incl(?:uding)?\.?\s+(?:tax|vat|gst)))?)(?:\s*\(incl[^)]*\))?(?:\s*[:=]\s*|\s+)(.+)$/i,
  ],
];
const cashFields: Field[] = ["subtotal", "gross", "tax", "due"];
function parseItems(lines: Source[], issue: (s: string) => void) {
  const items: Item[] = [];
  let table = false;
  for (const parts of rows(lines)) {
    const joined = parts.map((p) => p.text).join(" ");
    if (
      /^(?:description|item)\s+(?:qty|quantity)\s+(?:unit price|rate|price)\s+(?:amount|total)$/i.test(
        joined,
      )
    ) {
      table = true;
      continue;
    }
    if (!table) continue;
    if (/(?:subtotal|order details|^total|^tax|^notes)/i.test(joined)) {
      table = false;
      continue;
    }
    const tokens = joined.split(/\s+/);
    if (
      tokens.length < 4 ||
      !tokens.slice(-3).every((s) => /^[0-9,.]+$/.test(s))
    ) {
      issue("Check the item table against the page.");
      continue;
    }
    const [qty, rateText, amountText] = tokens.slice(-3) as [
      string,
      string,
      string,
    ];
    const rate = cents(rateText),
      amount = cents(amountText);
    if (
      rate === null ||
      amount === null ||
      !/^\d{1,7}(?:\.\d{1,3})?$/.test(qty)
    ) {
      issue("Check the item amounts.");
      continue;
    }
    const ok = Number(qty) > 0 && Math.abs(Number(qty) * rate - amount) <= 0.5;
    const first = parts[0]!,
      last = parts.at(-1)!;
    const source = {
      ...first,
      text: joined,
      box: [
        first.box[0]!,
        first.box[1]!,
        last.box[0]! + last.box[2]! - first.box[0]!,
        Math.max(...parts.map((p) => p.box[3]!)),
      ],
    };
    const description = tokens.slice(0, -3).join(" ");
    if (!ok)
      issue(
        "Quantity × price differs from the printed line amount for " +
          description +
          ".",
      );
    if (parts.some((p) => (p.confidence ?? 100) < 70))
      issue("Low OCR confidence in a line item.");
    if (items.length >= 60)
      throw Error("Use a document with 60 or fewer item rows.");
    items.push({ description, qty, rate, amount, source, ok });
  }
  return items;
}
export function capture(
  input: { lines?: unknown; hash?: unknown; manual?: unknown },
  assisted = false,
): Capture {
  const values = { ...blank },
    evidence: Capture["evidence"] = {},
    issues = new Set<string>();
  const issue = (s: string) => {
    if (issues.size < 12) issues.add(s);
  };
  let items: Item[] = [],
    methods: string[] = [],
    hash = "";
  let inclusive = false;
  function save(k: Field, raw: string, line: Source) {
    let v = raw.trim();
    if (v.length > 160) {
      issue("Check the " + fields[k].toLowerCase() + " on the document.");
      return;
    }
    if (cashFields.includes(k)) {
      const m =
        /^([A-Za-z]{3})?\s*([$£€₹¥]?)\s*([\d,]+(?:\.\d+)?)\s*([A-Za-z]{3})?$/.exec(
          v,
        );
      if (!m || cents(m[3]!) === null) {
        issue("Unclear " + fields[k].toLowerCase() + ".");
        return;
      }
      for (const c of [m[1], m[4]]) if (c) save("currency", c, line);
      if (m[2] === "¥") issue("Unsupported currency symbol.");
      if (m[2] && m[2] !== "$" && m[2] !== "¥")
        save(
          "currency",
          m[2] === "£" ? "GBP" : m[2] === "€" ? "EUR" : "INR",
          line,
        );
      v = (cents(m[3]!)! / 100).toFixed(2);
    }
    if (k === "currency" || k === "supplierId" || k === "po") v = key(v);
    if (k === "date" && /^\d{4}\/\d\d\/\d\d$/.test(v))
      v = v.replaceAll("/", "-");
    if (values[k] && key(values[k]) !== key(v))
      issue("Conflicting values for " + fields[k].toLowerCase() + ".");
    values[k] ||= v;
    const quotes = (evidence[k] ??= []);
    if (quotes.length < 5) quotes.push(line);
    if ((line.confidence ?? 100) < 75)
      issue("Low OCR confidence for " + fields[k].toLowerCase() + ".");
  }
  if (input.manual !== undefined) {
    if (
      !input.manual ||
      typeof input.manual !== "object" ||
      input.lines !== undefined
    )
      throw Error("Choose a single input method.");
    for (const k of Object.keys(fields) as Field[]) {
      const value = (input.manual as Form)[k] ?? "";
      if (typeof value !== "string" || value.length > 160)
        throw Error("Use up to 160 characters per field.");
      values[k] = value.trim();
    }
    values.currency = key(values.currency);
    methods = [assisted ? "Model" : "Manual"];
    if (assisted)
      issue("Confirm model readings against the uploaded original.");
  } else {
    if (typeof input.hash !== "string" || !/^[0-9a-f]{64}$/.test(input.hash))
      throw Error("Invalid document fingerprint.");
    hash = input.hash;
    const lines = checkedLines(input.lines);
    methods = Array.from(
      new Map(lines.map((l) => [l.page, l.method])).values(),
    );
    const text = lines.map((l) => l.text).join("\n");
    if (!/\binvoice\b|\binv[.#]/i.test(text))
      issue("Confirm this document is an invoice.");
    if (
      /\b(pro[\s-]*forma|quotation|credit (?:note|memo)|draft invoice|estimate|not (?:an? )?invoice|void(?:ed)? invoice)\b/i.test(
        text,
      )
    )
      issue("Confirm the document is a final supplier invoice.");
    if (text.includes("[No readable text]"))
      issue("One or more pages have no readable text.");
    inclusive =
      /\b(?:incl(?:uding|usive)?\.?\s+(?:of\s+)?(?:tax|vat|gst)|(?:tax|vat|gst)\s+incl(?:uded|usive)?)\b/i.test(
        text,
      );
    if (
      /(?:grand total|total due|invoice total|gross total)[^\n]*(?:excl|before tax)/i.test(
        text,
      )
    )
      issue("The stated total may exclude tax.");
    if (
      /(?:cgst|sgst|withholding|discount|shipping fee|surcharge)\s*[:\d]/i.test(
        text,
      )
    )
      issue("Reconcile additional tax or adjustments.");
    for (const line of lines) {
      for (const [k, pattern] of labels) {
        const match = line.text.match(pattern);
        if (!match) continue;
        if (k === "tax" && /^tax\s+invoice/i.test(line.text)) continue;
        save(k, match[1]!, line);
        break;
      }
    }
    if (
      cashFields.some((k) => evidence[k]?.some((l) => l.text.includes("$"))) &&
      values.currency &&
      !["USD", "SGD", "CAD", "AUD"].includes(values.currency)
    )
      issue("Dollar sign conflicts with the currency.");
    items = parseItems(lines, issue);
  }
  const subtotal = cents(values.subtotal),
    tax = cents(values.tax),
    due = cents(values.due);
  let gross = cents(values.gross);
  const code = values.currency || "";
  if (
    gross === null &&
    !values.gross &&
    due !== null &&
    subtotal !== null &&
    tax !== null &&
    subtotal + tax === due
  ) {
    gross = due;
    values.gross = values.due;
    evidence.gross = evidence.due;
  }
  if (values.gross && (gross === null || gross <= 0))
    issue(
      "The invoice needs a positive gross total with at most two decimals.",
    );
  if (values.due && (due === null || gross !== due))
    issue("Amount due does not establish the printed gross total.");
  if (values.date && !validDate(values.date))
    issue("Confirm the invoice date in YYYY-MM-DD format.");
  if (code && !currencies.includes(code))
    issue("Unsupported invoice currency.");
  let taxNote = "No separate tax breakdown.";
  if (values.subtotal || values.tax) {
    if (
      subtotal !== null &&
      tax !== null &&
      gross !== null &&
      subtotal + tax === gross
    )
      taxNote =
        money(subtotal, code) +
        " + " +
        money(tax, code) +
        " tax = " +
        money(gross, code);
    else if (
      inclusive &&
      tax !== null &&
      gross !== null &&
      gross >= tax &&
      (subtotal === null || subtotal === gross)
    )
      taxNote = "Gross total includes " + money(tax, code) + " tax.";
    else if (subtotal !== null && subtotal === gross && !values.tax)
      taxNote = "Subtotal matches gross. No separate tax.";
    else {
      taxNote = "Check subtotal, tax and gross total.";
      issue(taxNote);
    }
  }
  if (
    items.length &&
    subtotal !== null &&
    items.reduce((s, i) => s + i.amount, 0) !== subtotal
  )
    issue("Printed item amounts do not add up to the subtotal.");
  if (
    items.length &&
    subtotal === null &&
    gross !== null &&
    items.reduce((s, i) => s + i.amount, 0) !== gross
  )
    issue("Confirm how the items add up to the gross total.");
  const required: Field[] = ["number", "date", "currency", "gross"];
  if (!values.supplierId && !values.vendor) required.push("vendor");
  const missing = required
    .filter((k) => !values[k])
    .map((k) => fields[k].toLowerCase());
  if (missing.length) issue("Missing " + missing.join(" and ") + ".");
  return {
    values,
    evidence,
    items,
    issues: [...issues],
    gross,
    subtotal,
    tax,
    taxNote,
    methods,
    hash,
  };
}
