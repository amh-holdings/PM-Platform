import "server-only";

import { mergeRules, type SizeRules } from "@/lib/takeoff-size";
import type { TakeoffClient } from "@/lib/takeoff-db";

export type RuleEdit = { by: string; at: string; was: number };

/**
 * The size rules in force: approved defaults plus any saved changes (0098). Before 0098
 * is applied the table is missing and the defaults stand.
 */
export async function loadSizeRules(db: TakeoffClient): Promise<{ rules: SizeRules; edits: Record<string, RuleEdit> }> {
  const { data } = await db.from("takeoff_size_rules").select("rules, edits").maybeSingle();
  return {
    rules: mergeRules(data?.rules),
    edits: (data?.edits ?? {}) as Record<string, RuleEdit>,
  };
}
