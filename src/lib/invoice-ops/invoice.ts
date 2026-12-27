/**
 * Invoice Workflow Studio: deterministic decision engine.
 * An AI model may extract fields from a PDF, but only this module makes decisions.
 * No financial transfer, ledger posting or payment is ever performed.
 */

export type Invoice = {
  vendorName: string;
  invoiceNumber: string;
  invoiceDate: string;
  poNumber: string;
  currency: string;
  amount: number | string | null;
};

export type PurchaseOrder = {
  poNumber: string;
  vendorName: string;
  currency: string;
  authorizedAmount: number;
  alreadyInvoiced: number;
  approved: boolean;
};

export type PriorInvoice = {
  vendorName: string;
  invoiceNumber: string;
  poNumber?: string;
  amount?: number | string | null;
  decision?: Decision;
};
export type Decision = "APPROVE" | "REVIEW" | "REJECT";
export type Finding = {
  code: string;
  severity: "info" | "review" | "reject";
  description: string;
};
export type Evaluation = {
  decision: Decision;
  invoice: Invoice;
  matchingPO: PurchaseOrder | null;
  availableAmount: number | null;
  variance: number | null;
  findings: Finding[];
  explanation: string;
};

/** Test-only fixture data. Replace with CSV upload or a real procurement system in production. */
export const DEMO_PURCHASE_ORDERS: PurchaseOrder[] = [
  {
    poNumber: "PO-1001",
    vendorName: "Northwind Office Supply",
    currency: "USD",
    authorizedAmount: 1250,
    alreadyInvoiced: 0,
    approved: true,
  },
  {
    poNumber: "PO-1002",
    vendorName: "Atlas Cloud Services",
    currency: "USD",
    authorizedAmount: 8000,
    alreadyInvoiced: 5000,
    approved: true,
  },
  {
    poNumber: "PO-1003",
    vendorName: "Delta Logistics",
    currency: "USD",
    authorizedAmount: 1900,
    alreadyInvoiced: 0,
    approved: true,
  },
  {
    poNumber: "PO-1004",
    vendorName: "Unverified Vendor",
    currency: "USD",
    authorizedAmount: 500,
    alreadyInvoiced: 0,
    approved: false,
  },
];

export const DEMO_CASES: {
  id: string;
  name: string;
  subtitle: string;
  invoice: Invoice;
}[] = [
  {
    id: "happy",
    name: "Clean invoice",
    subtitle: "Approved PO, vendor, amount and currency match",
    invoice: {
      vendorName: "Northwind Office Supply",
      invoiceNumber: "INV-421",
      invoiceDate: "2026-12-10",
      poNumber: "PO-1001",
      currency: "USD",
      amount: 1250,
    },
  },
  {
    id: "split",
    name: "Partial PO billing",
    subtitle: "Second invoice fits within remaining PO balance",
    invoice: {
      vendorName: "Atlas Cloud Services",
      invoiceNumber: "ATL-772",
      invoiceDate: "2026-12-11",
      poNumber: "PO-1002",
      currency: "USD",
      amount: 2800,
    },
  },
  {
    id: "overage",
    name: "Overbilling exception",
    subtitle: "Invoice exceeds unbilled PO balance",
    invoice: {
      vendorName: "Atlas Cloud Services",
      invoiceNumber: "ATL-773",
      invoiceDate: "2026-12-12",
      poNumber: "PO-1002",
      currency: "USD",
      amount: 4500,
    },
  },
  {
    id: "mismatch",
    name: "Vendor mismatch",
    subtitle: "PO exists but invoice supplier is different",
    invoice: {
      vendorName: "Other Vendor LLC",
      invoiceNumber: "OTHER-4",
      invoiceDate: "2026-12-12",
      poNumber: "PO-1003",
      currency: "USD",
      amount: 1800,
    },
  },
  {
    id: "missing",
    name: "Missing invoice number",
    subtitle: "Missing essential reference needs manual review",
    invoice: {
      vendorName: "Delta Logistics",
      invoiceNumber: "",
      invoiceDate: "2026-12-12",
      poNumber: "PO-1003",
      currency: "USD",
      amount: 1800,
    },
  },
];

export const DEMO_PRIOR_INVOICES: PriorInvoice[] = [
  { vendorName: "Northwind Office Supply", invoiceNumber: "INV-PAID-009" },
];

export const APPROVED_VENDORS = [
  "Northwind Office Supply",
  "Atlas Cloud Services",
  "Delta Logistics",
];
export const MAX_RUNS = 100;
const currencies = new Set(Intl.supportedValuesOf("currency"));
const validMoney = (value: unknown) =>
  (typeof value === "number" || typeof value === "string") &&
  /^\d{1,12}(?:\.\d{1,2})?$/.test(String(value).trim());

