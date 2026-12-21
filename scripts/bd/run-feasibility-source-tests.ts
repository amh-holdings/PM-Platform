import assert from "node:assert/strict";
import {retrieveFeasibilitySources,publicFeasibilityAdapters} from "../../src/lib/feasibility-sources";

async function main(){
 assert.throws(()=>publicFeasibilityAdapters({latitude:91,longitude:20}),/valid latitude/);
 assert.throws(()=>publicFeasibilityAdapters({latitude:40,longitude:-75,cookCounty:true,parcelIds:["bad"]}),/verified Cook County/);
 const fixtureResponses=async(url:RequestInfo|URL)=>{
  const address=String(url);
  if(address.includes("MapServer/16/query"))return new Response(JSON.stringify({features:[]}),{status:200});
  if(address.includes("MapServer/14/query"))return new Response(JSON.stringify({features:[{properties:{WSEL:597,V_DATUM:"NAVD88"}}]}),{status:200});
  if(address.includes("hazards.fema"))return new Response(JSON.stringify({features:[{properties:{FLD_ZONE:"AE"}}]}),{status:200});
  if(address.includes("wetlandsmapservice"))return new Response(JSON.stringify({features:[]}),{status:200});
  if(address.includes("tigerweb"))return new Response("Unavailable",{status:503});
  if(address.includes("3DEPElevation"))return new Response(JSON.stringify({samples:[{value:100}]}),{status:200});
  if(address.includes("USGSNAIPPlus"))return new Response(JSON.stringify({href:"https://example.invalid/aerial"}),{status:200});
  if(address.includes("sdmdataaccess"))return new Response(JSON.stringify({Table:[["TEST soil","B","TEST drainage"]]}),{status:200});
  if(address.includes("overpass-api"))return new Response(JSON.stringify({elements:[{tags:{power:"substation",name:"TEST substation",voltage:"10000"}}]}),{status:200});
  return new Response(JSON.stringify({features:[{properties:{pin10:"1234567890"}}]}),{status:200});
 };
 const results=await retrieveFeasibilitySources({latitude:40,longitude:-75,cookCounty:true,parcelIds:["1234567890"]},fixtureResponses as typeof fetch);
 assert.equal(results.length,9);
 assert.match(results[0].summary,/AE/);
 assert.match(results[1].summary,/coverage and field conditions/);
 assert.equal(results[2].available,false);
 assert.match(results[2].summary,/no finding inferred/);
 assert.match(results[3].summary,/328.1 ft/);
 assert.match(results[6].summary,/Hosting capacity remains unknown/);
 assert.match(results[7].summary,/597 ft/);
 assert.match(results[7].source_url,/MapServer\/14/);
 assert.match(results[8].summary,/Matched 1 of 1/);
 console.log("Validated nine public source adapters, source outage, unknown capacity and input validation without outbound requests.");
}
main().catch(error=>{console.error(error);process.exitCode=1;});
