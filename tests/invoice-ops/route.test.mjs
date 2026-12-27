import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import {
  DEMO_CASES,
  DEMO_PURCHASE_ORDERS,
} from "../../src/lib/invoice-ops/invoice.ts";
import { validatePDF } from "../../src/lib/invoice-ops/pdf.ts";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier.startsWith("~/lib/invoice-ops/")
      ? next(
          new URL("../../src/" + specifier.slice(2) + ".ts", import.meta.url)
            .href,
          context,
        )
      : next(specifier, context);
  },
});
const { POST } = await import("../../src/app/api/invoice-ops/invoice/route.ts");
hooks.deregister();

const body = {
  invoice: DEMO_CASES[0].invoice,
  poRecords: DEMO_PURCHASE_ORDERS,
};
const submit = (data, headers = {}) =>
  POST(
    new Request("http://localhost/api/invoice-ops/invoice", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(data),
    }),
  );
const events = async (response) =>
  (await response.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

test("streams intake before reading input and finishes with an auditable decision", async () => {
  const response = await submit(body);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.match(response.headers.get("content-type"), /ndjson/);
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.equal(
    JSON.parse(new TextDecoder().decode(first.value)).stage,
    "intake",
  );
  const steps = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    steps.push(JSON.parse(new TextDecoder().decode(value)));
  }
  assert.deepEqual(
    steps.map((step) => step.stage),
    ["extraction", "normalization", "matching", "controls", "complete"],
  );
  assert.equal(steps.at(-1).data.evaluation.decision, "APPROVE");
});

test("PDF requests without authorization never fall through to manual entry", async () => {
  for (const pdfBase64 of ["", "dGVzdA=="]) {
    const steps = await events(
      await submit({ ...body, pdfBase64, pdfName: "invoice.pdf" }),
    );
    assert.deepEqual(
      steps.map((s) => s.stage),
      ["intake", "error"],
    );
    assert.match(steps.at(-1).details, /disabled|access code/);
  }
});

test("rejects incorrect content type, oversized payloads and broken records", async () => {
  assert.equal(
    (await submit(body, { "content-type": "text/plain" })).status,
    415,
  );
  assert.equal(
    (await submit(body, { "content-length": "5000000" })).status,
    413,
  );
  for (const payload of [
    { ...body, poRecords: [{}] },
    { ...body, previousInvoices: [null] },
    { padding: "a".repeat(4300001) },
  ]) {
    assert.equal((await events(await submit(payload))).at(-1).stage, "error");
  }
});

test("PDF envelope accepts all synthetic fixtures and rejects corrupt or oversized data", () => {
  const folder = new URL("./fixtures/", import.meta.url);
  for (const name of readdirSync(folder).filter((name) =>
    name.endsWith(".pdf"),
  )) {
    const pdf = readFileSync(new URL(name, folder));
    validatePDF(pdf.toString("base64"), name);
    assert.throws(() =>
      validatePDF(pdf.subarray(0, 64).toString("base64"), name),
    );
    assert.throws(() => validatePDF(pdf.toString("base64"), "a.txt"));
  }
  for (const bad of ["", "!!", "a".repeat(4000001), "dGVzdA=="])
    assert.throws(() => validatePDF(bad, "a.pdf"));
});

test("custom CSV replaces bundled balance in the streamed decision", async () => {
  const { parse } = await import("csv-parse/browser/esm/sync");
  const orders = parse(
    readFileSync(new URL("./fixtures/limited-po.csv", import.meta.url), "utf8"),
    { columns: true },
  );
  const result = (
    await events(await submit({ ...body, poRecords: orders }))
  ).at(-1).data.evaluation;
  assert.equal(result.availableAmount, 750);
  assert.equal(result.decision, "REVIEW");
  assert.equal(result.variance, 500);
});
test("replays decisions for duplicates and partial balances without sharing state", async () => {
  const invoice = DEMO_CASES.find((item) => item.id === "split").invoice;
  const run = async (record, previousInvoices = []) => {
    const response = await submit({
      ...body,
      invoice: record,
      previousInvoices,
    });
    return (await events(response)).at(-1).data.evaluation;
  };
  const first = await run(invoice);
  assert.equal(first.decision, "APPROVE");
  const history = [{ ...first.invoice, decision: first.decision }];
  assert.equal((await run(invoice, history)).decision, "REJECT");
  const next = await run(
    { ...invoice, invoiceNumber: "ATL-NEW", amount: 201 },
    history,
  );
  assert.equal(next.decision, "REVIEW");
  assert.equal(next.availableAmount, 200);
  assert.equal((await run(invoice)).availableAmount, 3000);
});
