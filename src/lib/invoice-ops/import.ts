import { parse } from "csv-parse/browser/esm/sync";
import {
  checkedBook,
  cents,
  key,
  type Book,
  type Vendor,
  type Order,
} from "~/lib/invoice-ops/book";
import { APPROVED_VENDORS, validatePORecords } from "~/lib/invoice-ops/invoice";
import sample from "./sample.json";
export const defaults = checkedBook(sample);
export const pool = "sample-book-2";
export type Snapshot = { book: Book; id: string };
export const standard: Snapshot = { book: defaults, id: pool };
function rows(text: string, headers: string) {
  if (text.length > 250000) throw Error("Keep each CSV under 250 KB.");
  const values = parse<Record<string, string>>(text, {
    bom: true,
    skip_empty_lines: true,
    trim: true,
    columns: (row: string[]) => {
      if (row.slice().sort().join(",") !== headers.split(",").sort().join(","))
        throw Error("Use the column names in the downloadable templates.");
      return row;
    },
  });
  if (!values.length || values.length > 1000)
    throw Error("Each file must contain 1 to 1,000 records.");
  return values;
}
function cash(v: string | undefined) {
  const n = cents(v ?? "");
  if (n === null)
    throw Error("Enter nonnegative amounts with at most two decimal places.");
  return n;
}
export function parseBook(purchaseOrders: string, vendors?: string): Book {
  // Single-file imports from the previous site use a separate fixed supplier list.
  if (vendors === undefined) {
    const old = validatePORecords(
      rows(
        purchaseOrders,
        "poNumber,vendorName,currency,authorizedAmount,alreadyInvoiced,approved",
      ),
    );
    const names = [...new Set(old.map((p) => key(p.vendorName)))].sort();
    const vendors = names.map((n, i) => ({
      id: "CSV-" + (i + 1),
      name: n,
      status: APPROVED_VENDORS.map(key).includes(n) ? "APPROVED" : "BLOCKED",
      aliases: [],
    }));
    return checkedBook({
      vendors,
      orders: old.map((p) => ({
        id: p.poNumber,
        vendor: vendors[names.indexOf(key(p.vendorName))]?.id,
        currency: p.currency,
        value: cash(String(p.authorizedAmount)),
        opening: cash(String(p.alreadyInvoiced)),
        state: p.approved ? "OPEN" : "CLOSED",
        split: true,
        cap: 0,
        basisPoints: 0,
      })),
    });
  }
  return checkedBook({
    vendors: rows(vendors, "vendor_id,name,status,aliases").map((r) => ({
      id: r.vendor_id,
      name: r.name,
      status: r.status,
      aliases: r.aliases
        ?.split("|")
        .map((s) => s.trim())
        .filter(Boolean),
    })),
    orders: rows(
      purchaseOrders,
      "po_number,vendor_id,currency,amount,status,allow_split,tolerance_absolute,tolerance_percent,opening_invoiced",
    ).map((r) => ({
      id: r.po_number,
      vendor: r.vendor_id,
      currency: r.currency,
      value: cash(r.amount),
      state: r.status,
      split:
        r.allow_split === "true"
          ? true
          : r.allow_split === "false"
            ? false
            : null,
      cap: cash(r.tolerance_absolute),
      basisPoints: cash(r.tolerance_percent),
      opening: cash(r.opening_invoiced),
    })),
  });
}
export async function digest(data: ArrayBuffer) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}
export async function snapshot(book: Book): Promise<Snapshot> {
  const compare = (a: Order | Vendor, b: Order | Vendor) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  const data = JSON.stringify({
    orders: [...book.orders].sort(compare),
    vendors: book.vendors
      .map((v) => ({ ...v, aliases: [...v.aliases].sort() }))
      .sort(compare),
  });
  return {
    book,
    id: "csv-" + (await digest(new TextEncoder().encode(data).buffer)),
  };
}
