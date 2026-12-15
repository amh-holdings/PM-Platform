/**
 * Business development math: win rate, weighted pipeline, follow-up queue.
 *
 * Run: npx tsx scripts/bd/run-bd-tests.ts
 */

import {
  BID_AGE_WARN_DAYS,
  bidAgeDays,
  gapToWinner,
  normalizeState,
  pipelineByClient,
  stateRollup,
  accountMovesInto,
  countByWeek,
  goalsFor,
  isMeetingActivity,
  lastWeekStarts,
  monthStart,
  withinNextDays,
  accountStageAfterBid,
  addDays,
  costAdjustments,
  dollarsPerWatt,
  dueText,
  firstBidDateByOpp,
  latestBidByOpp,
  lossReasonMix,
  mondayOf,
  medianCycleDays,
  needsOutcome,
  pipeline,
  queueBucket,
  rollUpCostLines,
  winRate,
  type BidLite,
  type OppLite,
} from "../../src/lib/bd";

let passed = 0;
const failures: string[] = [];

function eq(name: string, actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failures.push(`${name} - got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
    console.log(`  FAIL  ${name}`);
  }
}

const opp = (id: string, stage: string, extra: Partial<OppLite> = {}): OppLite => ({
  id,
  stage,
  bd_owner_id: null,
  company_id: "c1",
  est_value: null,
  probability_pct: null,
  size_mw_dc: null,
  next_follow_up_date: "2026-10-20",
  expected_decision_date: null,
  outcome_date: null,
  loss_reason: null,
  ...extra,
});
const bid = (opportunity_id: string, submitted_on: string, price: number, created_at = ""): BidLite => ({
  opportunity_id,
  submitted_on,
  price,
  equipment_basis: "epc_furnished",
  created_at,
});

// Revisions: the latest one is the price of record.
const bids = [
  bid("won1", "2026-03-01", 9_000_000),
  bid("won1", "2026-04-01", 8_500_000), // BAFO - this one counts
  bid("lost1", "2026-05-01", 6_000_000),
  bid("lost2", "2026-05-01", 4_000_000, "2026-05-01T10:00"),
  bid("lost2", "2026-05-01", 3_900_000, "2026-05-01T15:00"), // same day, entered later
  bid("open1", "2026-09-01", 10_000_000),
];
const latest = latestBidByOpp(bids);
eq("latest revision by date", latest.get("won1")?.price, 8_500_000);
eq("same-day tie goes to later entry", latest.get("lost2")?.price, 3_900_000);

const opps = [
  opp("won1", "won", { outcome_date: "2026-05-15" }),
  opp("lost1", "lost", { loss_reason: "price", outcome_date: "2026-06-01" }),
  opp("lost2", "lost", { loss_reason: "price", outcome_date: "2026-06-10" }),
  opp("lost3", "lost", { loss_reason: "schedule" }), // no bid on file
  opp("nobid", "no_bid"),
  opp("dead", "dead"),
  opp("retired", "retired"),
  opp("open1", "submitted"), // 35% default
  opp("open2", "lead", { est_value: 5_000_000, probability_pct: 50 }),
];

const wr = winRate(opps, latest);
eq("count rate excludes no-bid, dead and retired", [wr.won, wr.lost], [1, 3]);
eq("count rate", wr.rateCount, 0.25);
eq("$ rate leaves out decided jobs with no bid", [wr.wonDollars, wr.decidedDollars], [8_500_000, 18_400_000]);

const p = pipeline(opps, latest);
eq("pipeline counts open only", p.count, 2);
eq("pipeline total uses bid else estimate", p.total, 15_000_000);
eq("weighted uses override else stage default", p.weighted, 10_000_000 * 0.35 + 5_000_000 * 0.5);

eq("loss mix", lossReasonMix(opps), [
  { reason: "price", count: 2 },
  { reason: "schedule", count: 1 },
]);
eq("median cycle days from first bid", medianCycleDays(opps, firstBidDateByOpp(bids)), 40); // 31, 40, 75

eq("queue overdue", queueBucket("2026-10-08", "2026-10-09"), "overdue");
eq("queue today", queueBucket("2026-10-09", "2026-10-09"), "today");
eq("queue this week", queueBucket("2026-10-16", "2026-10-09"), "week");
eq("queue later", queueBucket("2026-10-17", "2026-10-09"), "later");

eq("decision date passed asks for outcome", needsOutcome(opp("x", "submitted", { expected_decision_date: "2026-10-01" }), "2026-10-09"), true);
eq("a lead never asks for an outcome", needsOutcome(opp("x", "lead", { expected_decision_date: "2026-10-01" }), "2026-10-09"), false);
eq("closed never asks", needsOutcome(opp("x", "won", { expected_decision_date: "2026-10-01" }), "2026-10-09"), false);

eq("$/W", dollarsPerWatt(8_500_000, 5), 1.7);
eq("$/W without size", dollarsPerWatt(8_500_000, null), null);
eq("addDays across month", addDays("2026-10-28", 7), "2026-11-04");

eq("a bid moves an early client forward", accountStageAfterBid("quals_sent"), "bid_proposal");
eq("a bid reopens a client we stopped pursuing", accountStageAfterBid("not_pursuing"), "bid_proposal");
eq("a bid leaves an active client active", accountStageAfterBid("active_client"), "active_client");

eq("monday of a Monday", mondayOf("2026-11-02"), "2026-11-02");
eq("monday of a Sunday", mondayOf("2026-11-08"), "2026-11-02");
eq("monday across a month", mondayOf("2026-11-01"), "2026-10-26");

const rolled = rollUpCostLines([
  { category: "gc", amount: "100.50" },
  { category: "gc", amount: 50 },
  { category: "bonds_insurance", amount: 25 },
]);
eq("cost lines roll up by category", rolled.byCategory.gc, 150.5);
eq("cost lines total across categories", rolled.total, 175.5);
eq("an empty category is zero", rolled.byCategory.ohp, 0);

const targets = { gc: 150.5, civil: 80, mechanical: 0, electrical: 0, ohp: 0, bonds_insurance: 0 };
const adjusted = costAdjustments(
  [
    { category: "gc", amount: "100.50" },
    { category: "gc", amount: 50 },
    { category: "civil", amount: 100 },
    { category: "ohp", amount: 10 },
  ],
  targets,
);
eq("a category on target needs no adjustment", adjusted.some((a) => a.category === "gc"), false);
eq("lowering a category adjusts by the difference", adjusted.find((a) => a.category === "civil")?.amount, -20);
eq("zeroing a category backs out its lines", adjusted.find((a) => a.category === "ohp")?.amount, -10);
eq("form lines plus adjustments land on the targets", rollUpCostLines([
  { category: "gc", amount: 150.5 },
  { category: "civil", amount: 100 },
  { category: "ohp", amount: 10 },
  ...adjusted,
]).total, 230.5);

console.log("\nDashboard");
eq("last 3 week starts end on this Monday", lastWeekStarts("2026-12-11", 3), ["2026-11-23", "2026-11-30", "2026-12-07"]);
eq(
  "touches land in their Monday's week, out-of-range ignored",
  countByWeek(["2026-12-07", "2026-12-13", "2026-12-01", "2026-10-01"], lastWeekStarts("2026-12-11", 2)),
  [1, 2],
);
eq("goals default when unset", goalsFor({ weekly_touch_goal: 20 }), { touches: 20, meetings: 2, quals: 1 });
eq("a zero goal is kept, not defaulted", goalsFor({ weekly_qual_goal: 0 }).quals, 0);
eq("site visits count as meetings", [isMeetingActivity("site_visit"), isMeetingActivity("call")], [true, false]);
eq("month start rolls across the year", [monthStart("2026-12-11"), monthStart("2026-01-15", -1), monthStart("2026-12-11", 1)], ["2026-12-01", "2025-12-01", "2027-01-01"]);
const hist = [
  { opportunity_id: null, to_stage: "meeting_held", changed_at: "2026-12-02T15:00:00Z" },
  { opportunity_id: null, to_stage: "meeting_held", changed_at: "2026-11-30T15:00:00Z" },
  { opportunity_id: "o1", to_stage: "won", changed_at: "2026-12-03T15:00:00Z" },
];
eq("account moves count client stages in range only", Array.from(accountMovesInto(hist, "2026-12-01", "2027-01-01")), [["meeting_held", 1]]);
eq("next 30 days includes today and day 30, not past or day 31", [
  withinNextDays("2026-12-11", "2026-12-11", 30),
  withinNextDays("2027-01-10", "2026-12-11", 30),
  withinNextDays("2027-01-11", "2026-12-11", 30),
  withinNextDays("2026-12-10", "2026-12-11", 30),
  withinNextDays(null, "2026-12-11", 30),
], [true, true, false, false, false]);

console.log("\nMarkets and pricing");
eq("state codes are normalized, unknown ones dropped", [normalizeState(" va "), normalizeState("Virginia"), normalizeState(null)], ["VA", null, null]);
{
  const opps = [
    opp("a", "submitted", { state: "VA", size_mw_dc: 5, company_id: "ss" }),
    opp("b", "won", { state: "va", size_mw_dc: 4, company_id: "dim" }),
    opp("c", "lost", { state: "PA", size_mw_dc: 4 }),
    opp("d", "no_bid", { state: "PA" }),
    opp("e", "bidding", { state: null, est_value: 1000 }),
  ];
  const latest = latestBidByOpp([
    { ...bid("a", "2026-09-01", 8_000_000), equipment_basis: "partial" },
    { ...bid("b", "2026-06-01", 6_000_000), equipment_basis: "partial" },
    { ...bid("c", "2026-04-01", 5_000_000), equipment_basis: "epc_furnished" },
  ]);
  const rows = stateRollup(opps, latest);
  eq("states roll up, no-bid without a price stays out, no-state sorts last", rows.map((r) => [r.state, r.jobs]), [["VA", 2], ["PA", 1], [null, 1]]);
  const va = rows[0];
  eq("VA dollars: bid, open, won", [va.bidDollars, va.openDollars, va.wonDollars, va.won], [14_000_000, 8_000_000, 6_000_000, 1]);
  eq("VA median $/W over its main basis", [va.perWatt, va.perWattBasis], [1.55, "partial"]);
  eq("open-only map keeps open jobs", stateRollup(opps, latest, true).map((r) => r.state), ["VA", null]);
  eq("bid age counts from the latest bid", bidAgeDays(opps[0], latest.get("a"), "2026-12-11"), 101);
  eq("bid age is only for submitted or shortlist", bidAgeDays(opps[4], undefined, "2026-12-11"), null);
  eq("warn threshold sanity", BID_AGE_WARN_DAYS < 101, true);
  const conc = pipelineByClient(opps, latest);
  eq("concentration: largest client first, shares sum to 1", [conc[0].companyId, Math.round(conc.reduce((s, c) => s + c.share, 0) * 1000) / 1000], ["ss", 1]);
}
eq("gap to winner: 8% over", gapToWinner(1_080_000, 1_000_000), 0.08);
eq("gap to winner needs both prices", gapToWinner(1_000_000, null), null);

eq("due: late, plural", dueText("2026-12-12", "2026-12-15"), { text: "3 days late", tone: "late" });
eq("due: late, singular", dueText("2026-12-14", "2026-12-15"), { text: "1 day late", tone: "late" });
eq("due: today", dueText("2026-12-15", "2026-12-15", "on"), { text: "Due today", tone: "today" });
eq("due: in N days", dueText("2026-12-20", "2026-12-15"), { text: "In 5 days", tone: "future" });
eq("due: in 1 day", dueText("2026-12-16", "2026-12-15"), { text: "In 1 day", tone: "future" });
eq("due: on a date this year", dueText("2026-12-22", "2026-12-15", "on"), { text: "Due Dec 22", tone: "future" });
eq("due: on a date next year shows the year", dueText("2027-01-05", "2026-12-15", "on").text, "Due Jan 5, 2027");

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
