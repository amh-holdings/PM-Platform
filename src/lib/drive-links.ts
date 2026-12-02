// Drive links, parsed. Pure string work, no network and no Node built-ins,
// so the grid can use the same definition the server does rather than keeping
// a second regex that drifts from it.

/** The folder id from a Drive folder link, or the id itself. */
export function folderIdFromLink(input: string): string | null {
  const s = input.trim();
  const m = s.match(/\/folders\/([A-Za-z0-9_-]{10,})/) ?? s.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(s) ? s : null;
}

/** The file id from a Drive file link, or the id itself. */
export function fileIdFromLink(input: string | null | undefined): string | null {
  const s = (input ?? "").trim();
  if (!s) return null;
  const m =
    s.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) ??
    s.match(/\/document\/d\/([A-Za-z0-9_-]{10,})/) ??
    s.match(/[?&]id=([A-Za-z0-9_-]{10,})/) ??
    s.match(/\/uc\?[^#]*id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  // A bare id, but never a folder link - those go through folderIdFromLink.
  if (/\/folders\//.test(s)) return null;
  return /^[A-Za-z0-9_-]{20,}$/.test(s) ? s : null;
}

/** Whether this link is one we could fetch a PDF from. */
export function isDriveFileLink(input: string | null | undefined): boolean {
  return fileIdFromLink(input) !== null;
}

/**
 * Whether the merge can get a PDF out of this box: a file link, or a folder
 * link to look inside. Zarina: "can I paste folder path instead?" - a folder
 * is the thing she already has open, so it counts as filled in.
 */
export function isDrivePdfSource(input: string | null | undefined): boolean {
  return fileIdFromLink(input) !== null || folderIdFromLink((input ?? "").trim()) !== null;
}

/**
 * Which link a submittal row actually has, across the two places it can live.
 *
 * Both project_deliverables and project_deliverable_revisions carry file_url,
 * and only the deliverable's is filled in by the Link box on the grid. Reading
 * the revision alone meant a link Zarina had pasted, and could see on screen,
 * read as "no link" to the merge - so the button never appeared and the error
 * asked her to paste what was already there.
 *
 * The revision's copy wins when set, because that is the link as it was when
 * that revision went out; the deliverable's is the live one.
 */
export function pdfSourceLink(
  revisionUrl: string | null | undefined,
  deliverableUrl: string | null | undefined,
): string {
  return ((revisionUrl ?? "").trim() || (deliverableUrl ?? "").trim());
}
