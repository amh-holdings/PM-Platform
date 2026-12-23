import assert from "node:assert/strict";
import {researchAddress} from "../../src/lib/rapid-site-location";
import {projectBasisChanges} from "../../src/lib/rapid-project-basis";
import {renderSitePoint} from "../../src/lib/feasibility-layout";
import {createCanvas} from "@napi-rs/canvas";
import {retrieveFeasibilitySources,publicFeasibilityAdapters} from "../../src/lib/feasibility-sources";

async function main(){
 assert.throws(()=>publicFeasibilityAdapters({latitude:91,longitude:20}),/valid latitude/);
 assert.throws(()=>publicFeasibilityAdapters({latitude:40,longitude:-75,cookCounty:true,parcelIds:["bad"]}),/verified Cook County/);
 const fixtureResponses=async(url:RequestInfo|URL)=>{
  const address=String(url);
  if(address.includes("/16/query"))return new Response(JSON.stringify({features:[]}),{status:200});
  if(address.includes("/14/query"))return new Response(JSON.stringify({features:[{properties:{ELEV:123,V_DATUM:"NAVD88"}}]}),{status:200});
  if(address.includes("hazards.fema"))return new Response(JSON.stringify({features:[{properties:{FLD_ZONE:"AE"}}]}),{status:200});
  if(address.includes("wetlandsmapservice"))return new Response(JSON.stringify({features:[]}),{status:200});
  if(address.includes("tigerweb"))return new Response("Unavailable",{status:503});
  if(address.includes("3DEPElevation"))return new Response(JSON.stringify({samples:[{value:100}]}),{status:200});
  if(address.includes("USGSNAIPPlus"))return new Response(JSON.stringify({href:"https://example.invalid/aerial"}),{status:200});
  if(address.includes("sdmdataaccess"))return new Response(JSON.stringify({Table:[["TEST soil","B","TEST drainage"]]}),{status:200});
  if(address.includes("overpass-api"))return new Response(JSON.stringify({elements:[{lat:40.01,lon:-75,tags:{power:"substation",name:"TEST substation",voltage:"10000"}}]}),{status:200});
  if(address.includes("geocoding.geo.census.gov"))return new Response(JSON.stringify({result:{geographies:{Counties:[{NAME:"TEST County"}],States:[{NAME:"TEST State"}]}}}));
  return new Response(JSON.stringify({features:[{properties:{pin10:"1234567890"}}]}),{status:200});
 };
 const results=await retrieveFeasibilitySources({latitude:40,longitude:-75,cookCounty:true,parcelIds:["1234567890"]},fixtureResponses as typeof fetch);
 assert.equal(results.length,10);
 assert.match(results[0].summary,/AE/);
 assert.match(results[2].summary,/coverage and field conditions/);
 assert.equal(results[3].available,false);
 assert.match(results[3].summary,/no finding inferred/);
 assert.match(results[4].summary,/328.1 ft/);
 assert.match(results[7].summary,/Hosting capacity remains unknown/);
 assert.match(results[7].summary,/1.11 km straight-line planning estimate/);
 assert.match(results[8].summary,/TEST County, TEST State/);
 assert.match(results[9].summary,/Matched 1 of 1/);
 assert.match(results[1].summary,/123 ft.*NAVD88/);
 assert.match(results[1].source_url,/14\/query/);
 const location=await researchAddress("100 TEST St, TEST City, DE",async()=>new Response(JSON.stringify({result:{addressMatches:[{matchedAddress:"100 TEST ST, TEST CITY, DE",coordinates:{x:-75,y:40},geographies:{Counties:[{NAME:"TEST County"}]}}]}})));
 assert.equal(location[0].longitude,-75);assert.equal(location[0].latitude,40);assert.equal(location[0].geography,"TEST County");
 assert.match(location[0].sourceUrl,/geocoding.geo.census.gov/);
 const changes=projectBasisChanges({solar_dc_mw:{value:"4",reference:"TEST RFP 1"}},{solar_dc_mw:{value:"5",reference:"TEST RFP 2"}});
 assert.equal(changes.length,1);assert(changes[0].workspaces.includes("engineering")&&changes[0].workspaces.includes("handoff"));
 const sourceImage=createCanvas(1000,600).toBuffer("image/png");
 const point=await renderSitePoint(40,-75,async()=>new Response(new Uint8Array(sourceImage),{headers:{"content-type":"image/png"}}));
 assert(point&&point.png.length>1000);assert.match(point.url,/USGSNAIPPlus/);
 assert.equal(await renderSitePoint(40,-75,async()=>new Response("unavailable",{status:503})),null);
 console.log("Validated ten public source adapters, address review candidates, revision impact, aerial context and unavailable-source handling without outbound requests.");
}
main().catch(error=>{console.error(error);process.exitCode=1;});
