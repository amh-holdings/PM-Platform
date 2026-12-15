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
    const file = files[0];
    const prj = formData.get("prj");
    const dbf = formData.get("dbf");
    const payload = new FormData();
    payload.set("opportunity_id", opportunityId);
    try {
      if (!(file instanceof File) || file.size === 0) throw new Error("Choose a file.");
      if(files.length>1&&files.some(f=>f.name.toLowerCase().endsWith(".shp")))throw new Error("Upload shapefiles individually with their sidecars.");
      payload.set("storage_path", await store(file));
      payload.set("file_name", file.name);
      payload.set("file_size", String(file.size));
      if (prj instanceof File && prj.size > 0) payload.set("prj_path", await store(prj));
      if (dbf instanceof File && dbf.size > 0) payload.set("dbf_path", await store(dbf));
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "Upload failed.");
      return;
    }

    const result = await uploadTakeoffFile(payload);
    if (!result.ok) {
      setError(result.error);
      setBusy(false);
      return;
    }
    const parts = [`Read ${result.layers} layer${result.layers === 1 ? "" : "s"}.`];
    if (result.added) parts.push(`${result.added} new line${result.added === 1 ? "" : "s"}.`);
    if (result.updated) parts.push(`${result.updated} updated from the revised file; overrides kept.`);
    const notes=[...result.warnings];
    let done=1;
    for(const extra of files.slice(1)){
      try{const next=new FormData();next.set("opportunity_id",opportunityId);next.set("storage_path",await store(extra));next.set("file_name",extra.name);next.set("file_size",String(extra.size));const res=await uploadTakeoffFile(next);if(!res.ok){notes.push(extra.name+": "+res.error);continue;}done++;notes.push(...res.warnings.map(w=>extra.name+": "+w));}catch(e){notes.push(extra.name+": "+(e instanceof Error?e.message:"Upload failed"));}
    }
    setNotice(parts.join(" ")+" "+done+" of "+files.length+" files processed. Review all extraction notes and quantities.");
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
        quantity spreadsheet, including a filled-in AHC bid sheet. Upload multiple plan or quantity files together. Only supported geometry and printed quantities are extracted; review revisions and overrides before refreshing pricing.
      </p>

      <div className="flex flex-wrap items-end gap-3">
        <input
          id="file"
          name="file"
          type="file"
          required
          multiple={!isShapefile}
          accept=".kml,.kmz,.geojson,.json,.shp,.dxf,.pdf,.xlsx,.xlsm,.xls,.csv"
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
