import type { Metadata } from "next";
import Workspace from "./Workspace";

export const metadata: Metadata = {
  title: "InvoiceOps | Peeyush Labs",
  description:
    "Check synthetic invoices against purchase orders and inspect each decision.",
  robots: { index: false, follow: false },
};

export default function InvoiceOps() {
  return (
    <Workspace
      assisted={Boolean(
        process.env.OPENAI_API_KEY && process.env.WORKFLOW_DEMO_TOKEN?.trim(),
      )}
    />
  );
}
