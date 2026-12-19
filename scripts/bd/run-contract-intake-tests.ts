import assert from "node:assert/strict";
import { parseRapidContract, parseReviewedSov, sumSov } from "../../src/lib/rapid-contract-intake";
const source = { name: "TEST contract.pdf", sha256: "a".repeat(64), pages: [
  "Contract Price. As consideration for performance, Owner shall pay an aggregate sum of $300,000.00. Owner shall pay or cause to be paid the full undisputed invoice amount within thirty (30) days after receipt. Retainage. Owner shall withhold from each progress payment an amount equal to five percent (5%). Retainage shall be paid within fifteen days after the Substantial Completion Date.",
  "EXHIBIT B CONTRACTOR'S SCOPE OF WORK\nTEST engineering, procurement and commissioning requirements.",
  "EXHIBIT C-1 CONTRACTOR PERMITS\nTEST jurisdiction permit requirement.",
  "EXHIBIT E - Schedule of Values\nContract Value $300,000.00\nItem Number Description Percentage of Contract Scheduled Value\n1.01 Design work 33.333% $100,000.01 14060\n2.00 Construction work 66.667% $199,999.99 14060\nTotal 100% $300,000.00",
]};
const draft=parseRapidContract([source]);
assert.equal(draft.price?.value,30000000);assert.equal(draft.paymentDays?.value,30);assert.equal(draft.retainagePct?.value,5);assert.equal(draft.retainageRelease?.value,"substantial_completion");
assert.equal(draft.lines.length,2);assert.equal(sumSov(draft.lines),30000000);assert.equal(draft.sections.length,2);assert.equal(draft.warnings.length,0);
assert.equal(draft.lines[0].description,"Design work");assert.equal(draft.lines[0].amount_cents,10000001);
const mismatch=parseRapidContract([{...source,pages:source.pages.map(p=>p.replace("$199,999.99","$200,000.00"))}]);
assert.equal(sumSov(mismatch.lines),30000001);assert.ok(mismatch.warnings.some(w=>w.includes("do not reconcile")));
const conflict=parseRapidContract([{...source,pages:source.pages.map(p=>p.replace("aggregate sum of $300,000.00","aggregate sum of $315,000.00"))}]);
assert.equal(conflict.price,null);assert.ok(conflict.warnings.some(w=>w.includes("Conflicting contract price")));
assert.equal(parseRapidContract([{...source,pages:["Unrelated invoice $200.00"]}]).price,null);
assert.deepEqual(parseReviewedSov(""),[]);
assert.equal(sumSov(parseReviewedSov("1\tTEST design\t100.10\n2\tTEST delivery\t200.20")),30030);
assert.throws(()=>parseReviewedSov("1\tA\t1\n1\tB\t2"),/distinct/);
assert.throws(()=>parseReviewedSov("1\tA\t12.009"),/two decimal/);
console.log("Contract terms, page evidence, exact cents, scope extraction, mismatches, conflicts and invalid input passed.");
