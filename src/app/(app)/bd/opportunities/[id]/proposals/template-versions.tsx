"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Json } from "@/lib/database.types";
import type { ProposalTemplateVersion } from "@/lib/bd-template-versions";
import { saveReviewedTemplate } from "./template-actions";

type Props = {
  opportunityId: string;
  draftId: string;
  kind: "owner" | "company";
  versions: ProposalTemplateVersion[];
  selectVersion: (version: ProposalTemplateVersion | null) => void;
  selected: ProposalTemplateVersion | null;
  fingerprint: string | null;
  verified: boolean;
  prepare: () => Json;
};

export function TemplateVersions({
  opportunityId, draftId, kind, versions, selectVersion, selected, fingerprint, verified, prepare,
}: Props) {
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const router = useRouter();
  return (
    <div className="space-y-3 border-t pt-3 text-sm">
      {versions.length > 0 && <label className="block">
        Reviewed template revision
        <select className="mt-1 block w-full rounded border bg-background p-2" value={selected?.id ?? ""}
          onChange={event => selectVersion(versions.find(version => version.id === event.target.value) ?? null)}>
          <option value="">Choose a revision</option>
          {versions.map(version => <option key={version.id} value={version.id}>
            {version.template_name} / {version.revision}
          </option>)}
        </select>
      </label>}
      {selected && <div className="space-y-1">
        <a className="text-primary underline" href={selected.source_url} target="_blank" rel="noreferrer">Open reviewed source file</a>
        <p className="text-xs text-muted-foreground">{selected.review_note}</p>
        {fingerprint && fingerprint !== selected.file_sha256 && <p role="alert" className="text-destructive">
          The uploaded file differs from the selected template revision.
        </p>}
      </div>}
      <details>
        <summary className="cursor-pointer font-medium">Register a reviewed template revision</summary>
        <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={async event => {
          event.preventDefault();
          if (!fingerprint || !verified || pending) return;
          const fields = new FormData(event.currentTarget);
          setPending(true);
          setMessage("");
          try {
            const result = await saveReviewedTemplate({
              opportunityId, draftId, kind, fingerprint, mapping: prepare(),
              name: String(fields.get("name") ?? ""),
              revision: String(fields.get("revision") ?? ""),
              source: String(fields.get("source") ?? ""),
              note: String(fields.get("review") ?? ""),
            });
            if (result.error) setMessage(result.error);
            else {
              setMessage("Reviewed template revision saved.");
              router.refresh();
            }
          } catch (error) {
            setMessage(error instanceof Error ? error.message : "Unable to save this revision.");
          } finally {
            setPending(false);
          }
        }}>
          <label>Template name<input name="name" required maxLength={100}
            className="mt-1 block w-full rounded border bg-background p-2" /></label>
          <label>Revision<input name="revision" required maxLength={50}
            className="mt-1 block w-full rounded border bg-background p-2" /></label>
          <label>Source file URL<input name="source" type="url" required maxLength={1000}
            className="mt-1 block w-full rounded border bg-background p-2" /></label>
          <label>Review basis<input name="review" required maxLength={1500}
            className="mt-1 block w-full rounded border bg-background p-2" /></label>
          <button type="submit" disabled={!fingerprint || !verified || pending}
            className="justify-self-start rounded border px-3 py-2 disabled:opacity-50">Save template revision</button>
          {message && <p role="status">{message}</p>}
        </form>
      </details>
    </div>
  );
}
