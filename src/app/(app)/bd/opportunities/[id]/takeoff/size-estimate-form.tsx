"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { DEFAULT_SIZE_RULES, NOT_SIZED, RULE_META, type SizeRules } from "@/lib/takeoff-size";
import { estimateTakeoffFromSize, saveSizeRules } from "./actions";

type RuleEdit = { by: string; at: string; was: number };

const input =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function SizeEstimateForm({
  opportunityId,
  mwDc,
  rules,
  edits,
  canEditRules,
}: {
  opportunityId: string;
  mwDc: number | null;
  rules: SizeRules;
  edits: Record<string, RuleEdit>;
  canEditRules: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rulesBusy, setRulesBusy] = useState(false);
  const [rulesMsg, setRulesMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function onSaveRules(formData: FormData) {
    setRulesBusy(true);
    setRulesMsg(null);
    const result = await saveSizeRules(formData);
    setRulesBusy(false);
    if (!result.ok) {
      setRulesMsg({ ok: false, text: result.error });
      return;
    }
    setRulesMsg({
      ok: true,
      text: result.changed
        ? `Saved ${result.changed} rule${result.changed === 1 ? "" : "s"}. Estimate again on a bid to use them; lines already estimated keep their numbers until you do.`
        : "Nothing changed.",
    });
    startTransition(() => router.refresh());
  }

  async function onSubmit(formData: FormData) {
    setBusy(true);
    setError(null);
    setNotice(null);
    formData.set("opportunity_id", opportunityId);
    const result = await estimateTakeoffFromSize(formData);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const parts = [];
    if (result.added) parts.push(`${result.added} line${result.added === 1 ? "" : "s"} added`);
    if (result.updated) parts.push(`${result.updated} updated`);
    if (result.skipped.length) parts.push(`kept the measured ${result.skipped.join(", ").toLowerCase()}`);
    setNotice(`${parts.join("; ") || "Nothing changed"}.`);
    startTransition(() => router.refresh());
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        For a bid with a size and no drawing yet. Each line is marked &ldquo;From size&rdquo; and is replaced as soon
        as a site file measures the same scope. Clearing, tree protection, basins, screening and demolition depend on
        the site, so they are never guessed.
      </p>

      <form action={onSubmit} className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6 lg:items-end">
        <label className="space-y-1 text-sm font-medium">
          MW DC <span className="text-destructive">*</span>
          <input name="mw_dc" required inputMode="decimal" defaultValue={mwDc ?? ""} className={input} />
        </label>
        <label className="space-y-1 text-sm font-medium">
          MW AC
          <input name="mw_ac" inputMode="decimal" placeholder="DC / 1.25" className={input} />
        </label>
        <label className="space-y-1 text-sm font-medium">
          Racking
          <select name="racking" defaultValue="tracker" className={input}>
            <option value="tracker">Single-axis tracker</option>
            <option value="fixed">Fixed tilt</option>
          </select>
        </label>
        <label className="space-y-1 text-sm font-medium">
          Fenced AC
          <input name="fenced_acres" inputMode="decimal" placeholder="if known" className={input} />
        </label>
        <label className="space-y-1 text-sm font-medium">
          Disturbed AC
          <input name="disturbed_acres" inputMode="decimal" placeholder="if known" className={input} />
        </label>
        <Button type="submit" size="sm" disabled={busy || pending}>
          {busy ? "Estimating..." : "Estimate"}
        </Button>
      </form>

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

      <details className="text-sm">
        <summary className="cursor-pointer font-medium">The rules behind these numbers</summary>
        <form action={onSaveRules} className="mt-2">
          <table className="w-full">
            <tbody>
              {(Object.keys(DEFAULT_SIZE_RULES) as (keyof SizeRules)[]).map((k) => {
                const edit = edits[k];
                return (
                  <tr key={k} className="border-t align-top">
                    <td className="py-1.5 pr-3">{RULE_META[k].label}</td>
                    <td className="whitespace-nowrap py-1.5 pr-3 text-right tabular-nums">
                      {canEditRules ? (
                        <input
                          name={k}
                          defaultValue={rules[k]}
                          inputMode="decimal"
                          aria-label={RULE_META[k].label}
                          className="h-8 w-20 rounded border border-input bg-background px-2 text-right text-sm tabular-nums"
                        />
                      ) : (
                        rules[k]
                      )}{" "}
                      {RULE_META[k].unit}
                    </td>
                    <td className="py-1.5 text-xs text-muted-foreground">
                      {edit ? (
                        <>
                          Changed by {edit.by} on {new Date(edit.at).toLocaleDateString("en-US")} (was {edit.was}).
                          Approved default {DEFAULT_SIZE_RULES[k]}: {RULE_META[k].source}
                        </>
                      ) : (
                        RULE_META[k].source
                      )}
                    </td>
                  </tr>
                );
              })}
              {Object.entries(NOT_SIZED).map(([code, why]) => (
                <tr key={code} className="border-t align-top">
                  <td className="py-1.5 pr-3 text-muted-foreground">Not estimated</td>
                  <td className="py-1.5 pr-3" />
                  <td className="py-1.5 text-xs text-muted-foreground">{why}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {canEditRules && (
            <div className="mt-3 flex items-center gap-3">
              <Button type="submit" size="sm" variant="outline" disabled={rulesBusy}>
                {rulesBusy ? "Saving..." : "Save rules"}
              </Button>
              <span className="text-xs text-muted-foreground">Applies to every bid&apos;s next size estimate.</span>
            </div>
          )}
          {rulesMsg && (
            <p
              role={rulesMsg.ok ? undefined : "alert"}
              className={
                rulesMsg.ok
                  ? "mt-2 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
                  : "mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200"
              }
            >
              {rulesMsg.text}
            </p>
          )}
        </form>
      </details>
    </div>
  );
}
