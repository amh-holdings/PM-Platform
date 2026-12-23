"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { TAKEOFF_BUCKET, takeoffStoragePath } from "@/lib/takeoff";
import { uploadTakeoffFile } from "./actions";

export function TakeoffUploader({ opportunityId }: { opportunityId: string }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [isShapefile, setIsShapefile] = useState(false);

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

    const files = formData.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
    const prj = formData.get("prj");
    const dbf = formData.get("dbf");
    if (!files.length) { setBusy(false); setError("Choose a file."); return; }
    if (files.length > 1 && files.some((f) => f.name.toLowerCase().endsWith(".shp"))) {
      setBusy(false); setError("Upload shapefiles individually with their sidecars."); return;
    }
    // Every file is attempted. One bad file never stops the rest of the package.
    const notes: string[] = [];
    let done = 0, layers = 0, added = 0, updated = 0;
    for (let index = 0; index < files.length; index++) {
      const file = files[index];
      setNotice(`Uploading ${index + 1} of ${files.length}: ${file.name}`);
      try {
        const payload = new FormData();
        payload.set("opportunity_id", opportunityId);
        payload.set("storage_path", await store(file));
        payload.set("file_name", file.name);
        payload.set("file_size", String(file.size));
        if (index === 0 && prj instanceof File && prj.size > 0) payload.set("prj_path", await store(prj));
        if (index === 0 && dbf instanceof File && dbf.size > 0) payload.set("dbf_path", await store(dbf));
        const res = await uploadTakeoffFile(payload);
        if (!res.ok) { notes.push(`${file.name}: not uploaded. ${res.error}`); continue; }
        done++; layers += res.layers; added += res.added; updated += res.updated;
        notes.push(...res.warnings.map((w) => `${file.name}: ${w}`));
      } catch (err) {
        notes.push(`${file.name}: not uploaded. ${err instanceof Error ? err.message : "Upload failed."}`);
      }
    }
    const quantities = [layers && `${layers} quantity layer${layers === 1 ? "" : "s"} read`, added && `${added} new line${added === 1 ? "" : "s"}`, updated && `${updated} updated, overrides kept`].filter(Boolean).join(", ");
    setNotice(`${done} of ${files.length} file${files.length === 1 ? "" : "s"} uploaded.${quantities ? " " + quantities + "." : ""} Send them for review to sort them.`);
    if (!done) setError("No files were uploaded. See the notes below.");
    setWarnings(notes);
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

      <div className="flex flex-wrap items-end gap-3">
        <input
          id="file"
          name="file"
          type="file"
          required
          multiple={!isShapefile}
          accept=".kml,.kmz,.geojson,.json,.shp,.dxf,.pdf,.xlsx,.xlsm,.xls,.csv,.docx,.doc"
          onChange={(e) => setIsShapefile(e.target.files?.[0]?.name.toLowerCase().endsWith(".shp") ?? false)}
          className="block text-sm text-muted-foreground file:mr-3 file:h-9 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:text-sm file:font-medium hover:file:bg-accent"
        />
        <Button type="submit" size="sm" disabled={busy || pending}>
          {busy ? "Reading..." : "Upload"}
        </Button>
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