const compact = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";
const normalizeKey = (value: unknown): string =>
  compact(value).toLowerCase().replace(/[\s-]/g, "");
const moneyCents = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100);
const isValidDate = (text: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === text
  );
};

export function validatePORecords(input: unknown): PurchaseOrder[] {
  if (!Array.isArray(input) || input.length > 1000)
    throw new Error("Supply a PO list with at most 1000 records.");
  return input.map((record: unknown, index: number) => {
    if (!record || typeof record !== "object")
      throw new Error(`PO row ${index + 1} is not an object.`);
    const r = record as Record<string, unknown>;
    const authorizedAmount = Number(r.authorizedAmount);
    const alreadyInvoiced = Number(r.alreadyInvoiced);
    if (
      !normalizeKey(r.poNumber) ||
      !normalizeKey(r.vendorName) ||
      !currencies.has(compact(r.currency).toUpperCase())
    )
      throw new Error(
        `PO row ${index + 1}: missing identifier or unsupported currency.`,
      );
    if (
      typeof r.approved !== "boolean" &&
      !/^(true|false)$/i.test(compact(r.approved))
    )
      throw new Error("PO approval must be true or false.");
    if (
      !validMoney(r.authorizedAmount) ||
      !validMoney(r.alreadyInvoiced) ||
      !Number.isFinite(authorizedAmount) ||
      !Number.isFinite(alreadyInvoiced) ||
      authorizedAmount < 0 ||
      alreadyInvoiced < 0
    ) {
      throw new Error(
        `PO row ${index + 1}: use non-negative amounts with up to 12 digits and two decimal places.`,
      );
    }
    return {
      poNumber: compact(r.poNumber),
      vendorName: compact(r.vendorName),
      currency: compact(r.currency).toUpperCase(),
      authorizedAmount,
      alreadyInvoiced,
      approved:
        r.approved === true || compact(r.approved).toLowerCase() === "true",
    };
  });
}

export function normalizeInvoice(input: unknown): Invoice {
  if (!input || Array.isArray(input) || typeof input !== "object")
    throw new Error("Invoice must be an object.");
  const r = input as Record<string, unknown>;
  if (r.amount != null && !["string", "number"].includes(typeof r.amount))
    throw new Error("Invalid invoice amount type.");
  for (const key of [
    "vendorName",
    "invoiceNumber",
    "invoiceDate",
    "poNumber",
    "currency",
  ]) {
    if (r[key] != null && (typeof r[key] !== "string" || r[key].length > 256))
      throw new Error("Invoice fields must be text up to 256 characters.");
  }
  // Reject ill-formed amounts rather than silently converting them to zero.
  const amount =
    r.amount == null || r.amount === ""
      ? null
      : typeof r.amount === "number"
        ? r.amount
        : compact(r.amount);
  return {
    vendorName: compact(r.vendorName),
    invoiceNumber: compact(r.invoiceNumber),
    invoiceDate: compact(r.invoiceDate),
    poNumber: compact(r.poNumber),
    currency: compact(r.currency).toUpperCase(),
    amount,
  };
}

