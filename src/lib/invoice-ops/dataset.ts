import { parse } from "csv-parse/browser/esm/sync";
import {
  DEMO_PURCHASE_ORDERS,
  validatePORecords,
  type Evaluation,
  type PurchaseOrder,
} from "~/lib/invoice-ops/invoice";

export type OrderDataset = {
  id: string;
  label: string;
  orders: PurchaseOrder[];
};

export const SAMPLE_DATASET: OrderDataset = {
  id: "sample-v1",
  label: "Sample orders",
  orders: DEMO_PURCHASE_ORDERS,
};

export async function csvDataset(text: string): Promise<OrderDataset> {
  const orders = validatePORecords(
    parse(text, {
      bom: true,
      columns: (names: string[]) => {
        if (new Set(names).size !== names.length)
          throw new Error("Duplicate CSV column names.");
        return names;
      },
      skip_empty_lines: true,
      trim: true,
    }),
  );
  if (!orders.length) throw new Error("The PO dataset is empty.");

  // Validation fixes field order and types. A rename or row shuffle should
  // preserve prior approvals without storing the uploaded file in the tab.
  const rows = orders.map((order) => JSON.stringify(order)).sort();
  const bytes = new TextEncoder().encode(rows.join("\n"));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return { id: "csv-" + hash, label: "CSV " + hash.slice(0, 8), orders };
}

export function orderContext(
  dataset: OrderDataset,
  history: readonly { datasetId?: string; evaluation: Evaluation }[],
) {
  return {
    poRecords: dataset.orders,
    poSource: dataset.id === SAMPLE_DATASET.id ? "sample" : "csv",
    // Older reports have no dataset ID. Keep them viewable, never replay them.
    previousInvoices: history
      .filter((run) => run.datasetId === dataset.id)
      .map(({ evaluation: { invoice, decision } }) => ({
        vendorName: invoice.vendorName,
        invoiceNumber: invoice.invoiceNumber,
        poNumber: invoice.poNumber,
        amount: invoice.amount,
        decision,
      })),
  };
}
