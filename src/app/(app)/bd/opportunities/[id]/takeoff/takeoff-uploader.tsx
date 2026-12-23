"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { TAKEOFF_BUCKET, takeoffStoragePath } from "@/lib/takeoff";
import { uploadTakeoffFile } from "./actions";

const ACCEPT = ".kml,.kmz,.geojson,.json,.shp,.dxf,.pdf,.xlsx,.xlsm,.xls,.csv,.docx,.doc";
// A folder can hold a shapefile, but its sidecars cannot be paired reliably from a folder
// walk, so shapefiles are left for the single-file picker.
const FOLDER_TYPES = /\.(kml|kmz|geojson|json|dxf|pdf|xlsx|xlsm|xls|csv|docx|doc)$/i;

type Picked = { file: File; path: string };

/** Keeps what the intake can read; names everything else so nothing is dropped silently. */
export function sortFolderFiles(picked: Picked[]): { keep: Picked[]; skipped: string[] } {
  const keep: Picked[] = [], skipped: string[] = [];
  for (const p of picked) {
    const base = p.path.split("/").pop() ?? p.path;
    if (base.startsWith(".") || base.startsWith("~$")) continue; // system and Office lock files
    if (p.file.size > 0 && FOLDER_TYPES.test(base)) keep.push(p);
    else skipped.push(p.path);
  }
  return { keep, skipped };
}

