import assert from "node:assert/strict";
import { RATE_HEADERS, validateRateImport } from "../../src/lib/bd-rate-import";
const headers=[...RATE_HEADERS];
const base=["DE","C-1","Civil mobilization","Test vendor","Test site","2026-10-01","site","1","$12,345.67","Davis-Bacon","https://example.invalid/quote","Bid Lines!2","yes","Test only"];
const codes=["C-1"],today="2026-12-16";
const check=(rows:unknown[][])=>validateRateImport([headers,...rows],codes,today);
const update=(key:string,value:string)=>base.map((v,i)=>headers[i]===key?value:v);
let r=check([base,update("source_ref","Bid Lines!3")]);
assert.equal(r.report.valid,2);
assert.equal(r.report.totalCents,"2469134");
assert.equal(r.report.eligible,2);
assert.equal(r.inserts.length,2);
r=check([update("in_stats","")]);assert.equal(r.report.excluded,1);assert.equal(r.inserts[0].in_stats,false);
for(const [key,value] of [["amount",""],["amount","-1"],["amount","1.234"],["amount","1,2"],["amount","Infinity"],["amount","1e3"],["bid_date",""],["bid_date","2027-01-01"],["bid_date","2026-02-30"],["scale_quantity","0"],["scale_quantity","2"],["scale_basis","ea"],["wage_basis",""],["line_code","unknown"],["source_ref",""],["source_url","none"],["in_stats","maybe"]]){
 r=check([base,update(key,value)]);assert.equal(r.inserts.length,0,key+" "+value);assert.ok(r.report.issueCount>0,key+" "+value);
}
r=check([base,base]);assert.equal(r.report.issueCount,1);assert.equal(r.inserts.length,0);
r=check([update("amount","0")]);assert.equal(r.inserts[0].amount,0);
r=check([[],base]);assert.equal(r.report.rows,1);
r=validateRateImport([["State","Code","Reference Rate"],["DE","C-1",123]],codes,today);assert.equal(r.inserts.length,0);assert.match(r.report.issues[0],/Missing normalized headers/);
r=validateRateImport([[...headers,"state"],base],codes,today);assert.match(r.report.issues[0],/Duplicate headers/);
console.log("Historical import preflight checks passed.");
