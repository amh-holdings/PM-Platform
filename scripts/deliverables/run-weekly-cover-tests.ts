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
import { WEEK_MATCH_DAYS, isWeeklyReportKey, pickSubmittalForWeek } from "../../src/lib/submittal-cover-data";
import { EXHIBIT_S } from "../../src/lib/exhibit-s";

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

console.log("\n=== the live Sussex weeks, including the one with no cover ===");
// Zarina, 2026-12-07, printing week ending 12/06: "I dont see the cover page
// to weekly progress report generated." Correct, and these are the rows that
// say why: only 11/24 and 11/30 are filed, so 12/06 has nothing in its window.
const LIVE: [string, string][] = [["2026-11-24", "SUS-0001"], ["2026-11-30", "SUS-0002"]];
check("week ending 12/06 has no cover, and that is right", pick("2026-12-06", LIVE) === null, pick("2026-12-06", LIVE));
check("the two weeks that DO have one still do",
  pick("2026-11-22", LIVE) === "SUS-0001" && pick("2026-11-29", LIVE) === "SUS-0002");
check("filing a 12/07 report fixes 12/06",
  pick("2026-12-06", [...LIVE, ["2026-12-07", "SUS-0003"]]) === "SUS-0003");
check("...without disturbing the earlier weeks",
  pick("2026-11-29", [...LIVE, ["2026-12-07", "SUS-0003"]]) === "SUS-0002");

console.log("\n=== a week with nothing filed prints no cover, not the wrong one ===");
check("week ending 12/06, nothing filed yet", pick("2026-12-06", SUSSEX) === null, pick("2026-12-06", SUSSEX));
check("a week before anything existed", pick("2026-10-04", SUSSEX) === null);
check("no candidates at all", pick("2026-11-22", []) === null);

console.log("\n=== the number series is not consecutive, and nothing assumes it is ===");
// Zarina: "If I submitted a cut sheet as submittal, it will generate as
// Sus-003, then the next submittal will be sus-004 regardless what phase or
// section. So then the next week report will be Sus-005."
// submittal_no is one running series per project across every kind of
// submittal, so weekly reports land on whatever numbers are left over. The
// match is by date; the number is read off whatever submittal that finds.
const GAPPY: [string, string][] = [
  ["2026-11-24", "SUS-0001"], // week ending 11/22
  ["2026-11-30", "SUS-0002"], // week ending 11/29
  // SUS-0003 and SUS-0004 went out in between as cut sheets - not weekly
  // reports, so they are not candidates at all.
  ["2026-12-07", "SUS-0005"], // week ending 12/06
  ["2026-12-14", "SUS-0009"], // week ending 12/13, four more in between
];
check("week 11/22 -> SUS-0001", pick("2026-11-22", GAPPY) === "SUS-0001");
check("week 11/29 -> SUS-0002", pick("2026-11-29", GAPPY) === "SUS-0002");
check("week 12/06 -> SUS-0005, not 0003", pick("2026-12-06", GAPPY) === "SUS-0005", pick("2026-12-06", GAPPY));
check("week 12/13 -> SUS-0009, a gap of four", pick("2026-12-13", GAPPY) === "SUS-0009", pick("2026-12-13", GAPPY));
check("no week is ever off by the size of the gap",
  ["2026-11-22","2026-11-29","2026-12-06","2026-12-13"].map((w) => pick(w, GAPPY)).join() === "SUS-0001,SUS-0002,SUS-0005,SUS-0009");

console.log("\n=== only the weekly report itself can lend its number ===");
const weeklyKey = EXHIBIT_S.find((i) => /^Weekly Progress Report$/i.test(i.item))!.key;
const minutesKey = EXHIBIT_S.find((i) => /meeting minutes/i.test(i.item))!.key;
const shopKey = EXHIBIT_S.find((i) => /shop drawings/i.test(i.item))!.key;
check(`the report counts (${weeklyKey})`, isWeeklyReportKey(weeklyKey));
check(`meeting minutes do not (${minutesKey})`, !isWeeklyReportKey(minutesKey));
check(`shop drawings / cut sheets do not (${shopKey})`, !isWeeklyReportKey(shopKey));
check("no other catalog item matches",
  EXHIBIT_S.filter((i) => isWeeklyReportKey(i.key)).length === 1,
  EXHIBIT_S.filter((i) => isWeeklyReportKey(i.key)).map((i) => i.key));
// A bare item name is not a key - the key is part:section:item, and matching
// without the colon would let any key ending in those words through.
for (const bad of [null, undefined, "", "   ", "weekly-progress-report", "something-weekly-progress-report"]) {
  check(`${JSON.stringify(bad)} is not a catalog key`, !isWeeklyReportKey(bad as string));
}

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
