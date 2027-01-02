import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";

const hooks = registerHooks({
  resolve(s, c, next) {
    if (s.startsWith("~/lib/invoice-ops/"))
      return next(
        new URL("../../src/" + s.slice(2) + ".ts", import.meta.url).href,
        c,
      );
    return next(s, c);
  },
});
const { POST } = await import("../../src/app/api/invoice-ops/invoice/route.ts");
const { checkedBook, cents, tolerance } =
  await import("../../src/lib/invoice-ops/book.ts");
hooks.deregister();
const book = checkedBook(
  JSON.parse(
    readFileSync(
      new URL("../../src/lib/invoice-ops/sample.json", import.meta.url),
    ),
  ),
);
const basic = {
  vendor: "Northline Industrial",
  supplierId: "VEN-101",
  number: "INV-275",
  po: "PO-1001",
  date: "2026-12-18",
  gross: "1100",
  currency: "USD",
};
const rows = (list) => ({
  hash: "b".repeat(64),
  lines: list.map((text, i) => ({
    text,
    page: 1,
    box: [0.1, 0.03 * i, 0.2, 0.015],
    method: "Text",
    confidence: null,
  })),
});
const head = [
  "INVOICE",
  "Supplier: Northline Industrial",
  "Vendor ID: VEN-101",
  "Invoice # INV-275",
  "Invoice Date: 2026-12-18",
  "Purchase Order: PO-1001",
  "Currency: USD",
];
const invoice = (...extras) =>
  rows([...head, ...extras, "Total Due: 1,100.00"]);
