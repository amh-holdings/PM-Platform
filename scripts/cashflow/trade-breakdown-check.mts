// Does the by-trade cash flow tie to the project cash flow, to the cent, in
// every month? Read-only. Prints the tie for both views (direct cost, and
// with General Conditions allocated) and one trade's rows.
//
//   npx tsx scripts/cashflow/trade-breakdown-check.mts [projectId] [trade] [from] [to]
//   defaults: Sussex CSG 1, Electrical, 2026-12, 2027-11
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { buildProjection } from "@/lib/projection";
import {
  allocateGeneralConditions,
  checkTradeTie,
  tradeRows,
  type TradeBreakdown,
} from "@/lib/trade-breakdown";

const [pid = "39154377-bd1a-48ea-acdc-5d9b568863c9", trade = "Electrical", from = "2026-12", to = "2027-11"] =
  process.argv.slice(2);

const raw = readFileSync(".env.local", "utf8");
const env: Record<string, string> = {};
for (const l of raw.split("\n")) {
  const t = l.trim();
  if (!t || t.startsWith("#")) continue;
  const i = t.indexOf("=");
  env[t.slice(0, i)] = t.slice(i + 1);
}
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

// Same horizon the dashboard uses.
const res = await buildProjection(sb as never, pid, { monthsAhead: 18 });
const money = (x: number) => (Math.abs(x) < 0.005 ? "-" : (x < 0 ? "-$" : "$") + Math.abs(x).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

let failed = false;
for (const [label, b] of [
  ["Direct cost", res.byTrade],
  ["With GCs allocated", allocateGeneralConditions(res.byTrade)],
] as [string, TradeBreakdown][]) {
  const tie = checkTradeTie(b, res.rows);
  const ok = tie.maxDiff < 0.005;
  if (!ok) failed = true;
  console.log(
    `${label.padEnd(20)} ${b.trades.length} trades x ${res.rows.length} months: ${ok ? "TIES to the cent" : `OFF by ${tie.maxDiff.toFixed(4)} at ${tie.where}`}`,
  );
}

console.log("\nGC weights (share of contract):");
for (const w of res.byTrade.gcWeights) {
  console.log(`  ${w.trade.padEnd(14)} ${money(w.contractValue).padStart(15)}  ${(w.share * 100).toFixed(2)}%`);
}

for (const [label, b] of [
  ["DIRECT COST", res.byTrade],
  ["WITH GCs ALLOCATED", allocateGeneralConditions(res.byTrade)],
] as [string, TradeBreakdown][]) {
  const t = b.trades.find((x) => x.trade === trade);
  console.log(`\n${trade.toUpperCase()} - ${label}`);
  if (!t) {
    console.log("  (no rows)");
    continue;
  }
  console.log(
    "month   |      revenue |         cost |       margin |      cash in |     cash out |   cum cash | cum cost - cum billing",
  );
  for (const r of tradeRows(b.months, t.months)) {
    const m = r.month.slice(0, 7);
    if (m < from || m > to) continue;
    console.log(
      [
        m.padEnd(7),
        money(r.revenue).padStart(12),
        money(r.cost).padStart(12),
        money(r.margin).padStart(12),
        money(r.cashIn).padStart(12),
        money(r.cashOut).padStart(12),
        money(r.cumulativeCash).padStart(12),
        `${money(r.cumulativeCost - r.cumulativeRevenue).padStart(12)}${r.costAhead ? "  << cost ahead" : ""}`,
      ].join(" | "),
    );
  }
}

process.exit(failed ? 1 : 0);
