import assert from "node:assert/strict";
import {isIsoDate,isPreconPhase,phaseLabel,PRECON_PHASES} from "../../src/lib/preconstruction";
assert.equal(isIsoDate("2026-12-15"),true);
assert.equal(isIsoDate("2026-02-30"),false);
assert.equal(isIsoDate("2024-02-29"),true);
assert.equal(isIsoDate("2025-02-29"),false);
assert.equal(isIsoDate("not a date"),false);
assert.equal(isIsoDate("2026-1-01"),false);
for(const phase of Object.keys(PRECON_PHASES))assert.equal(isPreconPhase(phase),true);
assert.equal(isPreconPhase("submitted"),false);
assert.equal(isPreconPhase("toString"),false);
assert.equal(phaseLabel("toString"),"toString");
assert.equal(phaseLabel("bid_decision"),"Bid / no-bid review");
console.log("Preconstruction workflow checks passed.");

import {benchmark,twelveMonthsBefore} from "../../src/lib/bd-benchmarks";
import {riskScore,isActiveRecord} from "../../src/lib/preconstruction";
import {clientProposalFromSnapshot} from "../../src/lib/bd-client-proposal";
assert.equal(riskScore(4,3),12);
assert.equal(riskScore(6,1),null);
assert.equal(isActiveRecord("rfi","closed"),false);
assert.equal(twelveMonthsBefore("2024-02-29"),"2023-02-28");
const rate={state:"DE",line_code:"C-1",scale_basis:"mwdc",scale_quantity:2,amount:200,bid_date:"2026-10-01",in_stats:true,wage_basis:"Davis-Bacon"};
const comparison=benchmark([rate,{...rate,amount:300},{...rate,amount:999,state:"VA"},{...rate,bid_date:"2025-01-01",amount:999}],{state:"DE",lineCode:"C-1",basis:"mwdc",quantity:3,wageBasis:"Davis-Bacon",today:"2026-12-15"});
assert.deepEqual(comparison,{count:2,low:300,high:450,median:375});
const client=clientProposalFromSnapshot({clientDocument:{client:"Client",project:"Site",scope:"Scope",validity:"2027-02-01",margin:"SECRET"},bidders:[{name:"SECRET"}],rollup:{profit:123}});
assert.ok(client);
assert.ok(!JSON.stringify(client).includes("SECRET"));
assert.equal(clientProposalFromSnapshot({bidders:[]}),null);

import {planBid,offsetDate,escalationAllowance} from "../../src/lib/bid-planning";
const planning=planBid({engineering:8,permitReview:4,permitCycles:2,trackerOrder:6,trackerLead:16,electricalOrder:6,electricalLead:30,civil:4,mechanical:8,electrical:8,commissioning:2,closeout:2,electricalLag:6});
if(planning.pricing.precon!==30||planning.owner.precon!==30||planning.pricing.cod!==46||planning.pricing.finish!==48)throw new Error("Schedule dependencies failed");
if(offsetDate("2027-01-01",2)!=="2027-01-15")throw new Error("Schedule date math failed");
if(escalationAllowance({oldIndex:100,newIndex:105,months:6,exposureMonths:6,exposedCost:2000000}).allowance!==100000)throw new Error("Escalation projection failed");
console.log("Bid schedule and escalation scenarios passed");

import {ownerSellLines} from "../../src/lib/owner-sell-allocation";
const sell=ownerSellLines({sheet:{precon_weeks:0,construction_weeks:0,closeout_weeks:0},gc:[],lines:[{code:"C-1",name:"Civil"},{code:"F-1",name:"Electrical"}],prices:[{code:"C-1",price:{amount:100}},{code:"F-1",price:{amount:200}}],rollup:{direct:300,insurance:3,bond:7}},410);
if(!sell||sell.reduce((sum,x)=>sum+x.cents,0)!==41000||sell.find(x=>x.code==="H-INS")?.cents!==300)throw Error("Owner sell allocation did not reconcile.");
console.log("Owner allocation cents tie-out passed");

// Frozen commercial comparison: reject missing/partial or unreconciled snapshots.
import { frozenCommercialBasis, commercialBridge } from "../../src/lib/bd-commercial-evolution";
import type { Json } from "../../src/lib/database.types";
const frozenTest=(civil:number):Json=>({opportunity:{size_mw_dc:5},sheet:{construction_weeks:20},rollup:{sections:{A:10,B:10,C:civil,D:10,E:10,F:10,G:10},insurance:1,bond:2,salesTax:3,stateTax:4,prevailingWage:5,escalation:6,allowances:7,contingency:8,overhead:9,profit:10}});
const f1=frozenCommercialBasis(frozenTest(10),125),f2=frozenCommercialBasis(frozenTest(20),135);
if(!f1||!f2||commercialBridge(f1,f2).reduce((s,r)=>s+r.delta,0)!==10||frozenCommercialBasis(frozenTest(10),126)!==null||frozenCommercialBasis({},0)!==null)throw Error("Frozen commercial reconciliation failed");
console.log("Frozen commercial comparison tests passed");
