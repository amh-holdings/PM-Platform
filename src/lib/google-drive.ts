// Saving files to Google Drive as Phil (phil@amh.holdings), server side.
//
// The link parsers live in drive-links.ts so the browser can share them; they
// are re-exported here so existing imports keep working.
//
// The app holds Phil's Drive sign-in: the OAuth client and refresh token his
// post-upload script already uses (scripts/gdrive_token.json), set in Vercel
// as GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET and
// GOOGLE_DRIVE_REFRESH_TOKEN. Without them Drive is off and packages stay in
// the app for download.

export { fileIdFromLink, folderIdFromLink, isDriveFileLink, isDrivePdfSource, pdfSourceLink } from "./drive-links";

export function driveConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_DRIVE_CLIENT_ID && process.env.GOOGLE_DRIVE_CLIENT_SECRET && process.env.GOOGLE_DRIVE_REFRESH_TOKEN,
  );
}

async function accessToken(): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_DRIVE_CLIENT_ID ?? "",
      client_secret: process.env.GOOGLE_DRIVE_CLIENT_SECRET ?? "",
      refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN ?? "",
      grant_type: "refresh_token",
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
  if (!res.ok || !body.access_token) {
    throw new Error(
      body.error === "invalid_grant"
        ? "Phil's Google Drive sign-in has expired. Refresh GOOGLE_DRIVE_REFRESH_TOKEN in Vercel."
        : `Google sign-in failed: ${body.error_description ?? body.error ?? res.status}`,
    );
  }
  return body.access_token;
}

/** Upload a PDF into a folder (shared drives included). Returns its id and link. */
export async function uploadPdfToDrive(
  folderId: string,
  name: string,
  bytes: Uint8Array,
): Promise<{ id: string; url: string }> {
  const token = await accessToken();
  // Resumable upload: one call for the metadata, one for the bytes, so a
  // 40 MB drawing set goes up the same way as a one-page report.
  const start = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,webViewLink",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": "application/pdf",
        "X-Upload-Content-Length": String(bytes.byteLength),
      },
      body: JSON.stringify({ name, parents: [folderId], mimeType: "application/pdf" }),
    },
  );
  const session = start.headers.get("location");
  if (!start.ok || !session) {
    const t = await start.text().catch(() => "");
    throw new Error(/notFound|File not found/i.test(t)
      ? "Phil's Drive can't see that folder. Check the submittal folder link."
      : `Drive refused the upload (${start.status}).`);
  }
  const put = await fetch(session, {
    method: "PUT",
    headers: { "Content-Type": "application/pdf", "Content-Length": String(bytes.byteLength) },
    body: Buffer.from(bytes),
  });
  const file = (await put.json().catch(() => ({}))) as { id?: string; webViewLink?: string };
  if (!put.ok || !file.id) throw new Error(`Drive upload failed (${put.status}).`);
  return { id: file.id, url: file.webViewLink ?? `https://drive.google.com/file/d/${file.id}/view` };
}

/** The folder's name, to show which folder the link points at. */
export async function driveFolderName(folderId: string): Promise<string | null> {
  try {
    const token = await accessToken();
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?fields=name,mimeType&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) return null;
    const f = (await res.json()) as { name?: string; mimeType?: string };
    return f.mimeType === "application/vnd.google-apps.folder" ? f.name ?? null : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Reading from Drive, and filing into it.
//
// Zarina: "instead of opening the submittal cover, it will go through drive
// and merged the report without uploading and saving. I'll just give the
// drive link. Create subfolder to organize by month."
//
// So the report never comes into the app. She pastes the Drive link of the
// PDF she already saved, Drive hands us the bytes, the cover goes in front,
// and the merged package goes back to Drive under a YYYY-MM folder. Nothing
// is kept in the app's own storage - only the two links.
// ---------------------------------------------------------------------------

/**
 * A PDF's bytes and name, straight from Drive.
 *
 * Google's own formats (a Doc, a Sheet) have no bytes to fetch - alt=media
 * returns a 403 that reads like a permission problem and is not one. They are
 * named explicitly so the message says what to do instead.
 */
export async function downloadDrivePdf(fileId: string): Promise<{ bytes: Uint8Array; name: string }> {
  const token = await accessToken();
  const metaRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=name,mimeType,size&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!metaRes.ok) {
    throw new Error(
      metaRes.status === 404
        ? "Phil's Drive can't open that link. Check it, and that the file is shared with him."
        : `Drive refused the file (${metaRes.status}).`,
    );
  }
  const meta = (await metaRes.json()) as { name?: string; mimeType?: string };
  const name = meta.name ?? "Document.pdf";
  if (meta.mimeType?.startsWith("application/vnd.google-apps.")) {
    throw new Error(
      meta.mimeType === "application/vnd.google-apps.folder"
        ? `"${name}" is a folder, not a report. Paste the link to the PDF itself.`
        : `"${name}" is a Google ${meta.mimeType.split(".").pop()}, not a PDF. Use File, Download, PDF in Drive, then link that.`,
    );
  }
  if (meta.mimeType !== "application/pdf" && !/\.pdf$/i.test(name)) {
    throw new Error(`"${name}" is not a PDF. Only PDFs can go behind the cover.`);
  }
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(`Couldn't read "${name}" from Drive (${res.status}).`);
  return { bytes: new Uint8Array(await res.arrayBuffer()), name };
}

