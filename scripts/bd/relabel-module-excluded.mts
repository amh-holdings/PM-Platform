/**
 * One-shot (2026-12-11): bids whose module material is priced at $0 were
 * imported as EPC-furnished. Modules are supplied by the owner on those jobs,
 * so the price is not comparable with a full EPC price. Relabel them Partial,
 * which keeps them out of the EPC-furnished $/W on the dashboard.
 *
 * A bid qualifies when one of its cost lines is module MATERIAL (not install)
 * with amount 0. Only EPC-furnished bids move. Safe to re-run.
 *
 *   npx tsx --env-file=.env.local scripts/bd/relabel-module-excluded.mts           # dry run
 *   npx tsx --env-file=.env.local scripts/bd/relabel-module-excluded.mts --apply
 */

import { createClient } from "@supabase/supabase-js";

const APPLY = process.argv.includes("--apply");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});

export function isModuleMaterial(label: string): boolean {
  const l = label.toLowerCase();
  return /\bmodules?\b/.test(l) && !/install|tax/.test(l);
}

const { data: lines, error } = await db.from("bd_bid_cost_lines").select("bid_id, label, amount");
if (error) throw error;
const zeroModules = new Set(
  (lines ?? []).filter((l) => isModuleMaterial(l.label) && Number(l.amount) === 0).map((l) => l.bid_id),
);

const { data: bids, error: bErr } = await db
  .from("bd_bids")
  .select("id, equipment_basis, opportunity:bd_opportunities(name)")
  .in("id", Array.from(zeroModules));
if (bErr) throw bErr;

const targets = (bids ?? []).filter((b) => b.equipment_basis === "epc_furnished");
for (const b of targets) {
  const name = (b.opportunity as unknown as { name: string } | null)?.name ?? b.id;
  console.log(`${APPLY ? "Relabel" : "Would relabel"}: ${name} (epc_furnished -> partial)`);
}
console.log(`${targets.length} bid(s).`);

if (APPLY && targets.length) {
  const { error: uErr } = await db
    .from("bd_bids")
    .update({ equipment_basis: "partial" })
    .in("id", targets.map((b) => b.id));
  if (uErr) throw uErr;
  console.log("Done.");
}