export function evaluateInvoice(
  rawInvoice: unknown,
  rawPOs: unknown,
  rawHistory: unknown = [],
): Evaluation {
  const invoice = normalizeInvoice(rawInvoice);
  const purchaseOrders = validatePORecords(rawPOs);
  const history = Array.isArray(rawHistory)
    ? (rawHistory as PriorInvoice[])
    : [];
  const findings: Finding[] = [];
  const add = (
    code: string,
    severity: Finding["severity"],
    description: string,
  ) => findings.push({ code, severity, description });

  const missing: string[] = (
    [
      "vendorName",
      "invoiceNumber",
      "invoiceDate",
      "poNumber",
      "currency",
    ] as const
  ).filter((key) => !normalizeKey(invoice[key]));
  if (invoice.amount === null) missing.push("amount");
  if (missing.length)
    add(
      "MISSING_FIELDS",
      "review",
      `Missing required fields: ${missing.join(", ")}.`,
    );
  if (invoice.invoiceDate && !isValidDate(invoice.invoiceDate))
    add(
      "INVALID_DATE",
      "review",
      "Invoice date must be a valid YYYY-MM-DD date.",
    );

  const amount =
    invoice.amount === null
      ? NaN
      : typeof invoice.amount === "number"
        ? invoice.amount
        : Number(invoice.amount);
  if (invoice.amount !== null && (!validMoney(invoice.amount) || amount <= 0)) {
    add(
      "INVALID_AMOUNT",
      "reject",
      "Invoice amount must be positive with up to 12 digits and two decimal places.",
    );
  }

  if (
    invoice.vendorName &&
    invoice.invoiceNumber &&
    history.some(
      (p) =>
        normalizeKey(p?.vendorName) === normalizeKey(invoice.vendorName) &&
        normalizeKey(p?.invoiceNumber) === normalizeKey(invoice.invoiceNumber),
    )
  ) {
    add(
      "DUPLICATE",
      "reject",
      "A previous invoice with the same vendor and invoice number already exists in the reference history.",
    );
  }

  if (
    invoice.vendorName &&
    !APPROVED_VENDORS.some(
      (name) => name.toLowerCase() === invoice.vendorName.toLowerCase(),
    )
  ) {
    add(
      "VENDOR_NOT_APPROVED",
      "review",
      "Vendor is outside the demo approved vendor list.",
    );
  }

  const candidates = invoice.poNumber
    ? purchaseOrders.filter(
        (p) => normalizeKey(p.poNumber) === normalizeKey(invoice.poNumber),
      )
    : [];
  const matchingPO = candidates.length === 1 ? candidates[0]! : null;
  if (candidates.length > 1)
    add(
      "AMBIGUOUS_PO",
      "review",
      "More than one purchase order has this identifier.",
    );
  let availableAmount: number | null = null;
  let variance: number | null = null;

  if (invoice.poNumber && candidates.length === 0)
    add(
      "PO_NOT_FOUND",
      "review",
      "No purchase order matches the supplied PO reference.",
    );
  if (matchingPO) {
    const sessionBilled = history
      .filter(
        (previous) =>
          previous.decision === "APPROVE" &&
          normalizeKey(previous.poNumber) === normalizeKey(matchingPO.poNumber),
      )
      .reduce((sum, previous) => {
        const previousAmount = Number(previous.amount);
        return Number.isFinite(previousAmount) && previousAmount > 0
          ? sum + moneyCents(previousAmount)
          : sum;
      }, 0);
    availableAmount = Math.max(
      0,
      (moneyCents(matchingPO.authorizedAmount) -
        moneyCents(matchingPO.alreadyInvoiced) -
        sessionBilled) /
        100,
    );
    if (!matchingPO.approved)
      add(
        "PO_NOT_APPROVED",
        "review",
        "The purchase order has not been approved.",
      );
    if (
      invoice.vendorName &&
      invoice.vendorName.toLowerCase() !== matchingPO.vendorName.toLowerCase()
    ) {
      add(
        "VENDOR_MISMATCH",
        "review",
        `Invoice vendor does not match the PO vendor (${matchingPO.vendorName}).`,
      );
    }
    if (
      invoice.currency &&
      invoice.currency !== matchingPO.currency.toUpperCase()
    ) {
      add(
        "CURRENCY_MISMATCH",
        "review",
        `Invoice currency ${invoice.currency} differs from PO currency ${matchingPO.currency}.`,
      );
    }
    if (
      validMoney(invoice.amount) &&
      amount > 0 &&
      invoice.currency === matchingPO.currency
    ) {
      variance = (moneyCents(amount) - moneyCents(availableAmount)) / 100;
      if (variance > 0)
        add(
          "PO_OVERAGE",
          "review",
          `Invoice exceeds the remaining PO balance by ${matchingPO.currency} ${variance.toFixed(2)}.`,
        );
      else if (moneyCents(amount) < moneyCents(availableAmount)) {
        add(
          "PARTIAL_BILLING",
          "info",
          `Partial billing; ${matchingPO.currency} ${(availableAmount - amount).toFixed(2)} would remain after approval.`,
        );
      }
    }
  }

  const decision: Decision = findings.some((f) => f.severity === "reject")
    ? "REJECT"
    : findings.some((f) => f.severity === "review")
      ? "REVIEW"
      : "APPROVE";
  if (decision === "APPROVE")
    add(
      "RULES_PASSED",
      "info",
      "Vendor, PO status, currency, date and available amount passed deterministic checks.",
    );
  const explanation =
    decision === "APPROVE"
      ? "Approved for AP review: the invoice meets configured PO matching and validation rules. No payment is initiated."
      : decision === "REVIEW"
        ? `Manual review required: ${findings
            .filter((f) => f.severity === "review")
            .map((f) => f.description)
            .join(" ")}`
        : `Rejected by deterministic controls: ${findings
            .filter((f) => f.severity === "reject")
            .map((f) => f.description)
            .join(" ")}`;
  return {
    decision,
    invoice,
    matchingPO,
    availableAmount,
    variance,
    findings,
    explanation,
  };
}
