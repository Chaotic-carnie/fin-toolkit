import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import {
  DEMO_CASES,
  DEMO_PURCHASE_ORDERS,
  DEMO_PRIOR_INVOICES,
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
const { SAMPLE_DATASET, csvDataset, orderContext } =
  await import("../../src/lib/invoice-ops/dataset.ts");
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

const limitedCSV = readFileSync(
  new URL("./fixtures/limited-po.csv", import.meta.url),
  "utf8",
);
async function runWithOrders(dataset, invoice, history = []) {
  const response = await submit({ invoice, ...orderContext(dataset, history) });
  const final = (await events(response)).at(-1);
  assert.equal(final.stage, "complete", final.details);
  return { datasetId: dataset.id, evaluation: final.data.evaluation };
}

test("custom CSV replaces bundled balance in the streamed decision", async () => {
  const { evaluation: result } = await runWithOrders(
    await csvDataset(limitedCSV),
    body.invoice,
  );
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

test("switching between CSV and sample orders isolates balances and duplicates in both directions", async () => {
  const csv = await csvDataset(limitedCSV);
  const partial = { ...body.invoice, invoiceNumber: "CUSTOM-001", amount: 500 };
  const first = await runWithOrders(csv, partial);
  assert.equal(first.evaluation.decision, "APPROVE");

  // Restore sample orders. Both datasets use PO-1001.
  const restored = await runWithOrders(SAMPLE_DATASET, body.invoice, [first]);
  assert.equal(restored.evaluation.availableAmount, 1250);
  assert.equal(restored.evaluation.decision, "APPROVE");
  const sameNumber = await runWithOrders(SAMPLE_DATASET, partial, [first]);
  assert.equal(sameNumber.evaluation.decision, "APPROVE");

  // Re-import after a reload. Only the CSV approval consumes its balance.
  const history = JSON.parse(JSON.stringify([first, restored]));
  const reloaded = await csvDataset(limitedCSV);
  const next = await runWithOrders(
    reloaded,
    { ...body.invoice, amount: 250 },
    history,
  );
  assert.equal(next.evaluation.availableAmount, 250);
  assert.equal(next.evaluation.decision, "APPROVE");
  const repeat = await runWithOrders(reloaded, partial, history);
  assert.equal(repeat.evaluation.decision, "REJECT");
  assert.ok(repeat.evaluation.findings.some((f) => f.code === "DUPLICATE"));
});

test("CSV history follows normalized rows and ignores changed or unidentified datasets", async () => {
  const other = "PO-9000,Delta Logistics,USD,300,0,true";
  const [header, row] = limitedCSV.trim().split(/\r?\n/);
  const original = await csvDataset([header, row, other].join("\n"));
  const reordered = await csvDataset(
    [header, other, row.replace("1250", "1250.00")].join("\r\n"),
  );
  const changed = await csvDataset(
    [header, row.replace("1250", "2500"), other].join("\n"),
  );
  const first = await runWithOrders(original, { ...body.invoice, amount: 500 });
  assert.equal(orderContext(reordered, [first]).previousInvoices.length, 1);
  assert.equal(orderContext(changed, [first]).previousInvoices.length, 0);
  assert.equal(
    orderContext(original, [{ evaluation: first.evaluation }]).previousInvoices
      .length,
    0,
  );
  const next = await runWithOrders(changed, body.invoice, [first]);
  assert.equal(next.evaluation.decision, "APPROVE");
  assert.equal(next.evaluation.availableAmount, 2000);
});

test("seeded duplicate checks apply only to sample orders", async () => {
  const invoice = {
    ...body.invoice,
    invoiceNumber: DEMO_PRIOR_INVOICES[0].invoiceNumber,
    amount: 500,
  };
  assert.equal(
    (await runWithOrders(SAMPLE_DATASET, invoice)).evaluation.decision,
    "REJECT",
  );
  assert.equal(
    (await runWithOrders(await csvDataset(limitedCSV), invoice)).evaluation
      .decision,
    "APPROVE",
  );
});
