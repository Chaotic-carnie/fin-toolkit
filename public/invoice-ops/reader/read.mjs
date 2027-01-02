import { getDocument, GlobalWorkerOptions, Util, OPS } from "./pdf.min.mjs";

const root = new URL(".", import.meta.url).href;
GlobalWorkerOptions.workerSrc = root + "pdf.worker.min.mjs";
const fail = (msg) => {
  throw new Error(msg);
};
async function open(file) {
  if (!/\.pdf$/i.test(file.name) || file.size > 12 * 1024 * 1024)
    fail("Choose a PDF up to 12 MB.");
  const data = new Uint8Array(await file.arrayBuffer());
  const ascii = new TextDecoder("latin1");
  if (
    !ascii.decode(data.subarray(0, 5)).startsWith("%PDF-") ||
    !/%%EOF\s*$/.test(ascii.decode(data.slice(-2048)))
  )
    fail("This file is incomplete or is not a PDF. Choose a complete PDF.");
  const task = getDocument({
    data,
    standardFontDataUrl: root + "standard_fonts/",
    wasmUrl: root + "wasm/",
    isEvalSupported: false,
    maxImageSize: 24_000_000,
    stopAtErrors: true,
    enableXfa: false,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 12) fail("Use one invoice of at most 12 pages.");
    return pdf;
  } catch (e) {
    await task.destroy();
    if (e.name === "PasswordException")
      fail("This invoice is password protected. Use an unlocked copy.");
    throw e;
  }
}

async function render(page, target) {
  const raw = page.getViewport({ scale: 1 });
  if (
    !Number.isFinite(raw.width + raw.height) ||
    Math.min(raw.width, raw.height) <= 0 ||
    Math.max(raw.width, raw.height) > 10 * Math.min(raw.width, raw.height)
  )
    fail("Unsupported page dimensions.");
  const view = page.getViewport({
    scale: target / Math.max(raw.width, raw.height),
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(view.width);
  canvas.height = Math.round(view.height);
  await page.render({ canvas, viewport: view, background: "#fff" }).promise;
  return canvas;
}

export async function preview(file, pageNo = 1) {
  const pdf = await open(file);
  try {
    const canvas = await render(await pdf.getPage(pageNo), 1900);
    const image = await new Promise((ok) => canvas.toBlob(ok, "image/png"));
    if (!image) fail("Could not create a preview.");
    return { image, pages: pdf.numPages };
  } finally {
    await pdf.destroy();
  }
}

// Align text runs by their visual midpoint. Preserve the gaps between columns so
// a supplier name cannot absorb an invoice number printed on the same row.
function group(items, width, height, page, method) {
  const rows = [];
  for (const i of items.sort((a, b) => a.y + a.h / 2 - b.y - b.h / 2)) {
    const mid = i.y + i.h / 2,
      prev = rows.at(-1);
    if (!prev || Math.abs(mid - prev.mid) > Math.min(i.h, prev.h) * 0.56)
      rows.push({ mid, h: i.h, parts: [i] });
    else prev.parts.push(i);
  }
  return rows.flatMap(({ parts }) => {
    const cells = [];
    for (const p of parts.sort((a, b) => a.x - b.x)) {
      const last = cells.at(-1);
      if (!last || p.x - last.right > Math.max(1.6 * p.h, width * 0.025))
        cells.push({
          text: p.text,
          x: p.x,
          y: p.y,
          right: p.x + p.w,
          bottom: p.y + p.h,
          conf: [p.conf],
        });
      else {
        last.text +=
          (p.x - last.right < 0.13 * p.h && method === "Text" ? "" : " ") +
          p.text;
        last.y = Math.min(p.y, last.y);
        last.right = Math.max(last.right, p.x + p.w);
        last.bottom = Math.max(last.bottom, p.y + p.h);
        last.conf.push(p.conf);
      }
    }
    return cells.map((c) => ({
      page,
      method,
      text: c.text.trim(),
      box: [
        c.x / width,
        c.y / height,
        (c.right - c.x) / width,
        (c.bottom - c.y) / height,
      ].map((v) => Math.round(v * 10000) / 10000),
      confidence:
        method === "OCR"
          ? Math.round(c.conf.reduce((a, b) => a + b, 0) / c.conf.length)
          : null,
    }));
  });
}

async function scan(canvas, page, progress) {
  const { default: Tesseract } = await import("./tesseract.esm.min.mjs");
  let worker, timer;
  const run = async () => {
    worker = await Tesseract.createWorker("eng", 1, {
      workerPath: root + "worker.min.mjs",
      corePath: root + "tesseract-core-lstm.mjs",
      workerBlobURL: false,
      langPath: root.replace(/\/$/, ""),
      cacheMethod: "none",
      gzip: true,
      logger: (m) => {
        if (m.status === "recognizing text")
          progress(
            "ocr",
            `Page ${page} · Reading image ${Math.round(m.progress * 100)}%`,
          );
      },
      errorHandler: () => {},
    });
    await worker.setParameters({ tessedit_pageseg_mode: "6" });
    const { data } = await worker.recognize(
      canvas,
      {},
      { text: true, tsv: true },
    );
    const words = data.tsv
      .split("\n")
      .map((r) => r.split("\t"))
      .filter((r) => r[0] === "5" && r[11]?.trim())
      .map((r) => ({
        x: +r[6],
        y: +r[7],
        w: +r[8],
        h: +r[9],
        conf: +r[10],
        text: r[11].trim(),
      }));
    return group(words, canvas.width, canvas.height, page, "OCR");
  };
  try {
    return await Promise.race([
      run(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error("OCR timed out. Use a smaller scan or enter fields."),
            ),
          60000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await worker?.terminate();
  }
}

export async function read(file, progress) {
  const pdf = await open(file),
    lines = [],
    methods = [];
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      progress("extract", `Reading page ${n} of ${pdf.numPages}`);
      const page = await pdf.getPage(n),
        view = page.getViewport({ scale: 1 });
      const layer = await page.getTextContent(),
        ops = await page.getOperatorList();
      const items = layer.items.filter((t) => t.str?.trim());
      const largeImage = ops.fnArray.some((op, j) => {
        const args = ops.argsArray[j];
        return (
          (op === OPS.paintImageXObject && args[1] * args[2] >= 200000) ||
          (op === OPS.paintInlineImageXObject &&
            args[0].width * args[0].height >= 200000)
        );
      });
      let cells;
      if (largeImage || items.map((i) => i.str).join("").length < 36) {
        methods.push("OCR");
        progress("ocr", `Page ${n} · Starting English OCR`);
        cells = await scan(await render(page, 2200), n, progress);
      } else {
        methods.push("Text");
        const parts = items.map((item) => {
          const [a, b, , , x, base] = Util.transform(
            view.transform,
            item.transform,
          );
          const h = Math.hypot(a, b);
          return {
            text: item.str.trim(),
            x,
            y: base - h * 0.84,
            h,
            w: item.width * view.scale,
          };
        });
        cells = group(parts, view.width, view.height, n, "Text");
      }
      if (!cells.length)
        cells.push({
          page: n,
          method: methods.at(-1),
          text: "[No readable text]",
          box: [0, 0, 1, 1],
          confidence: null,
        });
      if (lines.length + cells.length > 2500)
        fail("The invoice has too much text. Supply only the invoice pages.");
      lines.push(...cells);
      page.cleanup();
    }
    return { lines, methods };
  } finally {
    await pdf.destroy();
  }
}
