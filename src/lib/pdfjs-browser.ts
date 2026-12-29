"use client";

/**
 * pdf.js for the browser, loaded by path from public/ instead of through the
 * bundle. Next 14's webpack turns pdfjs-dist 5 into a module that throws
 * "Object.defineProperty called on non-object" as soon as it runs, so the
 * library and its worker are both copied to public/ by
 * scripts/copy-pdf-worker.mjs and imported here with webpack told to keep out.
 * Copied from node_modules on every dev and build, so the version always
 * matches the types below.
 */
type PdfJs = typeof import("pdfjs-dist");

let loading: Promise<PdfJs> | null = null;

export function loadPdfJs(): Promise<PdfJs> {
  if (!loading) {
    const path = "/pdf.min.mjs";
    loading = (import(/* webpackIgnore: true */ path) as Promise<PdfJs>).then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return pdfjs;
    });
    loading.catch(() => {
      loading = null;
    });
  }
  return loading;
}
