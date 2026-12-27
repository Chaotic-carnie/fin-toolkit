# InvoiceOps

Open `http://localhost:3000/invoice-ops` after starting the site. The intended public entry is `https://peeyush.co.in/invoice-ops`. The page is unlisted and requests no indexing or link following. Anyone with the address can reach it. Use only synthetic invoices and orders.

## Local review

Use Node 24 and the repository lockfile. Run these commands at the repository root.

```sh
npm ci
node --test tests/invoice-ops/*.test.mjs
npm run typecheck
npm run build
npm run start
```

The page and client live in `src/app/invoice-ops`. The server streams newline-delimited JSON from `POST /api/invoice-ops/invoice`. The policy and sample records live in `src/lib/invoice-ops/invoice.ts`. No other page needs a registration or navigation change.

1. Run Clean invoice. Expect approval. Repeat it to see a duplicate rejection. Download the JSON or select View trace to inspect a prior decision.
2. Clear the session. Run Partial PO billing. The USD 3,000 available balance falls to USD 200. Change the number and enter 201 to trigger review.
3. Try the overage, supplier mismatch and missing-number cases. Each requires review. Manual entry starts blank apart from USD.
4. Clear the session, select Clean invoice and import `fixtures/limited-po.csv`. The USD 1,250 invoice exceeds the available USD 750 by USD 500. Restore sample orders to return to the original dataset.
5. PDF mode requires protected access. The six PDF fixtures include a scanned page. A failed extraction ends with an error and no decision.

## Policy and data handling

Use the Sample CSV download for column names. CSV files may contain up to 1,000 orders and 250 KB. Use decimal amounts with up to two fractional digits, three-letter supported currencies and true or false approval flags. This demo uses two-decimal accounting throughout. Vendor approval is independent of CSV approval. Only the three suppliers listed in the workspace qualify. A unique matching approved order, complete fields, matching vendor and currency, and sufficient funds are required. Duplicates and invalid amounts take precedence over review findings.

Session storage holds up to 100 completed reports in this tab, including extracted fields. Only prior approvals consume PO capacity. All prior decisions participate in duplicate checks. Clear the session before changing datasets. Reloading restores reports but resets the order input to samples. The server trusts the supplied history for this simulation. It never posts to a ledger or initiates payment.

## Optional PDF extraction

Leave server secrets unset for field-only use. To enable extraction after review, use a restricted project key in `OPENAI_API_KEY` and a separate long random code in `WORKFLOW_DEMO_TOKEN` in the selected server environment only. Keep them out of source control, public environment variables and logs. Share only the access code with authorized users through a secure channel. Rotate it if exposed. Do not enable secrets for untrusted previews. Use `WORKFLOW_MODEL` to override the default `gpt-4.1-mini` with a PDF-capable Responses model.

The server checks the access code and validates a PDF envelope of up to 3 MB before calling OpenAI. The full request limit is 4,300,000 bytes. PDF bytes are processed in memory. The request uses `store: false`. Provider retention policies still apply. Verify fields against the document before relying on them. No model decides approval.

The in-memory quota permits three calls per minute and twenty per hour per process. It resets on restart and is separate on each instance. Before enabling paid traffic, review provider spending controls and use a shared rate limit for a deployment-wide quota.
