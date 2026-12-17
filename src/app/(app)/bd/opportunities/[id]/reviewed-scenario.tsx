"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { ScenarioApplication } from "@/lib/bd-scenarios";
import { formatCurrency } from "@/lib/format";
import { applyReviewedScenario } from "./reviewed-scenario-actions";

type Props = {
  opportunity: string;
  fingerprint: string;
  margin: number;
  contingency: number;
  weeks: number;
  escalation: number;
  changedSchedule: boolean;
  changedEscalation: boolean;
  canApply: boolean;
  history: ScenarioApplication[];
};

export function ReviewedScenario({
  opportunity, fingerprint, margin, contingency, weeks, escalation,
  changedSchedule, changedEscalation, canApply, history,
}: Props) {
  const router = useRouter();
  const request = useRef<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  return (
    <div className="mt-5 space-y-3 border-t pt-4">
      <form className="space-y-3" onSubmit={async event => {
        event.preventDefault();
        if (pending || saved || !canApply) return;
        const form = new FormData(event.currentTarget);
        request.current ??= crypto.randomUUID();
        setPending(true);
        setError("");
        try {
          const result = await applyReviewedScenario({
            opportunity, fingerprint, request: request.current, margin, contingency, weeks, escalation,
            note: String(form.get("review-note") ?? ""),
            scheduleSource: String(form.get("schedule-source") ?? ""),
            escalationSource: String(form.get("escalation-source") ?? ""),
          });
          if (result.error) {
            setError(result.error);
            return;
          }
          setSaved(true);
          router.refresh();
        } catch {
          setError("Could not confirm the update. Retry to check this same review.");
        } finally {
          setPending(false);
        }
      }}>
        <h3 className="text-sm font-semibold">Approve and apply to working estimate</h3>
        <p className="text-xs text-muted-foreground">Application records the reviewer and updates the working assumptions. Proposal approval and submission are separate steps.</p>
        <label className="block text-sm">Review basis
          <textarea name="review-note" className="mt-1 block w-full rounded border bg-background p-2"
            rows={2} maxLength={2000} required disabled={pending || saved} />
        </label>
        {changedSchedule && <label className="block text-sm">Reviewed schedule source URL
          <input type="url" name="schedule-source" className="mt-1 block w-full rounded border bg-background p-2"
            maxLength={1000} required disabled={pending || saved} />
        </label>}
        {changedEscalation && <label className="block text-sm">Reviewed escalation calculation URL
          <input type="url" name="escalation-source" className="mt-1 block w-full rounded border bg-background p-2"
            maxLength={1000} required disabled={pending || saved} />
        </label>}
        <label className="flex gap-2 text-sm">
          <input type="checkbox" required disabled={pending || saved} />
          I reviewed the pricing basis, assumptions and resulting price.
        </label>
        <button type="submit" disabled={!canApply || pending || saved}
          className="rounded bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
          {pending ? "Applying…" : saved ? "Applied" : "Approve and apply scenario"}
        </button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {saved && <p role="status" className="text-sm">Scenario applied to the working estimate.</p>}
      </form>
      {history.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">Recent scenario applications</summary>
          <ul className="space-y-2 pt-2 text-sm">
            {history.map(application => {
              const inputs = application.applied_inputs as {
                profit_pct: number; contingency_pct: number; construction_weeks: number; risk_escalation: number;
              };
              return (
                <li key={application.id} className="space-y-1 rounded border p-2">
                  <p className="text-xs text-muted-foreground">{application.reviewed_at.slice(0, 10)}</p>
                  <p>{application.review_note}</p>
                  <p className="text-xs">
                    {inputs.profit_pct}% margin · {inputs.contingency_pct}% contingency · {inputs.construction_weeks} weeks · {formatCurrency(inputs.risk_escalation)} escalation
                  </p>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {application.schedule_source && <a className="underline" href={application.schedule_source}>Schedule basis</a>}
                    {application.escalation_source && <a className="underline" href={application.escalation_source}>Escalation basis</a>}
                  </div>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}
