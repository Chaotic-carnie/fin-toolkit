export type Vendor = {
  id: string;
  name: string;
  status: "APPROVED" | "BLOCKED";
  aliases: string[];
};
export type Order = {
  id: string;
  vendor: string;
  currency: string;
  value: number;
  opening: number;
  state: "OPEN" | "CLOSED" | "CANCELLED";
  split: boolean;
  cap: number;
  basisPoints: number;
};
export type Book = { vendors: Vendor[]; orders: Order[] };
export const currencies = [
  "USD",
  "INR",
  "GBP",
  "EUR",
  "CAD",
  "SGD",
  "AUD",
  "AED",
  "CHF",
];
export const key = (s: string) => s.trim().toUpperCase().replace(/\s+/g, " ");
export const identity = (s: string) => key(s).replace(/[\s-]+/g, "");
export function cents(raw: string) {
  const clean = raw.trim();
  if (!/^(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,2})?$/.test(clean))
    return null;
  const [whole, fraction = ""] = clean.replaceAll(",", "").split(".");
  const n = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return n <= 999999999999 ? n : null;
}
export function money(n: number | null, currency = "USD") {
  if (n === null) return "—";
  return (
    (n < 0 ? "−" : "") +
    (currency === "USD" ? "$" : currency + " ") +
    (Math.abs(n) / 100).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}
export const tolerance = (po: Order) =>
  Math.min(
    po.cap,
    Number((BigInt(po.value) * BigInt(po.basisPoints)) / 10000n),
  );
function token(v: unknown) {
  if (typeof v !== "string" || !/^[\w./-]{1,60}$/.test(v) || !identity(v))
    throw Error("Invalid supplier or order ID.");
  return key(v);
}
function name(v: unknown) {
  if (typeof v !== "string" || !v.trim() || v.length > 120)
    throw Error("Supply a name of up to 120 characters.");
  return v.trim();
}
function integer(n: unknown, max = 999999999999) {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0 || n > max)
    throw Error("Check amounts, opening usage and tolerances.");
  return n;
}
function unique(values: string[], label: string) {
  if (new Set(values).size !== values.length)
    throw Error("Duplicate " + label + ". Use unique identifiers.");
}
export function checkedBook(value: unknown): Book {
  const src = value as Book | null;
  if (
    !Array.isArray(src?.vendors) ||
    !Array.isArray(src.orders) ||
    src.orders.length > 1000 ||
    src.vendors.length > 1000 ||
    !src.vendors.length ||
    !src.orders.length
  )
    throw Error("Provide between 1 and 1,000 suppliers and orders.");
  const vendors = src.vendors.map((v) => {
    if (
      !v ||
      !["APPROVED", "BLOCKED"].includes(v.status) ||
      !Array.isArray(v.aliases) ||
      v.aliases.length > 12
    )
      throw Error("Invalid supplier status or aliases.");
    return {
      id: token(v.id),
      name: name(v.name),
      status: v.status,
      aliases: v.aliases.map(name),
    };
  });
  unique(
    vendors.map((v) => identity(v.id)),
    "supplier ID",
  );
  unique(
    vendors.flatMap((v) => [v.name, ...v.aliases]).map(key),
    "supplier name or alias",
  );
  const ids = new Set(vendors.map((v) => v.id));
  const orders = src.orders.map((p) => {
    if (
      !p ||
      !ids.has(token(p.vendor)) ||
      !currencies.includes(p.currency) ||
      !["OPEN", "CLOSED", "CANCELLED"].includes(p.state) ||
      typeof p.split !== "boolean"
    )
      throw Error(
        "Each order needs a known supplier, supported currency, status and split flag.",
      );
    const po = {
      id: token(p.id),
      vendor: token(p.vendor),
      currency: p.currency,
      value: integer(p.value),
      opening: integer(p.opening),
      state: p.state,
      split: p.split,
      cap: integer(p.cap),
      basisPoints: integer(p.basisPoints, 10000),
    };
    if (!po.value || po.opening > po.value + tolerance(po))
      throw Error("Check the order value and opening usage on " + po.id + ".");
    return po;
  });
  unique(
    orders.map((p) => identity(p.id)),
    "order ID",
  );
  return { vendors, orders };
}
