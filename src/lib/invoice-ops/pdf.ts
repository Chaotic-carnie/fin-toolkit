/** Cheap envelope checks before submitting a document for extraction. */
export function validatePDF(
  base64: unknown,
  filename: unknown,
): asserts base64 is string {
  if (
    typeof filename !== "string" ||
    !/\.pdf$/i.test(filename) ||
    typeof base64 !== "string" ||
    !base64 ||
    base64.length > 4_000_000
  )
    throw new Error("Supply a PDF up to 3 MB.");
  const file = Buffer.from(base64, "base64");
  if (
    file.toString("base64") !== base64 ||
    !file.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
    !/startxref\s+\d+\s+%%EOF\s*$/.test(file.subarray(-1024).toString("latin1"))
  ) {
    throw new Error("Invalid or truncated PDF.");
  }
}
