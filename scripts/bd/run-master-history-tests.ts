import assert from "node:assert/strict";
import {analyzeMaster,archivedBidLine,type MasterSheets} from "../../src/lib/bd-master-history";
const source:MasterSheets={
 "By State":[["State","Code","Line Item","Trade","Latest Status","# Bids","Latest Bid Date","Scale By","Reference Rate","Rate Unit","Rate Basis"],["VA","C-1","Mobilize","Civil","Current",2,"2026-11-01","Per site",300,"$ per site","Latest"],["DE","D-2","Inverters","Equipment","Stale",2,"2026-10-01","MWac",0.1,"$/Wac","Average (latest stale)"]],
 "Bid Lines":[["State","Project","Code","Line Item","Sub / Supplier","Trade","Status","Bid Date","Price ($)","MWdc","In Stats","Source Type","Source","MWac"],["VA","Site","C-1","Mobilize","Vendor","Civil","Stale","2026-01-01",100,2,"Yes","Bid","Old",1],["VA","Site","C-1","Mobilize","Vendor","Civil","Current","2026-11-01",300,2,"Yes","Bid","New",1],["VA","Site","C-1","Mobilize","Vendor","Civil","Current","2026-11-02",900,2,"No","Bid","Alternate",1],["DE","Second","D-2","Inverters","Vendor","Equipment","Stale","2026-10-01",100000,2,"Yes","Bid","Quote",1],["DE","Second","D-2","Inverters","Vendor","Equipment","Stale","2026-09-01",200000,3,"Yes","Bid","Quote",2],["VA","Site","C-8","Entrance","Vendor","Civil","Current","2026-11-01",400,2,"Yes","Bid","Quote",null]],
 Projects:[["Project","State","MWdc","MWac"],["Site","VA",2,1],["Second","DE",2,1]],
 "Read Me":[["Trade","Current through","Stale after"],["Equipment",20,30],["Civil",60,90]]
};
let x=analyzeMaster(source,["C-1","D-2","C-8"],"2026-12-16");
assert.deepEqual(x.report.issues,[]);
assert.equal(x.report.rowCount,6);assert.equal(x.report.eligibleCount,5);assert.equal(x.report.referenceOnlyCount,1);
assert.equal(x.report.reconciledCount,2);assert.equal(x.report.missingScale,1);assert.equal(x.report.missingMwac,1);assert.equal(x.report.missingWageBasis,6);
assert.equal(x.report.totalCents,"30170000");
assert.equal(x.rates[0].status,"Current");assert.equal(x.rates[0].rate,300);
assert.equal(x.rates[1].status,"Stale");assert.equal(x.rates[1].rate,0.1);
x=analyzeMaster(source,["C-1","D-2"],"2027-03-01");assert.equal(x.rates[0].status,"Stale");assert.equal(x.rates[0].rate,200);assert.equal(x.report.unmappedCodes,1);
const broken=structuredClone(source);broken["By State"][1][8]=999;
assert.match(analyzeMaster(broken,[],"2026-12-16").report.issues.join(),/does not reconcile/);
const duplicate=structuredClone(source);duplicate["By State"].push([...duplicate["By State"][1]]);
assert.match(analyzeMaster(duplicate,[],"2026-12-16").report.issues.join(),/Duplicate state\/code/);
assert.equal(archivedBidLine(source,2)?.amount,100);
assert.equal(archivedBidLine(source,4)?.originalEligibility,"No");
assert.equal(archivedBidLine(source,7)?.mwAc,null);
assert.equal(archivedBidLine(source,99),null);
console.log("Native master workbook reference calculations and archive checks passed.");