// Walks a dropped folder, subfolders included.
async function walkEntry(entry: FileSystemEntry, out: Picked[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
    out.push({ file, path: entry.fullPath.replace(/^\//, "") });
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    for (const child of batch) await walkEntry(child, out);
  }
}

export function TakeoffUploader({ opportunityId }: { opportunityId: string }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [isShapefile, setIsShapefile] = useState(false);
  const [folder, setFolder] = useState<{ name: string; keep: Picked[]; skipped: string[] } | null>(null);
  const [dragging, setDragging] = useState(false);
  const folderRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Not in React's attribute types; every current browser supports it.
    folderRef.current?.setAttribute("webkitdirectory", "");
    folderRef.current?.setAttribute("directory", "");
  }, []);

  function chooseFolder(picked: Picked[]) {
    if (!picked.length) { setFolder(null); return; }
    const name = picked[0].path.split("/")[0] || "Folder";
    setFolder({ name, ...sortFolderFiles(picked) });
    setIsShapefile(false);
    setError(null);
    setNotice(null);
    setWarnings([]);
  }

  async function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const entries = Array.from(e.dataTransfer.items).map((i) => i.webkitGetAsEntry()).filter((x): x is FileSystemEntry => !!x);
    const picked: Picked[] = [];
    try {
      for (const entry of entries) await walkEntry(entry, picked);
    } catch {
      setError("Could not read the dropped folder. Use Choose folder instead.");
      return;
    }
    chooseFolder(picked);
  }

  // Files go straight from the browser into the private bucket; the server action gets
  // only their paths. Vercel refuses request bodies over 4.5 MB and a civil DXF is often
  // bigger, so the file must never ride along in the action itself.
  async function store(file: File): Promise<string> {
    const path = takeoffStoragePath(opportunityId, crypto.randomUUID(), file.name);
    const { error } = await createClient()
      .storage.from(TAKEOFF_BUCKET)
      .upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false });
    if (error) throw new Error(`Could not upload ${file.name}: ${error.message}`);
    return path;
  }

  async function onSubmit(formData: FormData) {
    setBusy(true);
    setError(null);
    setNotice(null);
    setWarnings([]);

    // A folder upload keeps each file's folder path in its name, which the review reads.
    const items: Picked[] = folder
      ? folder.keep.map((p) => ({ file: p.file, path: p.path.length > 200 ? p.path.slice(-200) : p.path }))
      : formData.getAll("file").filter((f): f is File => f instanceof File && f.size > 0).map((f) => ({ file: f, path: f.name }));
    const files = items.map((i) => i.file);
    const prj = folder ? null : formData.get("prj");
    const dbf = folder ? null : formData.get("dbf");
    if (!files.length) { setBusy(false); setError(folder ? "That folder has no files the intake can read." : "Choose a file or a folder."); return; }
    if (files.length > 1 && files.some((f) => f.name.toLowerCase().endsWith(".shp"))) {
      setBusy(false); setError("Upload shapefiles individually with their sidecars."); return;
    }
    // Every file is attempted. One bad file never stops the rest of the package.
    const notes: string[] = [];
    let done = 0, dupes = 0, layers = 0, added = 0, updated = 0;
    for (let index = 0; index < files.length; index++) {
      const { file, path } = items[index];
      setNotice(`Uploading ${index + 1} of ${files.length}: ${path}`);
      try {
        const payload = new FormData();
        payload.set("opportunity_id", opportunityId);
        payload.set("storage_path", await store(file));
        payload.set("file_name", path);
        payload.set("file_size", String(file.size));
        if (index === 0 && prj instanceof File && prj.size > 0) payload.set("prj_path", await store(prj));
        if (index === 0 && dbf instanceof File && dbf.size > 0) payload.set("dbf_path", await store(dbf));
        const res = await uploadTakeoffFile(payload);
        if (!res.ok) { notes.push(`${path}: not uploaded. ${res.error}`); continue; }
        if (res.duplicateOf) { dupes++; continue; }
        done++; layers += res.layers; added += res.added; updated += res.updated;
        notes.push(...res.warnings.map((w) => `${path}: ${w}`));
      } catch (err) {
        notes.push(`${path}: not uploaded. ${err instanceof Error ? err.message : "Upload failed."}`);
      }
    }
    const quantities = [layers && `${layers} quantity layer${layers === 1 ? "" : "s"} read`, added && `${added} new line${added === 1 ? "" : "s"}`, updated && `${updated} updated, overrides kept`].filter(Boolean).join(", ");
    const already = dupes ? ` ${dupes} already on this bid, not added again.` : "";
    setNotice(`${done} of ${files.length} file${files.length === 1 ? "" : "s"} uploaded.${already}${quantities ? " " + quantities + "." : ""}${done ? " Send them for review to sort them." : ""}`);
    if (!done && !dupes) setError("No files were uploaded. See the notes below.");
    if (folder?.skipped.length) notes.push(skippedNote(folder.skipped));
    setWarnings(notes);
    setFolder(null);
    setBusy(false);
    formRef.current?.reset();
    setIsShapefile(false);
    startTransition(() => router.refresh());
  }

  return (
    <form ref={formRef} action={onSubmit} className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Site files (KML, KMZ, GeoJSON, shapefile), CAD (DXF; in AutoCAD, Save As DXF for a DWG), a PDF plan set, or a
        quantity spreadsheet, including a filled-in AHC bid sheet, plus Word documents. Select the whole RFP package at once. Only supported geometry and printed quantities are extracted; review revisions and overrides before refreshing pricing.
      </p>

      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`rounded-md border-2 border-dashed p-4 ${dragging ? "border-primary bg-accent" : "border-input"}`}
      >
        <p className="text-sm font-medium">Drop the RFP folder here, or choose it below</p>
        <p className="mt-0.5 text-xs text-muted-foreground">Every file inside is uploaded, subfolders included. Files the intake cannot read are listed, not lost.</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="inline-flex h-9 cursor-pointer items-center rounded-md border border-input bg-background px-3 text-sm font-medium hover:bg-accent">
            Choose folder
            <input
              ref={folderRef}
              type="file"
              multiple
              className="sr-only"
              onChange={(e) => chooseFolder(Array.from(e.target.files ?? []).map((f) => ({ file: f, path: f.webkitRelativePath || f.name })))}
            />
          </label>
          <span className="text-xs text-muted-foreground">or files:</span>
          <input
            id="file"
            name="file"
            type="file"
            required={!folder}
            multiple={!isShapefile}
            accept={ACCEPT}
            onChange={(e) => { setFolder(null); setIsShapefile(e.target.files?.[0]?.name.toLowerCase().endsWith(".shp") ?? false); }}
            className="block text-sm text-muted-foreground file:mr-3 file:h-9 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:text-sm file:font-medium hover:file:bg-accent"
          />
          <Button type="submit" size="sm" disabled={busy || pending}>
            {busy ? "Reading..." : folder ? `Upload ${folder.keep.length} file${folder.keep.length === 1 ? "" : "s"}` : "Upload"}
          </Button>
        </div>
        {folder && !busy && (
          <p className="mt-2 text-sm">
            Folder <span className="font-medium">{folder.name}</span>: {folder.keep.length} file{folder.keep.length === 1 ? "" : "s"} ready
            {folder.skipped.length ? `, ${folder.skipped.length} skipped (type the intake cannot read)` : ""}.{" "}
            <button type="button" className="text-xs underline" onClick={() => { setFolder(null); if (folderRef.current) folderRef.current.value = ""; }}>Clear</button>
          </p>
        )}
      </div>

      {isShapefile && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950">
          <p className="text-sm font-medium text-amber-900 dark:text-amber-200">Add the sidecar files</p>
          <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">
            A .shp on its own has no coordinate system. Without the .prj the site lands in the wrong place,
            silently.
          </p>
          <div className="mt-2 flex flex-wrap gap-4">
            <label className="text-xs font-medium text-amber-900 dark:text-amber-200">
              .prj (coordinate system)
              <input name="prj" type="file" accept=".prj" className="mt-1 block text-xs" />
            </label>
            <label className="text-xs font-medium text-amber-900 dark:text-amber-200">
              .dbf (attributes, optional)
              <input name="dbf" type="file" accept=".dbf" className="mt-1 block text-xs" />
            </label>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
          {notice}
        </p>
      )}
      {warnings.map((w, i) => (
        <p key={i} className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          {w}
        </p>
      ))}
    </form>
  );
}

function skippedNote(skipped: string[]): string {
  const shown = skipped.slice(0, 15).join(", ");
  const more = skipped.length > 15 ? ` and ${skipped.length - 15} more` : "";
  return `Skipped ${skipped.length} file${skipped.length === 1 ? "" : "s"} the intake cannot read (DWG, images, shapefiles and similar; upload a shapefile on its own with its .prj): ${shown}${more}.`;
}