/**
 * The id of `name` directly under `parentId`, creating it if it is not there.
 *
 * Find-first, so running the merge twice in a month reuses December rather
 * than making a second one beside it. Drive is happy to hold two folders with
 * the same name in the same parent, which is exactly how a tidy folder turns
 * into four Decembers.
 */
export async function ensureFolder(parentId: string, name: string): Promise<string> {
  const token = await accessToken();
  const escaped = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const q = [
    `'${parentId}' in parents`,
    `name = '${escaped}'`,
    "mimeType = 'application/vnd.google-apps.folder'",
    "trashed = false",
  ].join(" and ");
  const find = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1` +
      "&supportsAllDrives=true&includeItemsFromAllDrives=true",
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (find.ok) {
    const body = (await find.json()) as { files?: { id: string }[] };
    const hit = body.files?.[0]?.id;
    if (hit) return hit;
  }
  const make = await fetch(
    "https://www.googleapis.com/drive/v3/files?fields=id&supportsAllDrives=true",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ name, parents: [parentId], mimeType: "application/vnd.google-apps.folder" }),
    },
  );
  const made = (await make.json().catch(() => ({}))) as { id?: string };
  if (!make.ok || !made.id) throw new Error(`Drive wouldn't create the "${name}" folder (${make.status}).`);
  return made.id;
}

/**
 * Overwrite a Drive file's contents, keeping its id and its link.
 *
 * Rebuilding a package should not change the link she has already pasted into
 * an email, so a rebuild replaces the bytes rather than adding "(1)" beside
 * the old one.
 */
export async function replacePdfInDrive(fileId: string, bytes: Uint8Array): Promise<{ id: string; url: string }> {
  const token = await accessToken();
  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&supportsAllDrives=true&fields=id,webViewLink`,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/pdf" },
      body: Buffer.from(bytes),
    },
  );
  const file = (await res.json().catch(() => ({}))) as { id?: string; webViewLink?: string };
  if (!res.ok || !file.id) throw new Error(`Drive wouldn't replace the package (${res.status}).`);
  return { id: file.id, url: file.webViewLink ?? `https://drive.google.com/file/d/${file.id}/view` };
}

/**
 * The PDF inside `folderId` that this deliverable is expecting, by name.
 *
 * Zarina: "can I paste folder path instead?" Hunting down one file link per
 * row every week is the tedious part, and the folder is the thing she already
 * has open. So the link box takes a folder too.
 *
 * Matched on the Exhibit S name the grid already shows beside the row - the
 * one its Copy button puts on the clipboard - so this is an exact lookup, not
 * a guess. With or without the .pdf, and case-insensitively, because Drive
 * keeps whatever the browser saved it as.
 *
 * Deliberately NOT "the only PDF in there" or "the newest one": a weekly
 * report folder has fifty, and picking the wrong week silently is worse than
 * saying so. A miss lists what is actually in the folder, which is usually
 * enough to spot the typo.
 */
export async function findPdfInFolder(
  folderId: string,
  wantedName: string,
): Promise<{ id: string; name: string }> {
  const token = await accessToken();
  const esc = (v: string) => v.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const base = `'${folderId}' in parents and trashed = false`;
  const names = [wantedName, `${wantedName}.pdf`];
  const q = `${base} and (${names.map((n) => `name = '${esc(n)}'`).join(" or ")})`;
  const hit = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType)&pageSize=5` +
      "&supportsAllDrives=true&includeItemsFromAllDrives=true",
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (hit.ok) {
    const body = (await hit.json()) as { files?: { id: string; name: string; mimeType: string }[] };
    const f = body.files?.[0];
    if (f) return { id: f.id, name: f.name };
  }

  // Drive's name filter is case-sensitive, so a near miss needs the listing
  // anyway. One extra call, only when the exact lookup found nothing.
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(base)}&fields=files(id,name,mimeType)&pageSize=200` +
      "&orderBy=name&supportsAllDrives=true&includeItemsFromAllDrives=true",
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!listRes.ok) throw new Error(`Phil's Drive can't read that folder (${listRes.status}).`);
  const all = ((await listRes.json()) as { files?: { id: string; name: string; mimeType: string }[] }).files ?? [];
  const pdfs = all.filter((f) => f.mimeType === "application/pdf" || /\.pdf$/i.test(f.name));
  const lower = wantedName.toLowerCase();
  const ci = pdfs.find((f) => {
    const n = f.name.toLowerCase();
    return n === lower || n === `${lower}.pdf`;
  });
  if (ci) return { id: ci.id, name: ci.name };

  if (!pdfs.length) throw new Error(`no PDF in that folder yet. Expected "${wantedName}.pdf".`);
  const shown = pdfs.slice(0, 6).map((f) => f.name).join(", ");
  throw new Error(
    `no file named "${wantedName}.pdf" in that folder. It holds: ${shown}${pdfs.length > 6 ? `, and ${pdfs.length - 6} more` : ""}.`,
  );
}

/**
 * The folder a Drive file sits in.
 *
 * Zarina: "The drive folder for submittal is different for each package."
 * One folder per project was the wrong shape. Each package belongs beside the
 * report it was built from, so the destination is read off the source rather
 * than configured anywhere. Returns null for a file at the root of My Drive,
 * or one whose parent Phil cannot see.
 */
export async function driveFileParent(fileId: string): Promise<string | null> {
  const token = await accessToken();
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=parents&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) return null;
  const body = (await res.json()) as { parents?: string[] };
  return body.parents?.[0] ?? null;
}
