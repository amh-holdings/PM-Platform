/**
 * Which submittal a week's progress report belongs to - known-answer tests.
 *
 * Zarina: "when we export to pdf the weekly progress report, the cover will
 * automatically appear to the report with the right information and Sus
 * number."
 *
 * "Automatically" is the risk. Printing the WRONG SUS number on a cover that
 * goes to Dimension is worse than printing none, so the window is tight and
 * the misses are deliberate.
 *
 * Run: npx tsx scripts/deliverables/run-weekly-cover-tests.ts
 */
import { WEEK_MATCH_DAYS, pickSubmittalForWeek } from "../../src/lib/submittal-cover-data";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, got?: unknown) {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failures.push(name); console.log(`  FAIL  ${name}${got === undefined ? "" : `  got ${JSON.stringify(got)}`}`); }
}
const pick = (week: string, rows: [string, string][]) =>
  pickSubmittalForWeek(week, rows.map(([versionDate, submittalId]) => ({ versionDate, submittalId })))?.submittalId ?? null;

// The two real Sussex weeks, from the live rows on 2026-12-02.
const SUSSEX: [string, string][] = [["2026-11-24", "SUS-0001"], ["2026-11-30", "SUS-0002"]];

console.log("\n=== the real Sussex weeks land on the right submittal ===");
check("week ending 11/22 -> SUS-0001 (filed 11/24)", pick("2026-11-22", SUSSEX) === "SUS-0001", pick("2026-11-22", SUSSEX));
check("week ending 11/29 -> SUS-0002 (filed 11/30)", pick("2026-11-29", SUSSEX) === "SUS-0002", pick("2026-11-29", SUSSEX));

console.log("\n=== a week with nothing filed prints no cover, not the wrong one ===");
check("week ending 12/06, nothing filed yet", pick("2026-12-06", SUSSEX) === null, pick("2026-12-06", SUSSEX));
check("a week before anything existed", pick("2026-10-04", SUSSEX) === null);
check("no candidates at all", pick("2026-11-22", []) === null);

console.log("\n=== the window ===");
check(`same day counts`, pick("2026-11-24", [["2026-11-24", "A"]]) === "A");
check(`+${WEEK_MATCH_DAYS} days counts`, pick("2026-11-22", [["2026-11-28", "A"]]) === "A");
check(`+${WEEK_MATCH_DAYS + 1} days does not`, pick("2026-11-22", [["2026-11-29", "A"]]) === null);
check("a document dated BEFORE the week ends is not that week's", pick("2026-11-22", [["2026-11-21", "A"]]) === null);
check("next week's report is never picked up", pick("2026-11-22", [["2026-11-30", "A"]]) === null);

console.log("\n=== two in the window: the earlier one, deterministically ===");
check("earliest wins", pick("2026-11-22", [["2026-11-26", "LATER"], ["2026-11-23", "EARLIER"]]) === "EARLIER");
check("order of the input does not matter", pick("2026-11-22", [["2026-11-23", "EARLIER"], ["2026-11-26", "LATER"]]) === "EARLIER");

console.log("\n=== junk dates are ignored rather than guessed at ===");
check("unreadable version date", pick("2026-11-22", [["not a date", "A"]]) === null);
check("unreadable week", pick("rubbish", SUSSEX) === null);
check("empty version date", pick("2026-11-22", [["", "A"]]) === null);
check("a good row still wins beside a junk one", pick("2026-11-22", [["", "BAD"], ["2026-11-24", "GOOD"]]) === "GOOD");
check("a timestamp is read as its date", pick("2026-11-22", [["2026-11-24T18:00:00Z", "A"]]) === "A");

console.log("\n=== every week of a year matches only its own filing ===");
let wrong = 0;
const DAY = 86_400_000;
const start = Date.parse("2026-01-04T00:00:00Z"); // a Sunday
const weeks: [string, string][] = [];
for (let i = 0; i < 52; i++) {
  const wk = new Date(start + i * 7 * DAY).toISOString().slice(0, 10);
  const filed = new Date(start + i * 7 * DAY + 2 * DAY).toISOString().slice(0, 10);
  weeks.push([filed, `S${i}`]);
}
for (let i = 0; i < 52; i++) {
  const wk = new Date(start + i * 7 * DAY).toISOString().slice(0, 10);
  if (pick(wk, weeks) !== `S${i}`) wrong++;
}
check("52 weeks, each to its own submittal", wrong === 0, wrong);

console.log("\n" + "=".repeat(60));
console.log(`${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  - ${f}`);
console.log("=".repeat(60));
process.exit(failures.length > 0 ? 1 : 0);
