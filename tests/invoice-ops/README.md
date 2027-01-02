# InvoiceOps

This is an isolated accounts payable demo at `/invoice-ops`. The page sets `noindex, nofollow`. Anyone with the address can open it. Use synthetic data. No credentials, paid services or database are needed for the standard workflow.

## Start the site

Use Node 24 and the existing repository lockfile. At the site root, run the following commands.

```sh
npm ci
node --test tests/invoice-ops/*.test.mjs
npm run build
npm run start
```

Open http://localhost:3000/invoice-ops in a current desktop browser. To run just the offline rehearsal copy when one is supplied separately, follow its own launcher instructions.

## Verify the workflow

1. In a fresh tab choose **Clean invoice** and **Run invoice**. Expect an approval for $1,100. Click the total. The highlight should match the PDF. **Evidence** locates each field or item, **Trace** displays actual processing events, and **Audit JSON** exports the individual record.
2. Select **Split billing**. Run the first file, then choose **Run next PDF** twice. Harbor bills $480 and $600 against a $1,200 order. Both pass. The $200 charge is held because $120 remains and the order permits $5 of tolerance. Check **Orders**, search PO-1003 and verify $120 remains.
3. In **Review**, add a note. Search by the reason, action or note. A note never changes an approval or hold.
4. Under **Process** select **Scanned invoice**. Run it, then open **Evidence**. The image-only example should read $648 from a rendered page using local English OCR. Check the location on the scan.
5. Run **Resent invoice** in order. The initial bill clears, the same file and the new layout reject, and the changed tax goes to a reviewer. **Missing PO** holds and lists two possible orders. **Missing fields** holds for the missing invoice number and date.
6. Upload your own synthetic file with **Upload PDF** or drag it in. You can also choose **Enter fields** and edit a sample. The source type is visible. History can be filtered by outcome and exported as JSON. **Reset** clears all datasets in this tab.

## Data and rule boundaries

- Accept one English PDF, up to 12 MiB and 12 pages. The reader uses standard-font assets, a local worker and page coordinates. It uses OCR for sparse text or a large image. The reader limits the number of text cells and item rows. Unexpected layouts, partly obscured text, rotations, multilingual pages, ambiguous labels and multiple invoices in one file can defeat these heuristics. Inspect the source before relying on a reading.
- **Orders → Import CSV** accepts the template pair in `public/invoice-ops/samples`. Keep both headers and statuses unchanged. Each file has a 250 KB and 1,000-row limit. Supplier IDs and order numbers are unique. The opening invoiced amount is cumulative prior use. Enter 1.00 for a 1% cap. Amounts are gross, positive order values in a supported currency with up to two decimal places. A one-file legacy import uses `poNumber,vendorName,currency,authorizedAmount,alreadyInvoiced,approved` and the old fixed supplier list. The six numbered test PDFs and limited-order CSV cover that earlier schema. The current workspace uses the PDFs in `public/invoice-ops/samples`.
- One-time orders require one invoice within the lower of the fixed cap and percentage cap. Split orders consume capacity cumulatively. Amounts use integer cents with the percentage limit rounded down. A tolerance can allow a small negative nominal balance. Only approvals consume capacity. The current policy compares supplier, PO, currency, dates, duplicate history and amounts. It checks line arithmetic for clearly recognized four-column rows. It does not verify receipt of goods.
- The browser keeps the last eight uploaded PDF files in memory. Refresh clears those bytes. History and excerpts remain in this tab’s session storage, up to 100 runs or browser quota. A refresh starts with sample orders. Reimport the same validated rows to see a custom dataset again. Normalization makes filename and row order immaterial. Reset clears all version-two records in this tab. If storage fills, download reports before leaving.
- Text, positions, file fingerprint, compact history and procurement data go to the site’s own API for standard checks. Requests carry no raw PDF in this mode. The site handler does not persist submissions. Hosting logs and session storage remain relevant. A tab is not a shared or trusted ledger. Use this as a single-user demonstration only. It never initiates payments or updates an ERP.

## Maintenance

The workflow runs in `src/app/invoice-ops`. The server streams newline-delimited JSON from `src/app/api/invoice-ops/invoice/route.ts`. Version 2 uses `book.ts`, `capture.ts`, `decision.ts`, `import.ts` and `sample.json` under `src/lib/invoice-ops`. Unversioned requests continue to use the original field-only policy for older clients. The browser reader and runtime notices live in `public/invoice-ops/reader`. Serve .mjs as JavaScript and .wasm as application/wasm, with same-origin workers allowed.

The optional assisted reader is separate. Keep OPENAI_API_KEY and WORKFLOW_DEMO_TOKEN unset for the standard deployment. When both are set on a trusted build and server, an uploaded synthetic PDF of up to 3 MB can be sent to OpenAI with a valid access code. Assisted readings require confirmation and remain on hold in version 2. The existing server gate enforces an in-memory process quota, not a shared spending limit. It requests store=false. No paid provider call is needed by any included test.
