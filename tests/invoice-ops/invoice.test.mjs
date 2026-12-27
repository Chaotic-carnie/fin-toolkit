import test from "node:test";
import assert from "node:assert/strict";
import {
  DEMO_PURCHASE_ORDERS,
  DEMO_CASES,
  DEMO_PRIOR_INVOICES,
  evaluateInvoice,
  validatePORecords,
} from "../../src/lib/invoice-ops/invoice.ts";

const sample = (id) => DEMO_CASES.find((item) => item.id === id).invoice;
const evaluate = (id, history = []) =>
  evaluateInvoice(sample(id), DEMO_PURCHASE_ORDERS, history);

test("happy path approves an exact match", () => {
  const result = evaluate("happy");
  assert.equal(result.decision, "APPROVE");
  assert.equal(result.matchingPO?.poNumber, "PO-1001");
  assert.equal(result.variance, 0);
});

test("partial billing is approved when within remaining balance", () => {
  const result = evaluate("split");
  assert.equal(result.decision, "APPROVE");
  assert.equal(result.availableAmount, 3000);
  assert.ok(result.findings.some((f) => f.code === "PARTIAL_BILLING"));
});

test("overbilling routes for human review", () => {
  const result = evaluate("overage");
  assert.equal(result.decision, "REVIEW");
  assert.ok(result.findings.some((f) => f.code === "PO_OVERAGE"));
});

test("vendor mismatch routes for human review", () => {
  const result = evaluate("mismatch");
  assert.equal(result.decision, "REVIEW");
  assert.ok(result.findings.some((f) => f.code === "VENDOR_MISMATCH"));
});

test("missing invoice number routes to review", () => {
  const result = evaluate("missing");
  assert.equal(result.decision, "REVIEW");
  assert.ok(result.findings.some((f) => f.code === "MISSING_FIELDS"));
});

test("duplicate invoices are rejected", () => {
  const result = evaluate("happy", [
    { vendorName: "Northwind Office Supply", invoiceNumber: "INV-421" },
  ]);
  assert.equal(result.decision, "REJECT");
  assert.ok(result.findings.some((f) => f.code === "DUPLICATE"));
});

test("previously invoiced session amounts reduce PO capacity", () => {
  const result = evaluate("split", [
    {
      vendorName: "Atlas Cloud Services",
      invoiceNumber: "ATL-700",
      poNumber: "PO-1002",
      amount: 900,
      decision: "APPROVE",
    },
  ]);
  assert.equal(result.availableAmount, 2100);
  assert.equal(result.decision, "REVIEW");
});

test("invalid invoice monetary amount is rejected", () => {
  const result = evaluateInvoice(
    { ...sample("happy"), amount: -20 },
    DEMO_PURCHASE_ORDERS,
  );
  assert.equal(result.decision, "REJECT");
});

test("unknown PO results in review", () => {
  const result = evaluateInvoice(
    { ...sample("happy"), poNumber: "PO-UNKNOWN" },
    DEMO_PURCHASE_ORDERS,
  );
  assert.equal(result.decision, "REVIEW");
});

test("unapproved vendor PO routes for review", () => {
  const result = evaluateInvoice(
    {
      ...sample("happy"),
      vendorName: "Unverified Vendor",
      poNumber: "PO-1004",
      amount: 400,
    },
    DEMO_PURCHASE_ORDERS,
  );
  assert.equal(result.decision, "REVIEW");
});

test("invalid calendar date routes for review", () => {
  const result = evaluateInvoice(
    { ...sample("happy"), invoiceDate: "2026-02-31" },
    DEMO_PURCHASE_ORDERS,
  );
  assert.equal(result.decision, "REVIEW");
});

test("provided PO datasets are validated", () => {
  assert.throws(() =>
    validatePORecords([
      {
        poNumber: "PO-1",
        vendorName: "A",
        currency: "USD",
        authorizedAmount: -1,
        alreadyInvoiced: 0,
      },
    ]),
  );
  const rows = validatePORecords([
    {
      poNumber: "PO-1",
      vendorName: "A",
      currency: "usd",
      authorizedAmount: "10",
      alreadyInvoiced: "0",
      approved: "true",
    },
  ]);
  assert.equal(rows[0].approved, true);
  assert.equal(rows[0].currency, "USD");
});

test("built-in prior history flags an already processed invoice", () => {
  const result = evaluateInvoice(
    { ...sample("happy"), invoiceNumber: DEMO_PRIOR_INVOICES[0].invoiceNumber },
    DEMO_PURCHASE_ORDERS,
    DEMO_PRIOR_INVOICES,
  );
  assert.equal(result.decision, "REJECT");
});

test("an approved CSV order cannot authorize a new vendor", () => {
  const invoice = { ...sample("happy"), vendorName: "New Supplier" };
  const result = evaluateInvoice(invoice, [
    { ...DEMO_PURCHASE_ORDERS[0], vendorName: invoice.vendorName },
  ]);
  assert.equal(result.decision, "REVIEW");
  assert.ok(result.findings.some((f) => f.code === "VENDOR_NOT_APPROVED"));
});

test("currency mismatch and ambiguous references require review", () => {
  assert.equal(
    evaluateInvoice(
      { ...sample("happy"), currency: "EUR" },
      DEMO_PURCHASE_ORDERS,
    ).decision,
    "REVIEW",
  );
  assert.equal(
    evaluateInvoice(sample("happy"), [
      ...DEMO_PURCHASE_ORDERS,
      DEMO_PURCHASE_ORDERS[0],
    ]).decision,
    "REVIEW",
  );
});

test("invalid decimals and missing CSV amounts fail closed", () => {
  for (const amount of ["0.001", "0x10", "1e2", "0"]) {
    assert.equal(
      evaluateInvoice({ ...sample("happy"), amount }, DEMO_PURCHASE_ORDERS)
        .decision,
      "REJECT",
    );
  }
  assert.throws(() =>
    validatePORecords([{ ...DEMO_PURCHASE_ORDERS[0], alreadyInvoiced: "" }]),
  );
});

test("rejects a fabricated currency even when both records agree", () => {
  assert.throws(() =>
    evaluateInvoice({ ...sample("happy"), currency: "ZZZ" }, [
      { ...DEMO_PURCHASE_ORDERS[0], currency: "ZZZ" },
    ]),
  );
});