const manual = (patch = {}) => ({ manual: { ...basic, ...patch } });
async function api(data, previousInvoices = []) {
  const response = await POST(
    new Request("http://local/api/invoice-ops/invoice", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        version: 2,
        id: "R" + String(previousInvoices.length + 1).padStart(3, "0"),
        book,
        previousInvoices,
        ...data,
      }),
    }),
  );
  return (await response.text())
    .trim()
    .split("\n")
    .map((row) => JSON.parse(row));
}
async function check(data, history = []) {
  const events = await api(data, history);
  assert.equal(events.at(-1).stage, "complete", events.at(-1).details);
  return events.at(-1).data.decision;
}
test("v2 streams all server checks with the captured evidence", async () => {
  const events = await api(invoice("Subtotal: 1000", "Tax: 100"));
  assert.deepEqual(
    events.map((e) => e.stage),
    [
      "intake",
      "extraction",
      "normalization",
      "matching",
      "controls",
      "complete",
    ],
  );
  const d = events.at(-1).data.decision;
  assert.equal(d.code, "EXACT_AMOUNT");
  assert.equal(d.source.evidence.gross[0].text, "Total Due: 1,100.00");
  assert.equal(d.impact.after, 0);
});
test("split usage is cumulative and only approvals reduce the balance", async () => {
  const history = [];
  for (const [i, [amount, status, balance]] of [
    ["480", "Approved", 72000],
    ["600", "Approved", 12000],
    ["200", "Held", 12000],
    ["125.01", "Held", 12000],
    ["125", "Approved", -500],
    ["1", "Held", -500],
  ].entries()) {
    const d = await check(
      manual({
        vendor: "Harbor Freight Services",
        supplierId: "VEN-103",
        number: "H-" + i,
        po: "PO-1003",
        gross: amount,
      }),
      history,
    );
    assert.equal(d.entry.status, status);
    assert.equal(d.impact.after, balance);
    history.push(d.entry);
  }
});
test("a one-time order cannot be used again after an allowed shortfall", async () => {
  const first = await check(manual({ gross: "1095" }));
  assert.equal(first.entry.status, "Approved");
  assert.equal(
    (await check(manual({ number: "NEXT", gross: "5" }), [first.entry])).code,
    "PO_CONSUMED",
  );
});
test("tolerance respects both caps and the last cent", async () => {
  assert.equal(cents("1,100.23"), 110023);
  assert.equal(cents("1,10.23"), null);
  assert.equal(cents("1.999"), null);
  assert.equal(
    tolerance({ ...book.orders[0], value: 1099, basisPoints: 100 }),
    10,
  );
  for (const [gross, status] of [
    ["1094.99", "Held"],
    ["1095", "Approved"],
    ["1105", "Approved"],
    ["1105.01", "Held"],
  ])
    assert.equal((await check(manual({ gross }))).entry.status, status);
});
test("matching invoice number with changed amounts requires reconciliation", async () => {
  const first = await check(manual());
  const replay = await check(
    manual({ number: "inv 275", vendor: "Northline Industrial LLC" }),
    [first.entry],
  );
  assert.equal(replay.code, "DUPLICATE_INVOICE");
  const changed = await check(manual({ gross: "1099.99" }), [first.entry]);
  assert.equal(changed.code, "IDENTITY_CONFLICT");
  assert.equal(changed.prior, "R001");
});
test("fingerprint replay links back to the first run, even if that run was held", async () => {
  const first = await check(invoice("Invoice Date: 2027-01-01"));
  assert.equal(first.entry.status, "Held");
  const again = await check(invoice("Invoice Date: 2027-01-01"), [first.entry]);
  assert.equal(again.code, "DUPLICATE_FILE");
  assert.equal(again.prior, "R001");
  assert.equal(again.impact.after, 110000);
});
test("two plausible orders are suggestions only", async () => {
  const d = await check(
    manual({
      vendor: "Juniper Packaging",
      supplierId: "VEN-105",
      po: "",
      gross: "660",
    }),
  );
  assert.deepEqual(d.candidates, ["PO-1005", "PO-1006"]);
  assert.equal(d.entry.status, "Held");
  assert.equal(d.impact, null);
});
test("one plausible match also needs an explicit PO", async () => {
  const d = await check(manual({ po: "" }));
  assert.deepEqual(d.candidates, ["PO-1001"]);
  assert.equal(d.entry.status, "Held");
});
test("blocked vendor, unverified name and crossed ID cannot pass", async () => {
  assert.equal(
    (
      await check(
        manual({
          vendor: "Ridgeview Electrical",
          supplierId: "VEN-106",
          po: "PO-1008",
          gross: "250",
        }),
      )
    ).entry.status,
    "Rejected",
  );
  for (const vendor of ["Cedar IT Services", "Northline X"])
    assert.equal((await check(manual({ vendor }))).entry.status, "Held");
});
test("unknown orders, closed orders, wrong supplier, currency and invalid date all stop", async () => {
  for (const patch of [
    { po: "PO-X" },
    { po: "PO-1009" },
    { po: "PO-1003" },
    { currency: "EUR" },
    { date: "2026-02-29" },
    { number: "" },
    { gross: "-25" },
    { gross: "0" },
  ])
    assert.notEqual((await check(manual(patch))).entry.status, "Approved");
});
test("PO opening commitments participate in split checks", async () => {
  const d = await check(
    manual({
      vendor: "Harbor Freight Services",
      supplierId: "VEN-103",
      po: "PO-1011",
      gross: "353.01",
    }),
  );
  assert.equal(d.impact.before, 35000);
  assert.equal(d.code, "PO_BALANCE_EXCEEDED");
});
test("matching order amount cannot conceal an incorrect line or tax", async () => {
  for (const data of [
    invoice(
      "Description Qty Unit price Amount",
      "Kits 2 510.00 1000.00",
      "Subtotal: 1000",
      "Tax: 100",
    ),
    invoice("Subtotal: 1000", "Tax: 99.99"),
    invoice("Subtotal: 1000", "Tax: 100", "Balance due: 850.00"),
  ])
    assert.equal((await check(data)).code, "DOCUMENT_REVIEW");
});
test("balance due requires corroboration and a labeled total may stand alone", async () => {
  assert.equal(
    (await check(rows([...head, "Amount due: 1100"]))).entry.status,
    "Held",
  );
  assert.equal(
    (
      await check(
        rows([...head, "Subtotal: 1000", "Tax: 100", "Amount due: 1100"]),
      )
    ).entry.status,
    "Approved",
  );
  assert.equal((await check(invoice())).entry.status, "Approved");
});
test("conflicting facts, unsupported amounts and preliminary documents fail closed", async () => {
  for (const extra of [
    "Pro forma invoice",
    "Credit Note",
    "Currency: GBP",
    "Grand Total: 1111",
    "Total: ¥1100",
    "PO Number: PO-1011",
    "Invoice Date: 2026-04-01",
  ])
    assert.equal((await check(invoice(extra))).entry.status, "Held", extra);
});
test("low confidence on a critical OCR reading stops approval", async () => {
  const data = invoice();
  Object.assign(data.lines.at(-1), { method: "OCR", confidence: 60 });
  assert.equal((await check(data)).entry.status, "Held");
});
test("a malformed record or mixed input is not treated as a decision", async () => {
  for (const data of [
    { ...invoice(), ...manual() },
    { ...invoice(), hash: "?" },
    { lines: [null], hash: "b".repeat(64) },
    { ...manual(), previousInvoices: [{}] },
    { ...manual(), book: { vendors: [], orders: [] } },
  ])
    assert.equal((await api(data)).at(-1).stage, "error");
});
test("duplicate IDs, unknown suppliers and invalid usage fail at import", () => {
  const p = book.orders[0];
  for (const orders of [
    [p, p],
    [{ ...p, vendor: "UNKNOWN" }],
    [{ ...p, opening: 125000 }],
    [{ ...p, cap: -1 }],
  ])
    assert.throws(() => checkedBook({ ...book, orders }));
});
