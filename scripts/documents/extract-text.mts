/**
 * Text out of a document's bytes, for the Q&A index.
 *
 * Project chat answers from project_documents.extracted_text, and only where
 * text_status is 'ready' (relay/tools.mjs). A row left at 'pending' is a file
 * the AI can see the name of and nothing else - which is exactly the state all
 * 41 Sussex documents are in today, because nothing in the app ever advances
 * that column.
 *
 * Lifted from the extractor in scripts/bulk-import.mjs so the nightly Drive
 * sync and the pending backfill treat a file the same way, rather than two
 * copies of the same rules drifting apart. Takes bytes rather than a path,
 * because these arrive from Drive and from Storage, never from disk.
 *
 * Deliberately NOT doing OCR. scripts/backfill-text.mjs already owns that,
 * with tesseract, and it is slow enough that it has no business inside a
 * nightly job. A scanned PDF lands 'skipped' with a reason, which is the
 * signal to run that script at it.
 */
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import * as XLSX from "xlsx";

export type ExtractStatus = "ready" | "skipped" | "failed";

export type Extracted = {
  status: ExtractStatus;
  text: string | null;
  pages: number | null;
  /** Why, when the status is not 'ready'. Printed in the audit table. */
  reason: string | null;
};

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot === -1 ? "" : fileName.slice(dot).toLowerCase();
}

export async function extractText(
  fileName: string,
  bytes: Uint8Array,
): Promise<Extracted> {
  const ext = extensionOf(fileName);

  if (ext === ".pdf") {
    let parser: PDFParse | undefined;
    try {
      parser = new PDFParse({ data: bytes });
      const result = await parser.getText();
      const text = (result.text || "").trim();
      const pages = result.total || 0;
      // A drawing set is mostly lines, and a scanned contract is entirely
      // pixels. Both come back with almost no text, and storing that as
      // 'ready' is worse than storing nothing: the Q&A would answer "the
      // contract does not say" from an empty string.
      const minExpected = Math.max(50, pages * 30);
      if (pages > 0 && text.length < minExpected) {
        return {
          status: "skipped",
          text: text || null,
          pages,
          reason: `likely scanned (${text.length} chars over ${pages} pages) - needs OCR`,
        };
      }
      return { status: "ready", text, pages, reason: null };
    } catch (err) {
      return {
        status: "failed",
        text: null,
        pages: null,
        reason: `pdf-parse: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      if (parser) await parser.destroy().catch(() => {});
    }
  }

  if (ext === ".docx") {
    try {
      const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
      return { status: "ready", text: (value || "").trim(), pages: null, reason: null };
    } catch (err) {
      return {
        status: "failed",
        text: null,
        pages: null,
        reason: `mammoth: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (ext === ".xlsx" || ext === ".xls") {
    try {
      const book = XLSX.read(bytes, { type: "array" });
      // Sheet name before each block, because a cost sheet and a schedule tab
      // read identically once the headings are gone.
      const parts: string[] = [];
      for (const name of book.SheetNames) {
        const sheet = book.Sheets[name];
        if (!sheet) continue;
        parts.push(`### ${name}\n${XLSX.utils.sheet_to_csv(sheet)}`);
      }
      const text = parts.join("\n\n").trim();
      return text
        ? { status: "ready", text, pages: null, reason: null }
        : { status: "skipped", text: null, pages: null, reason: "workbook is empty" };
    } catch (err) {
      return {
        status: "failed",
        text: null,
        pages: null,
        reason: `xlsx: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if ([".txt", ".csv", ".md", ".eml"].includes(ext)) {
    return {
      status: "ready",
      text: Buffer.from(bytes).toString("utf8").trim(),
      pages: null,
      reason: null,
    };
  }

  return {
    status: "skipped",
    text: null,
    pages: null,
    reason: `no extractor for ${ext || "(no extension)"}`,
  };
}
