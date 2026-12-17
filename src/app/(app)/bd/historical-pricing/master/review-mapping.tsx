import { ActionForm } from "../../_components/action-form";
import { Card, Field } from "../../_components/fields";
import { Input } from "@/components/ui/input";
import { CATALOG } from "@/lib/bid-sheet";
import { SCALE_BASES } from "@/lib/bd-benchmarks";
import type { archivedBidLine } from "@/lib/bd-master-history";
import { formatCurrency } from "@/lib/format";
import { mapArchivedBid } from "../master-actions";

type Props = {
  archiveId: string;
  row: string;
  line: ReturnType<typeof archivedBidLine>;
  mapped: boolean;
};

export function ReviewMapping({ archiveId, row, line, mapped }: Props) {
  const evidenceFields = [
    { key: "source_url", label: "Original quote URL" },
    { key: "wage_evidence", label: "Wage classification evidence URL" },
    { key: "scope_evidence", label: "Scope mapping evidence URL" },
    { key: "scale_evidence", label: "Scaling basis and quantity evidence URL" },
  ];
  return (
    <Card title="Review an archived bid line">
      <form className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="archive" value={archiveId} />
        <Field label="Bid Lines worksheet row" htmlFor="worksheet-row" required>
          <Input id="worksheet-row" name="row" type="number" min="2" defaultValue={row} required />
        </Field>
        <button className="rounded border px-3 py-2 text-sm">Open source row</button>
      </form>
      {!line && row && <p role="alert" className="mt-3 text-sm text-destructive">A valid bid line was not found at that row.</p>}
      {line && (
        <div className="mt-4 space-y-4">
          <div className="rounded-md border bg-muted/30 p-3 text-sm">
            <p className="font-medium">{line.state} / {line.project} / {line.code} {line.scope}</p>
            <p>{line.firm} · {formatCurrency(line.amount)} · {line.bidDate}</p>
            <p>Source in workbook {line.source || "unverified"}</p>
            <p>Wage basis {line.wage || "unverified"} · MWdc {line.mwDc ?? "unverified"} · MWac {line.mwAc ?? "unverified"}</p>
            <p>Original selection {line.originalEligibility === "Yes" ? "in statistics" : "reference only"}</p>
          </div>
          {mapped ? <p className="text-sm">This source row already has a reviewed library observation.</p> : (
            <ActionForm action={mapArchivedBid.bind(null, archiveId, line.row)} submitLabel="Save reviewed rate mapping">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Current estimate code" htmlFor="mapped-code" required>
                  <select id="mapped-code" name="line_code" required className="w-full rounded border bg-background p-2 text-sm">
                    <option value="">Choose verified code</option>
                    {CATALOG.map(item => <option key={item.code} value={item.code}>{item.code} / {item.name}</option>)}
                  </select>
                </Field>
                <Field label="Verified scope" htmlFor="mapped-scope" required>
                  <Input id="mapped-scope" name="mapped_scope" required />
                </Field>
                <Field label="Verified wage basis" htmlFor="mapped-wage" required>
                  <Input id="mapped-wage" name="wage_basis" required />
                </Field>
                <Field label="Verified scale basis" htmlFor="mapped-scale" required>
                  <select id="mapped-scale" name="scale_basis" required className="w-full rounded border bg-background p-2 text-sm">
                    <option value="">Choose verified basis</option>
                    {SCALE_BASES.map(scale => <option key={scale.value} value={scale.value}>{scale.label}</option>)}
                  </select>
                </Field>
                <Field label="Verified source quantity" htmlFor="mapped-quantity" required>
                  <Input id="mapped-quantity" name="scale_quantity" type="number" min="0.0001" step="0.0001" required />
                </Field>
                {evidenceFields.map(field => <Field key={field.key} label={field.label} htmlFor={field.key} required>
                  <Input id={field.key} name={field.key} type="url" maxLength={1000} required />
                </Field>)}
              </div>
              {line.originalEligibility === "Yes" && <label className="flex gap-2 text-sm">
                <input type="checkbox" name="in_stats" /> Approve this source line for matching benchmarks.
              </label>}
              <label className="flex gap-2 text-sm">
                <input type="checkbox" name="confirm_mapping" required /> I verified the source and its wage, scope and scale mapping.
              </label>
            </ActionForm>
          )}
        </div>
      )}
    </Card>
  );
}
