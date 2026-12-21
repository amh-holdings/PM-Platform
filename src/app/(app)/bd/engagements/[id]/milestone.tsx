import {MILESTONE_STATES,type ServiceMilestone} from "@/lib/service-engagements";
import {ActionForm} from "../../_components/action-form";
import {updateEngagementMilestone} from "../actions";

const input = "mt-1 block w-full rounded-md border bg-background p-2 text-sm";
export function Milestone({ row }: { row: ServiceMilestone }) {
  return (
    <details className="rounded-md border p-3 text-sm">
      <summary className="cursor-pointer">
        <strong>{row.label}</strong>
        <span className="ml-2 text-muted-foreground">{MILESTONE_STATES[row.status]}{row.due_on && " / " + row.due_on}</span>
      </summary>
      {row.status === "verified" ? (
        <div className="space-y-1 pt-3">
          <p>{row.assigned_to} / {row.verified_at?.slice(0, 10)}</p>
          {row.evidence_url && <a className="text-primary underline" href={row.evidence_url}>Review evidence</a>}
          {row.note && <p>{row.note}</p>}
        </div>
      ) : (
        <div className="pt-3">
          <ActionForm action={updateEngagementMilestone.bind(null, row.engagement_id, row.milestone_key)} submitLabel="Save milestone">
            <div className="grid gap-3 sm:grid-cols-2">
              <label>Status<select name="status" className={input} defaultValue={row.status}>
                {Object.entries(MILESTONE_STATES).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
              </select></label>
              <label>Responsible party<input name="assigned_to" className={input} defaultValue={row.assigned_to ?? ""} maxLength={150} /></label>
              <label>Due date<input name="due_on" type="date" className={input} defaultValue={row.due_on ?? ""} /></label>
              <label>Evidence URL<input name="evidence_url" type="url" className={input} defaultValue={row.evidence_url ?? ""} maxLength={1000} /></label>
            </div>
            <label>Milestone note<textarea name="note" className={input} defaultValue={row.note ?? ""} maxLength={2000} /></label>
          </ActionForm>
        </div>
      )}
    </details>
  );
}
