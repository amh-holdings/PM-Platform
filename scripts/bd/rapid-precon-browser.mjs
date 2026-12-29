import assert from "node:assert/strict";
import {readFile,writeFile,mkdtemp,mkdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import * as XLSX from "xlsx";
import {PDFDocument,StandardFonts} from "pdf-lib";

export async function exerciseRapidPreconBrowser({page,db,app,client,check,activeReviewerId}){
  const source="https://example.invalid/rapid-precon-fixture";
  const route=path=>new URL(path,app).href;
  const form=label=>page.locator("form").filter({has:page.getByRole("button",{name:label,exact:true})});
  const fill=async (target,fields)=>{
    for(const [name,value] of Object.entries(fields))await target.locator(`[name="${name}"]`).fill(String(value));
  };
  const seed=async(table,values)=>{
    const {data,error}=await db.from(table).insert(values).select("*").single();
    assert.ifError(error);return data;
  };
  const find=async(table,field,value)=>{
    const {data,error}=await db.from(table).select("*").eq(field,value).order("created_at",{ascending:false}).limit(1).maybeSingle();
    assert.ifError(error);assert(data);return data;
  };
  const ensure=async (selector,text)=>page.locator(selector).filter({hasText:text}).first().waitFor();
  const title="TEST Rapid feasibility to precon";
  const opportunity=await seed("bd_opportunities",{name:title,company_id:client.id,stage:"lead",state:"DE",next_follow_up_date:"2027-01-15"});
  let engagement,crew,estimate,portfolio,application,finance,reviewPdfHref,layoutStoragePath,handoffHref,qualifiedBidderId,approvedProposalId,developerExportHref;
  await check("Rapid scenario 1: create free feasibility workspace, review evidence, export and upgrade same site",async()=>{
    await page.goto(route("/bd/engagements?parent=opportunity/"+opportunity.id));
    await page.getByLabel("Engagement type").selectOption("rapid_precon");
    await page.getByLabel("Operating company").selectOption("AMH");
    await page.getByRole("button",{name:"Create engagement workspace"}).click();
    await page.getByRole("heading",{name:title,exact:true}).waitFor();
    engagement=await find("service_engagements","opportunity_id",opportunity.id);
    const catalog=await seed("service_catalog_versions",{operating_company:"AMH",service_code:"feasibility",name:"TEST Rapid module",revision:"1",
      scope:"TEST screening",inclusions:"TEST sourced site review",exclusions:"TEST engineering excluded",deliverables:"TEST reviewed planning assessment",evidence_url:source,created_by:activeReviewerId});
    await page.goto(route("/bd/engagements/packages"));
    const pkg=form("Save draft package");
    await pkg.locator('[name="company"]').selectOption("AMH");
    await fill(pkg,{name:"TEST configurable package",revision:"1",scope_note:"TEST feasibility scope"});
    await pkg.locator(`[name="module"][value="${catalog.id}"]`).check();
    await pkg.getByRole("button",{name:"Save draft package"}).click();
    await page.getByRole("heading",{name:"TEST configurable package · 1"}).waitFor();
    await page.goto(route("/bd/engagements/"+engagement.id+"/scope"));
    await ensure("summary","Review TEST configurable package · 1");
    await page.locator("summary").filter({hasText:"Review TEST configurable package · 1"}).click();
    const scope=form("Freeze reviewed scope");
    await fill(scope,{revision:"TEST initial",review_source:source});
    await scope.getByRole("button",{name:"Freeze reviewed scope"}).click();
    await ensure("h3","TEST configurable package · Scope TEST initial");
    await page.locator("summary").filter({hasText:/^TEST Rapid module.*planned/}).click();
    const moduleWork=form("Save module work");
    await moduleWork.locator('[name="status"]').selectOption("verified");
    await fill(moduleWork,{responsible_party:"TEST reviewer",evidence_url:source});
    await moduleWork.getByRole("button",{name:"Save module work"}).click();
    await ensure("summary","TEST Rapid module · verified");

    const intake=await seed("engineering_site_records",{engagement_id:engagement.id,kind:"intake",title:"TEST reviewed ground mount intake",notes:"Synthetic source and parcel",source_url:source,status:"verified",reviewed_on:"2020-01-01",created_by:activeReviewerId});
    await page.goto(route("/bd/engagements/"+engagement.id+"/feasibility"));
    const drawing=await seed("takeoff_sources",{opportunity_id:opportunity.id,company_id:client.id,kind:"geojson",file_name:"TEST site boundary.geojson",source_crs_label:"EPSG:4326",uploaded_by:activeReviewerId});
    const boundary=await seed("takeoff_layers",{source_id:drawing.id,company_id:client.id,name:"TEST property boundary",geometry_type:"Polygon",feature_count:1});
    await seed("takeoff_features",{layer_id:boundary.id,company_id:client.id,geojson:{type:"Polygon",coordinates:[[[-75,40],[-74.999,40],[-74.999,40.001],[-75,40.001],[-75,40]]]},properties:{name:"TEST property boundary"}});
    await page.reload();await page.locator("summary").filter({hasText:"Generate from linked takeoff drawings"}).click();
    const generated=form("Generate planning overlay");await generated.locator('[name="boundary"]').selectOption(boundary.id);
    await fill(generated,{title:"TEST generated drawing overlay",drawing_source:source,drawing_date:"2020-01-01"});
    await generated.getByRole("button",{name:"Generate planning overlay"}).click();
    await page.getByRole("link",{name:"TEST generated drawing overlay",exact:true}).waitFor();
    const generatedLayout=await find("feasibility_layout_evidence","engagement_id",engagement.id);assert.equal(generatedLayout.boundary_layer_id,boundary.id);assert(Number(generatedLayout.mapped_acres)>2);
    const layoutForm=form("Upload layout evidence");
    await layoutForm.locator('[name="image"]').setInputFiles({
      name:"synthetic.png",mimeType:"image/png",
      buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1sAAAAASUVORK5CYII=","base64"),
    });
    await fill(layoutForm,{layout_title:"TEST synthetic layout fixture",layout_source:source,layout_date:"2020-01-01"});
    await layoutForm.getByRole("button",{name:"Upload layout evidence"}).click();
    await page.getByRole("link",{name:"TEST synthetic layout fixture",exact:true}).waitFor();
    const layout=await find("feasibility_layout_evidence","engagement_id",engagement.id);
    layoutStoragePath=layout.storage_path;
    const review=form("Record reviewed revision");
    await review.locator('[name="layout"]').selectOption(generatedLayout.id);
    await fill(review,{revision:"1",address:"TEST Synthetic address",latitude:"40",longitude:"-75",parcel_ids:"TEST parcel",size_basis:"Unknown pending utility",
      rationale:"Hold for utility capacity confirmation.",layout_note:"Conceptual layout only.",planning_note:"Costs and schedule unknown.",review_url:source,next_steps:"TEST Verify outstanding sources"});
    for(const factor of ["size_fit","incentive","environmental","interconnection","site_control","zoning","community","floodplain"])await review.locator(`[name="reason_${factor}"]`).fill("Unknown pending manual review.");
    await review.locator(`[name="source"][value="${intake.id}"]`).check();
    await review.getByRole("button",{name:"Record reviewed revision"}).click();
    await ensure("h2","TEST Synthetic address · 1");
    const download=page.waitForEvent("download");
    reviewPdfHref=await page.getByRole("link",{name:"Download internal review PDF"}).getAttribute("href");
    await page.getByRole("link",{name:"Download internal review PDF"}).click();
    const file=await download;
    const path="horizon-browser-artifacts/rapid-feasibility.pdf";
    await file.saveAs(path);
    assert((await readFile(path)).subarray(0,4).equals(Buffer.from("%PDF")));
    await page.goto(route("/bd/engagements/"+engagement.id+"/settings"));
    const settings=form("Save service selections");
    await settings.locator('[name="service"][value="sourcing"]').check();
    await settings.locator('[name="service"][value="permitting"]').check();
    await settings.getByRole("button",{name:"Save service selections"}).click();
    await page.getByRole("complementary",{name:"Rapid Preconstruction navigation"}).getByRole("link",{name:"Interconnection",exact:true}).waitFor();
    const {data:retained,error}=await db.from("engineering_site_records").select("id").eq("engagement_id",engagement.id);
    assert.ifError(error);assert(retained.some(row=>row.id===intake.id));
    await page.goto(route("/bd/engagements/"+engagement.id));
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:"horizon-browser-artifacts/rapid-command-center.png",fullPage:true});
    for(const path of ["/bd/opportunities/"+opportunity.id+"/takeoff","/bd/opportunities/"+opportunity.id+"/bid-sheet","/bd/engagements/"+engagement.id+"/engineering","/bd/engagements/"+engagement.id+"/permits","/bd/engagements/"+engagement.id+"/interconnection"]){
      await page.goto(route(path));
      const retainedAssessment=page.locator("summary").filter({hasText:"Reviewed site assessment · 1 · hold"});
      await retainedAssessment.click();
      await page.getByText("TEST Synthetic address",{exact:true}).waitFor();
      assert.equal(await page.getByRole("link",{name:"Open reviewed PDF"}).getAttribute("href"),reviewPdfHref);
    }
  });

  if(!engagement)return;
  const companyId="f27015e7-3d35-427b-b384-27c3c8fbd600";
  const sheet=await seed("bid_sheets",{opportunity_id:opportunity.id,company_id:companyId,created_by:activeReviewerId});
  const line=await seed("bid_sheet_lines",{sheet_id:sheet.id,company_id:companyId,section:"C",code:"TEST-MODULES",name:"TEST modules",uom:"EA",qty:8000,qty_source:"entered"});
  await check("Rapid scenario 2: AMH pricing workspace denies unapproved historical observations",async()=>{
    await page.goto(route("/bd/opportunities/"+opportunity.id+"/benchmarks?wage=Open%20shop"));
    await page.getByRole("heading",{name:"Historical pricing",exact:true}).waitFor();
    assert.equal(await page.getByRole("button",{name:"Apply selected reference prices"}).count(),0);
    await page.goto(route("/bd/historical-pricing/review-queue"));
    const stage=form("Stage for review");
    await stage.locator('[name="source_company"]').selectOption("AMH");
    await fill(stage,{source_url:source});
    const csv=[
      "state,line_code,scope,firm,source_project,bid_date,scale_basis,scale_quantity,amount,wage_basis,source_url,source_ref,in_stats,notes",
      "DE,C-1,TEST verified scope,TEST fictional vendor,TEST source,2026-01-01,site,1,100.25,Open shop,https://example.invalid/rate,TEST QUEUE VALID,yes,TEST only",
      "DE,C-1,TEST unverified scope,TEST fictional vendor,TEST source,2026-01-01,site,1,100.25,Unknown,https://example.invalid/rate,TEST QUEUE INVALID,yes,TEST only",
    ].join("\n");
    await stage.locator('[name="file"]').setInputFiles({name:"synthetic-rate-review.csv",mimeType:"text/csv",buffer:Buffer.from(csv)});
    await stage.getByRole("button",{name:"Stage for review"}).click();
    await ensure("summary","Row 2 · Review pending");
    await ensure("summary","Row 3 · Quarantined");
    await page.locator("summary").filter({hasText:/Row 2 · Review pending/}).click();
    const publish=form("Publish reviewed observation");
    await fill(publish,{review_source:source,applicability:"TEST verified ownership and scope",expiry:"2027-12-31"});
    await publish.locator('[name="confirm"]').check();
    await publish.getByRole("button",{name:"Publish reviewed observation"}).click();
    await ensure("summary","Row 2 · Published");
    const {data:reviewed,error}=await db.from("bd_reference_rates").select("id,amount").eq("source_ref","TEST QUEUE VALID").single();
    assert.ifError(error);assert.equal(Number(reviewed.amount),100.25);
    const round=await seed("rfp_rounds",{opportunity_id:opportunity.id,label:"TEST Rapid confirmed quote",state:"DE",created_by:activeReviewerId});
    const bidder=await seed("rfp_bidders",{round_id:round.id,opportunity_id:opportunity.id,firm:"TEST qualified Rapid vendor",package:"civil",status:"received",
      printed_total:50000.25,bid_total:50000.25,validity_date:"2027-12-31",created_by:activeReviewerId});
    qualifiedBidderId=bidder.id;
    const quoteLine=await seed("rfp_bid_lines",{bidder_id:bidder.id,package:"civil",description:"TEST confirmed pricing",amount:50000.25,sort_order:1});
    const {error:confirmedError}=await db.from("rfp_bidders").update({lines_confirmed_at:new Date().toISOString()}).eq("id",bidder.id);
    assert.ifError(confirmedError);
    const quote=await find("rfp_bid_versions","bidder_id",bidder.id);
    const importPath="/bd/opportunities/"+opportunity.id+"/quote-import?bidder="+bidder.id;
    await page.goto(route(importPath));
    const mapping=form("Import mapped pricing");
    await mapping.locator(`[name="map_${quoteLine.id}"]`).selectOption(line.id);
    await mapping.locator('[name="confirm_mapping"]').check();
    await mapping.getByRole("button",{name:"Import mapped pricing"}).click();
    await mapping.getByRole("alert").waitFor();
    assert.match(await mapping.getByRole("alert").innerText(),/vendor qualification/);
    await page.goto(route("/bd/commercial-controls/vendors?company=AMH"));
    const directory=form("Save reviewed vendor");
    await fill(directory,{legal_name:"TEST qualified Rapid vendor",trade:"Civil",qualification_scope:"TEST reviewed installation scope",
      qualification_expires_on:"2027-12-31",verified_on:new Date().toLocaleDateString("en-CA",{timeZone:"America/New_York"}),verification_url:source,notes:"TEST reviewed vendor qualification"});
    await directory.locator('[name="confirm"]').check();
    await directory.getByRole("button",{name:"Save reviewed vendor"}).click();
    await page.locator("p").filter({hasText:/[1-9]\d* reviewed identities/}).waitFor();
    const vendor=await find("bd_vendor_revisions","legal_name","TEST qualified Rapid vendor");
    await page.goto(route("/bd/opportunities/"+opportunity.id+"/quote-qualification"));
    const qualification=form("Save quote coverage review");
    await qualification.locator('[name="quote"]').selectOption(quote.id);
    await qualification.locator('[name="vendor"]').selectOption(vendor.id);
    await fill(qualification,{coverage:"80",gaps:"TEST exclusions reviewed",valid_until:"2027-12-31",
      reviewed_on:new Date().toLocaleDateString("en-CA",{timeZone:"America/New_York"}),source});
    await qualification.locator('[name="confirm"]').check();
    await qualification.getByRole("button",{name:"Save quote coverage review"}).click();
    await ensure("strong","Coverage 80%");
    await page.goto(route(importPath));
    const approvedMapping=form("Import mapped pricing");
    await approvedMapping.locator(`[name="map_${quoteLine.id}"]`).selectOption(line.id);
    await approvedMapping.locator('[name="confirm_mapping"]').check();
    await approvedMapping.getByRole("button",{name:"Import mapped pricing"}).click();
    await page.getByRole("heading",{name:"Estimating",exact:true}).first().waitFor();
    const imported=await find("bd_quote_imports","source_rfp_bidder_id",bidder.id).catch(async()=>{
      const {data,error}=await db.from("bd_quote_imports").select("*").eq("source_rfp_bidder_id",bidder.id).single();
      assert.ifError(error);return data;
    });
    assert.equal(imported.sheet_id,sheet.id);
    await page.goto(route("/bd/engagements/"+engagement.id+"/preaward-sourcing"));
    await page.getByRole("heading",{name:"Bid packages and quotation coverage"}).waitFor();
    await page.getByLabel("Search procurement quotes").fill("TEST qualified Rapid vendor");
    await page.getByLabel("Quote review filter").selectOption("reviewed");
    const quoteRow=page.getByRole("row").filter({hasText:"TEST qualified Rapid vendor"});await quoteRow.getByRole("cell").filter({hasText:"80%"}).waitFor();
    await page.getByLabel("Search procurement quotes").fill("");await page.getByLabel("Quote review filter").selectOption("all");
    const procurement=form("Retain unsigned procurement draft");await procurement.locator('[name="quote"]').selectOption(quote.id);await procurement.locator('[name="status"]').selectOption("reviewed");
    await fill(procurement,{package:"TEST civil",revision:"1",title:"TEST long lead package",party:"TEST buyer",earliest:"2026-01-05",needed:"2026-03-01",lead_days:"10",source,gaps:"TEST reviewed exclusions"});
    await procurement.locator('[name="confirm"]').check();await procurement.getByRole("button",{name:"Retain unsigned procurement draft"}).click();
    await ensure("h2","TEST civil · TEST long lead package · Revision 1 · reviewed");
    const draft=await find("precon_procurement_drafts","engagement_id",engagement.id);assert.equal(Number(draft.quote_cents),5000025);
    const secondBidder=await seed("rfp_bidders",{round_id:round.id,opportunity_id:opportunity.id,firm:"TEST second EPC vendor",package:"civil",status:"received",printed_total:52000.75,bid_total:52000.75,validity_date:"2027-12-31",created_by:activeReviewerId});
    await seed("rfp_bid_lines",{bidder_id:secondBidder.id,package:"civil",description:"TEST comparable scope",amount:52000.75,sort_order:1});
    const secondConfirm=await db.from("rfp_bidders").update({lines_confirmed_at:new Date().toISOString()}).eq("id",secondBidder.id);assert.ifError(secondConfirm.error);
    const secondQuote=await find("rfp_bid_versions","bidder_id",secondBidder.id);
    const secondVendor=await seed("bd_vendor_revisions",{operating_company:"AMH",vendor_key:"test second epc vendor",legal_name:"TEST second EPC vendor",status:"reviewed",trade:"civil",verification_url:source,verified_on:new Date().toLocaleDateString("en-CA",{timeZone:"America/New_York"}),notes:"TEST qualified",qualification_scope:"TEST civil scope",qualification_expires_on:"2027-12-31",created_by:activeReviewerId});
    await page.goto(route("/bd/opportunities/"+opportunity.id+"/quote-qualification"));
    const secondQualification=form("Save quote coverage review");await secondQualification.locator('[name="quote"]').selectOption(secondQuote.id);await secondQualification.locator('[name="vendor"]').selectOption(secondVendor.id);
    await fill(secondQualification,{coverage:"100",gaps:"TEST comparable scope",valid_until:"2027-12-31",reviewed_on:new Date().toLocaleDateString("en-CA",{timeZone:"America/New_York"}),source});
    await secondQualification.locator('[name="confirm"]').check();await secondQualification.getByRole("button",{name:"Save quote coverage review"}).click();await ensure("strong","Coverage 100%");
    await page.goto(route("/bd/engagements/"+engagement.id+"/preaward-sourcing"));const comparison=form("Freeze advisory bid comparison");
    for(const q of [quote,secondQuote])await comparison.locator(`[name="quote"][value="${q.id}"]`).check();
    await comparison.locator('[name="recommended"]').selectOption(quote.id);await fill(comparison,{revision:"TEST advisory comparison",basis:"TEST civil same scope",gaps:"TEST reviewed gaps",rationale:"TEST independent owner recommendation",source});
    await comparison.locator('[name="confirm"]').check();await comparison.getByRole("button",{name:"Freeze advisory bid comparison"}).click();
    await ensure("h2","TEST advisory comparison · Advisory only");const exportLink=await page.getByRole("link",{name:"Download client comparison"}).getAttribute("href");developerExportHref=exportLink;const exported=await page.request.get(route(exportLink));assert.equal(exported.status(),200);const advisory=await exported.json();assert.equal(advisory.bids.length,2);assert(advisory.bids.some(b=>b.amount_cents===5000025&&b.recommended));
    await page.screenshot({path:"horizon-browser-artifacts/rapid-preaward-sourcing.png",fullPage:true});



  });
  await check("Rapid scenario 2: reviewed subcontractor carry, frozen line evidence and actual mock submission",async()=>{
    await seed("bid_sheet_gc_rows",{sheet_id:sheet.id,company_id:companyId,kind:"staff",code:"A-1",item:"TEST GC management",weekly_rate:500,pct_precon:0,pct_construction:100,pct_closeout:0,sort:1});
    await page.goto(route("/bd/opportunities/"+opportunity.id+"/bid-sheet?section=C"));
    await page.getByRole("button",{name:/TEST-MODULES.*TEST modules/}).click();
    const detail=page.getByRole("dialog");await detail.getByRole("button",{name:"Carry on this line",exact:true}).click();
    await detail.getByRole("status").filter({hasText:/^Saved$/}).waitFor();
    const carried=await db.from("bid_sheet_lines").select("carry_bidder_id,install").eq("id",line.id).single();assert.ifError(carried.error);assert.equal(carried.data.install,"sub");assert(carried.data.carry_bidder_id);
    const bidder=await db.from("bid_sheet_bidders").select("source_rfp_bidder_id").eq("id",carried.data.carry_bidder_id).single();assert.ifError(bidder.error);assert.equal(bidder.data.source_rfp_bidder_id,qualifiedBidderId);
    await page.goto(route("/bd/opportunities/"+opportunity.id+"/proposals"));
    const freeze=form("Create frozen draft");await freeze.locator('[name="revision_type"]').selectOption("indicative");await freeze.locator('[name="equipment_basis"]').selectOption("epc_furnished");
    await fill(freeze,{expected_decision_date:"2027-01-15",client_scope:"TEST reviewed subcontractor indicative scope",valid_until:"2027-12-31",client_schedule:"TEST reviewed planning basis",client_clarifications:"TEST reviewed quote coverage",exclusions:"TEST defined quote coverage gap"});
    await freeze.getByRole("button",{name:"Create frozen draft"}).click();await page.getByRole("button",{name:"Request review"}).waitFor();
    const frozen=await find("bd_proposal_drafts","opportunity_id",opportunity.id);
    assert.equal(frozen.revision_type,"indicative");assert.equal(frozen.snapshot.prices.find(price=>price.code==="TEST-MODULES").price.amount,50000.25);
    await form("Request review").getByRole("button",{name:"Request review"}).click();
    const approve=form("Approve price");
    await approve.getByRole("button",{name:"Approve price"}).click();
    await approve.getByRole("alert").waitFor();
    assert.match(await approve.getByRole("alert").innerText(),/Review evidence required/);
    for(const label of ["General conditions and commercial basis","TEST-MODULES"]){
      const evidence=page.locator("div.rounded.border.p-3").filter({has:page.locator("p.font-medium").filter({hasText:label})}).locator("form");
      await fill(evidence,{source_url:source,review_note:"TEST verified exact source and carried amount"});
      await evidence.getByRole("button",{name:"Record price evidence"}).click();
      await evidence.waitFor({state:"detached"});
    }
    await approve.getByRole("button",{name:"Approve price"}).click();
    await page.getByRole("button",{name:"Record actual submission"}).waitFor();
    const {data,error}=await db.from("bd_proposal_drafts").select("status").eq("id",frozen.id).single();
    assert.ifError(error);assert.equal(data.status,"approved");
    await page.locator("summary").filter({hasText:"Frozen price evidence review"}).click();
    await page.screenshot({path:"horizon-browser-artifacts/rapid-frozen-price-review.png",fullPage:true});
    const submission=form("Record actual submission");await fill(submission,{submitted_on:new Date().toLocaleDateString("en-CA",{timeZone:"America/New_York"}),proposal_url:source});
    await submission.locator('[name="confirm_submitted"]').check();await submission.getByRole("button",{name:"Record actual submission"}).click();await page.getByText(/indicative \/ submitted/).waitFor();
  });
  await check("Rapid scenario 3: reviewed crew, 20 crew-days, explicit direct carry and two crews",async()=>{
    await page.goto(route("/bd/opportunities/"+opportunity.id+"/crew-estimating"));
    const library=form("Save crew version");
    await library.locator('[name="category"]').selectOption("modules");
    await fill(library,{name:"TEST Module installers",revision:"1",unit:"EA",region:"DE",wage_basis:"TEST wage basis",
      productivity:"400",shift_hours:"10",labor:"4300",equipment:"600",evidence_url:source,composition:"TEST crew roles and equipment"});
    await library.getByRole("button",{name:"Add labor role"}).click();
    await library.getByRole("button",{name:"Add labor role"}).click();
    const roleFields=[
      {role:"TEST installer",classification:"TEST classification A",workers:"5",role_rate:"60",regular_hours:"8",role_overtime:"2",multiplier:"1.5"},
      {role:"TEST lead",classification:"TEST classification B",workers:"2",role_rate:"50",regular_hours:"10",role_overtime:"0",multiplier:"1.5"},
    ];
    for(const [index,fields] of roleFields.entries())for(const [name,value] of Object.entries(fields))
      await library.locator(`[name="${name}"]`).nth(index).fill(value);
    await library.getByRole("button",{name:"Add equipment"}).click();
    await fill(library,{equipment_name:"TEST equipment",equipment_units:"2",equipment_rate:"300"});
    await library.locator('[name="reviewed"]').check();
    await library.getByRole("button",{name:"Save crew version"}).click();
    await ensure("strong","TEST Module installers · 1 · Reviewed");
    crew=await find("crew_assembly_versions","name","TEST Module installers");
    const scenario=form("Calculate and save candidate");
    await scenario.locator('[name="line"]').selectOption(line.id);
    await scenario.locator('[name="crew"]').selectOption(crew.id);
    await fill(scenario,{revision:"1",total:"8000",self:"8000",count:"2",factor:"1",gc:"1000",schedule_start:"2026-01-05",nonworking_dates:"2026-01-08,2026-01-19",basis:"TEST sourced planned installation",source_url:source});
    await scenario.getByRole("button",{name:"Calculate and save candidate"}).click();
    await ensure("h2","TEST-MODULES TEST modules · 1 · Candidate");
    estimate=await find("crew_estimate_versions","opportunity_id",opportunity.id);
    assert.equal(Number(estimate.crew_days),20);assert.equal(estimate.workdays,10);assert.equal(Number(estimate.direct_cents),9800000);
    await fill(form("Record candidate review"),{evidence_url:source});
    await form("Record candidate review").getByRole("button",{name:"Record candidate review"}).click();
    const publish=form("Publish direct cost candidate");
    await publish.locator('[name="confirm"]').check();
    await publish.getByRole("button",{name:"Publish direct cost candidate"}).click();
    const carry=form("Carry reviewed direct cost");
    await carry.locator('[name="confirm"]').check();
    await carry.getByRole("button",{name:"Carry reviewed direct cost"}).click();
    await page.getByText("Current reviewed line carry",{exact:true}).waitFor();
    const {data:current,error}=await db.from("bid_sheet_lines").select("carry_bidder_id,install").eq("id",line.id).single();
    assert.ifError(error);assert(current.carry_bidder_id);assert.equal(current.install,"self");
    await page.getByText("Calendar forecast: 2026-01-05 to 2026-01-20",{exact:false}).waitFor();
    await page.locator("summary").filter({hasText:"Reviewed field production evidence"}).click();
    const actual=form("Record reviewed field evidence");
    await fill(actual,{event_on:"2026-01-05",produced_quantity:"400",crew_shifts:"1",human_hours:"70",source,reference:"TEST shift 1",
      conditions:"TEST synthetic conditions",review_source:source});
    await actual.getByLabel("Actual direct cost ($)").fill("4900");
    await actual.getByRole("button",{name:"Record reviewed field evidence"}).click();
    await page.getByText("70 human hours",{exact:false}).waitFor();
    await page.screenshot({path:"horizon-browser-artifacts/rapid-crew-estimate.png"});
  });

  if(crew)await check("Rapid scenario 4: hybrid candidate splits quantity without replacing existing carry",async()=>{
    await page.goto(route("/bd/opportunities/"+opportunity.id+"/crew-estimating"));
    const scenario=form("Calculate and save candidate");
    await scenario.locator('[name="line"]').selectOption(line.id);
    await scenario.locator('[name="crew"]').selectOption(crew.id);
    await fill(scenario,{revision:"2",total:"8000",self:"4000",count:"2",factor:"1",subcontract:"50000",subcontract_source:source,basis:"TEST hybrid split",source_url:source});
    await scenario.getByRole("button",{name:"Calculate and save candidate"}).click();
    await ensure("h2","TEST-MODULES TEST modules · 2 · Candidate");
    const hybrid=await find("crew_estimate_versions","opportunity_id",opportunity.id);
    assert.equal(Number(hybrid.direct_cents),9900000);assert.equal(hybrid.workdays,5);
  });

  await check("Rapid scenario 5: dedicated utility case tracks unresolved study and blocks authorization",async()=>{
    application=await seed("service_permits",{engagement_id:engagement.id,identifier:"TEST-U",title:"TEST Utility Application",jurisdiction:"TEST Utility",
      research_url:source,verified_on:"2020-01-01",requirements:"TEST application and study",submission_owner:"TEST coordinator",
      start_on:"2020-01-01",review_days:20,created_by:activeReviewerId});
    await page.goto(route("/bd/engagements/"+engagement.id+"/interconnection"));
    const register=form("Link utility application");
    await register.locator('[name="permit"]').selectOption(application.id);
    await fill(register,{utility:"TEST Utility",territory:"TEST territory",application_type:"TEST application",poi:"Unknown",requirements_source:source,verified_on:"2020-01-01"});
    await register.getByRole("button",{name:"Link utility application"}).click();
    await ensure("h2","TEST Utility · TEST-U");
    await page.goto(route("/bd/engagements/"+engagement.id+"/requirements"));
    const template=form("Save requirement version");
    await template.locator('[name="kind"]').selectOption("utility");
    await template.locator('[name="item_kind"]').selectOption("impact_study");
    await fill(template,{authority:"TEST Utility",revision:"TEST1",source,verified:"2020-01-01",expires:"2027-12-31",
      applicability:"TEST application type",title:"TEST required impact study",party:"TEST Utility"});
    await template.getByRole("button",{name:"Save requirement version"}).click();
    await ensure("summary","TEST Utility · utility · TEST1");
    await page.goto(route("/bd/engagements/"+engagement.id+"/interconnection"));
    await ensure("h3","Matching reviewed requirements");
    await page.locator("summary").filter({hasText:"TEST Utility · TEST1"}).click();
    const apply=form("Populate reviewed checklist");
    await apply.locator('[name="confirm"]').check();
    await apply.getByRole("button",{name:"Populate reviewed checklist"}).click();
    await ensure("strong","TEST required impact study");
    const applicationRevision=await seed("service_permit_events",{permit_id:application.id,kind:"application",event_on:"2020-01-01",reference:"TEST application revision",notes:"TEST revised parameters",source_url:source,created_by:activeReviewerId});
    await page.reload();await page.locator("summary").filter({hasText:"Application parameter revisions"}).click();
    const parameterForm=form("Retain application parameters");await parameterForm.locator('[name="application"]').selectOption(applicationRevision.id);
    await fill(parameterForm,{revision:"TEST R1",poi:"TEST sourced POI",mw_ac:"4",mw_dc:"5",export_mw:"4",note:"TEST reviewed parameter revision",source});
    await parameterForm.getByRole("button",{name:"Retain application parameters"}).click();
    await ensure("summary","Application parameter revisions · TEST R1");

    await page.locator("summary").filter({hasText:"Record utility event"}).click();
    const event=form("Record event");
    await event.locator('[name="kind"]').selectOption("authorization");
    await fill(event,{date:"2020-01-02",reference:"TEST prohibited authorization",note:"Synthetic attempt",source});
    await event.getByRole("button",{name:"Record event"}).click();
    await event.getByRole("alert").waitFor();
    assert.match(await event.getByRole("alert").innerText(),/Current utility application revision has not been submitted|Resolve required studies/);
    const utilityCsv=await page.request.get(route("/bd/engagements/"+engagement.id+"/interconnection/client"));
    assert.equal(utilityCsv.status(),200);
    assert.match(await utilityCsv.text(),/TEST Utility/);
    await page.screenshot({path:"horizon-browser-artifacts/rapid-utility-blocked.png"});
  });

  await check("Rapid integrated schedule: crew CPM, reviewed GC carry and stale-source control",async()=>{
    await page.goto(route("/bd/engagements/"+engagement.id+"/precon-schedule"));
    const schedule=form("Calculate and freeze schedule");
    await fill(schedule,{revision:"TEST linked schedule",start_on:"2026-01-05",review_url:source});
    const first=schedule.locator("fieldset").first();
    const permitOption=await first.locator('select[name="source_key"] option').filter({hasText:"permit · TEST Utility Application"}).getAttribute("value");
    await first.locator('[name="source_key"]').selectOption(permitOption);
    await schedule.getByRole("button",{name:"Add schedule task"}).click();
    const second=schedule.locator("fieldset").nth(1);
    const crewOption=await second.locator('select[name="source_key"] option').filter({hasText:"crew · Crew estimate 1"}).getAttribute("value");
    await second.locator('[name="source_key"]').selectOption(crewOption);await second.locator('[name="phase"]').selectOption("construction");
    await fill(second,{predecessors:"1",crew_limit:"2",estimate_code:"TEST-MODULES"});
    await schedule.getByRole("button",{name:"Calculate and freeze schedule"}).click();
    await page.getByText("TEST linked schedule · Reviewed",{exact:true}).waitFor();
    const reviewed=await find("precon_schedule_versions","engagement_id",engagement.id);assert.equal(Number(reviewed.weeks.construction),2);assert(reviewed.forecast[1].start>reviewed.forecast[0].finish);
    const gc=form("Apply reviewed GC phase durations");await gc.locator('[name="confirm"]').check();await gc.getByRole("button",{name:"Apply reviewed GC phase durations"}).click();
    await page.getByRole("button",{name:"Apply reviewed GC phase durations"}).waitFor();
    const {data:sheetAfter,error}=await db.from("bid_sheets").select("construction_weeks").eq("opportunity_id",opportunity.id).single();assert.ifError(error);assert.equal(Number(sheetAfter.construction_weeks),2);
    await page.screenshot({path:"horizon-browser-artifacts/rapid-integrated-schedule.png",fullPage:true});
  });
  await check("Rapid scenario 6: pre-award SOV reconciliation and blocked client manifest",async()=>{
    await page.goto(route("/bd/engagements/"+engagement.id+"/handoff"));
    const financial=form("Freeze reviewed scenario");
    await fill(financial,{revision:"1",owner_budget:"10000",owner_terms:"30",owner_retainage:"10",retainage_month:"2026-05",
      schedule_source:source,budget_source:source,review_source:source,label:"TEST owner SOV",period:"2026-01",owner:"10000",cost:"8000",
      cost_terms:"0",cost_retainage:"5",line_source:source});
    await financial.getByRole("button",{name:"Freeze reviewed scenario"}).click();
    await ensure("summary","1 · epc");
    finance=await find("preaward_financial_versions","engagement_id",engagement.id);
    const handoff=form("Freeze handoff review");
    await handoff.locator('[name="finance"]').selectOption(finance.id);
    await fill(handoff,{handoff_revision:"1",recipient:"TEST Receiving EPC",scope_review:source,drawing_review:source,procurement_review:source,
      risk_review:source,client_summary:"TEST Open utility and review items"});
    await handoff.getByRole("button",{name:"Freeze handoff review"}).click();
    await ensure("h2","1 · TEST Receiving EPC · Blocked");
    handoffHref=await page.getByRole("link",{name:"Download owner-facing manifest"}).getAttribute("href");
    const response=await page.request.get(route(handoffHref));
    assert.equal(response.status(),200);
    const body=await response.text();
    assert.match(body,/"readiness":"blocked"|"readiness": "blocked"/);
    assert.doesNotMatch(body,/cost_cents|cost_terms|800000|margin/);
    await page.locator("summary").filter({hasText:"1 · epc"}).click();
    await page.locator("summary").filter({hasText:"Record actual receipt or payout"}).click();
    const cashActual=form("Record actual cash");
    await fill(cashActual,{event_on:"2026-02-01",amount:"1000",source_url:source,source_ref:"TEST partial owner receipt"});
    await cashActual.getByRole("button",{name:"Record actual cash"}).click();
    await page.getByText("Actual receipts $1,000.00",{exact:false}).waitFor();
    const manifestCsv=await page.request.get(route(handoffHref+"?format=csv"));
    assert.equal(manifestCsv.status(),200);assert.match(await manifestCsv.text(),/Owner construction budget/);
    await page.screenshot({path:"horizon-browser-artifacts/rapid-handoff.png"});
  });

  await check("Rapid scenario 6: complete scoped EPC through approved proposal, current schedule and ready owner handoff",async()=>{
    // Test-only authority evidence is retained on this same site. Lifecycle transitions are exercised through the app.
    const utilityCase=await find("service_interconnection_cases","permit_id",application.id);
    const revision=await find("service_utility_application_revisions","case_id",utilityCase.id);
    for(const kind of ["research","ahj_meeting","portal_audit","signatures","schedule_confirmed"]){
      await seed("service_permit_events",{permit_id:application.id,kind,event_on:"2020-01-01",reference:"TEST "+kind,notes:"TEST retained protocol evidence",source_url:source,created_by:activeReviewerId});
    }
    await seed("service_permit_checklist",{permit_id:application.id,title:"TEST complete utility submission checklist",required:true,evidence_url:source,verified_on:"2020-01-01",created_by:activeReviewerId});
    const checklist=await db.from("service_permit_checklist").update({evidence_url:source,verified_on:"2020-01-01"}).eq("permit_id",application.id);assert.ifError(checklist.error);
    await page.goto(route("/bd/engagements/"+engagement.id+"/permits"));
    const transition=async(status,reference,expected,applicationId=null)=>{
      const summary=page.locator("summary").filter({hasText:/^Record permit status evidence$/});
      if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();
      const lifecycle=form("Save lifecycle status");await lifecycle.locator('[name="status"]').selectOption(status);
      await fill(lifecycle,{event_on:"2020-01-05",source_url:source,reference,notes:"TEST actual isolated lifecycle evidence"});
      if(applicationId)await lifecycle.locator('[name="application_id"]').selectOption(applicationId);
      await lifecycle.locator('[name="confirm_status"]').check();await lifecycle.getByRole("button",{name:"Save lifecycle status"}).click();
      await page.getByText(expected,{exact:true}).first().waitFor();
    };
    await transition("ready","TEST submission ready","Submission ready");await transition("submitted","TEST submitted","Submitted",revision.permit_application_id);await transition("agency_review","TEST utility reviewing","Agency review");
    await page.goto(route("/bd/engagements/"+engagement.id+"/interconnection"));
    const requirement=await find("service_utility_requirements","case_id",utilityCase.id);
    const recordEvent=async(kind,reference,requirementId=null,amount=null)=>{
      const summary=page.locator("summary").filter({hasText:"Record utility event"});if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();
      const event=form("Record event");await event.locator('[name="kind"]').selectOption(kind);
      await fill(event,{date:"2020-01-06",reference,note:"TEST retained utility evidence",source});
      if(requirementId)await event.locator('[name="requirement"]').selectOption(requirementId);
      if(amount!==null)await event.locator('[name="amount"]').fill(amount);
      await event.getByRole("button",{name:"Record event"}).click();await ensure("strong",reference);
    };
    await recordEvent("deposit","TEST utility deposit",null,"1200.00");await recordEvent("study_fee","TEST utility study fee",null,"345.67");
    await recordEvent("requirement_resolved","TEST study resolved current revision",requirement.id);await recordEvent("authorization","TEST utility authorization");
    await page.getByText("Authorization recorded",{exact:true}).waitFor();
    await page.goto(route("/bd/engagements/"+engagement.id+"/permits"));await transition("approved","TEST actual approval","Approved");
    const utilityEvidence=await seed("engineering_site_records",{engagement_id:engagement.id,kind:"interconnection",title:"TEST reviewed utility authorization",notes:"TEST isolated utility authorization",source_url:source,status:"verified",reviewed_on:"2020-01-06",created_by:activeReviewerId});
    const intake=await db.from("engineering_site_records").select("id").eq("engagement_id",engagement.id).eq("kind","intake").single();assert.ifError(intake.error);
    const layout=await find("feasibility_layout_evidence","engagement_id",engagement.id);
    await page.goto(route("/bd/engagements/"+engagement.id+"/feasibility"));
    const assessment=form("Record reviewed revision");
    await assessment.locator('[name="layout"]').selectOption(layout.id);
    await fill(assessment,{revision:"2",address:"TEST Synthetic address",latitude:"40",longitude:"-75",parcel_ids:"TEST parcel",size_basis:"TEST reviewed planning size",rationale:"TEST advance after utility authorization",layout_note:"TEST concept layout",planning_note:"TEST reviewed planning assumptions",review_url:source,next_steps:"TEST complete scoped procurement and delivery"});
    await assessment.locator('[name="decision"]').selectOption("advance");await assessment.locator('[name="utility_capacity"]').selectOption("documented");
    for(const factor of ["size_fit","incentive","environmental","interconnection","site_control","zoning","community","floodplain"])await assessment.locator(`[name="reason_${factor}"]`).fill("TEST scoped reviewed evidence and assumptions.");
    await assessment.locator('[name="rating_interconnection"]').selectOption("green");
    for(const id of [intake.data.id,utilityEvidence.id])await assessment.locator(`[name="source"][value="${id}"]`).check();
    await assessment.getByRole("button",{name:"Record reviewed revision"}).click();await ensure("h2","TEST Synthetic address · 2");
    await page.goto(route("/bd/engagements/"+engagement.id+"/delivery"));
    const {data:milestones,error:milestoneError}=await db.from("service_engagement_milestones").select("milestone_key,label,status").eq("engagement_id",engagement.id);assert.ifError(milestoneError);
    for(const milestone of milestones.filter(m=>m.status!=="verified")){
      const summary=page.locator("summary").filter({has:page.getByText(milestone.label,{exact:true})});await summary.click();
      const milestoneForm=page.locator("details").filter({has:summary}).locator("form");await milestoneForm.locator('[name="status"]').selectOption("verified");
      await fill(milestoneForm,{assigned_to:"TEST reviewer",due_on:"2026-06-01",evidence_url:source,note:"TEST completed scoped delivery"});
      await milestoneForm.getByRole("button",{name:"Save milestone"}).click();await summary.filter({hasText:/Verified/}).waitFor();
    }
    const estimateSheet=await find("bid_sheets","opportunity_id",opportunity.id);
    await page.goto(route("/bd/engagements/"+engagement.id+"/precon-schedule"));
    const integrated=form("Calculate and freeze schedule");await fill(integrated,{revision:"TEST EPC current schedule",start_on:"2026-01-05",review_url:source});
    for(let i=0;i<4;i++){
      if(i>0)await integrated.getByRole("button",{name:"Add schedule task"}).click();const row=integrated.locator("fieldset").nth(i);
      if(i<3){const label=["permit · TEST Utility Application","procurement · TEST long lead package","crew · Crew estimate 1"][i];const option=await row.locator('select[name="source_key"] option').filter({hasText:label}).getAttribute("value");assert(option);await row.locator('[name="source_key"]').selectOption(option);}
      else await fill(row,{label:"TEST GC site management",duration:"10",source_url:source});
      if(i>0)await fill(row,{predecessors:i===3?"2":String(i)});
      if(i>=2){await row.locator('[name="phase"]').selectOption("construction");await fill(row,{estimate_code:i===2?"TEST-MODULES":"A-1"});}
      if(i===2)await fill(row,{crew_limit:"2"});
    }
    await integrated.getByRole("button",{name:"Calculate and freeze schedule"}).click();await page.getByText("TEST EPC current schedule · Reviewed",{exact:true}).waitFor();
    const currentSchedule=await find("precon_schedule_versions","engagement_id",engagement.id);assert.equal(currentSchedule.revision,"TEST EPC current schedule");
    const revisionArticle=page.locator("article").filter({has:page.getByText("TEST EPC current schedule · Reviewed",{exact:true})});
    const apply=revisionArticle.locator("form");await apply.locator('[name="confirm"]').check();await apply.getByRole("button",{name:"Apply reviewed GC phase durations"}).click();await apply.locator('[name="confirm"]').waitFor();await page.waitForFunction(()=>!document.querySelector("article form input[name=confirm]:checked"));
    const applied=await db.from("bid_sheets").select("precon_weeks,construction_weeks,closeout_weeks,notes").eq("id",estimateSheet.id).single();assert.ifError(applied.error);assert(applied.data.notes.includes(currentSchedule.id));assert.equal(Number(applied.data.construction_weeks),Number(currentSchedule.weeks.construction));
    await page.goto(route("/bd/opportunities/"+opportunity.id+"/proposals"));await page.locator("summary").filter({hasText:"Freeze current estimate"}).click();
    const frozen=form("Create frozen draft");await frozen.locator('[name="revision_type"]').selectOption("final");await frozen.locator('[name="equipment_basis"]').selectOption("epc_furnished");
    await fill(frozen,{expected_decision_date:"2027-01-15",client_scope:"TEST scoped EPC planning and reviewed construction estimate",valid_until:"2027-12-31",client_schedule:"TEST current integrated schedule",client_clarifications:"TEST scoped delivery",exclusions:"TEST licensed engineering production excluded from this contracted scope"});
    await frozen.getByRole("button",{name:"Create frozen draft"}).click();await page.getByRole("button",{name:"Request review"}).waitFor();
    const draft=await find("bd_proposal_drafts","opportunity_id",opportunity.id);assert.equal(draft.revision_type,"final");assert(Number(draft.price)>0);
    await form("Request review").getByRole("button",{name:"Request review"}).click();await page.getByRole("button",{name:"Approve price"}).waitFor();
    const evidenceForms=form("Record price evidence");while(await evidenceForms.count()){
      const evidence=evidenceForms.first();await fill(evidence,{source_url:source,review_note:"TEST reviewed frozen source, direct crew cost and GC reconciliation"});
      const prior=await page.getByRole("link",{name:"Reviewed evidence",exact:true}).count();await evidence.getByRole("button",{name:"Record price evidence"}).click();await page.waitForFunction(n=>Array.from(document.querySelectorAll("a")).filter(a=>a.textContent==="Reviewed evidence").length>n,prior);
    }
    await form("Approve price").getByRole("button",{name:"Approve price"}).click();
    await page.getByText(/final \/ approved/).waitFor();
    approvedProposalId=draft.id;const approved=await db.from("bd_proposal_drafts").select("status,price").eq("id",draft.id).single();assert.ifError(approved.error);assert.equal(approved.data.status,"approved");
    const submission=page.locator("form").filter({has:page.locator(`input[id="date_${draft.id}"]`)});await fill(submission,{submitted_on:new Date().toLocaleDateString("en-CA",{timeZone:"America/New_York"}),proposal_url:source});
    await submission.locator('[name="confirm_submitted"]').check();await submission.getByRole("button",{name:"Record actual submission"}).click();await page.getByText(/final \/ submitted/).waitFor();
    await page.goto(route(`/bd/opportunities/${opportunity.id}/proposals/${draft.id}/print`));
    await page.getByRole("heading",{name:"EPC proposal summary"}).waitFor();
    await page.pdf({path:"horizon-browser-artifacts/rapid-approved-proposal.pdf",format:"Letter",printBackground:true});
    assert((await readFile("horizon-browser-artifacts/rapid-approved-proposal.pdf")).subarray(0,4).equals(Buffer.from("%PDF")));
    await page.goto(route("/bd/engagements/"+engagement.id+"/handoff"));
    const financial=form("Freeze reviewed scenario");await financial.locator('[name="schedule_version_id"]').selectOption(currentSchedule.id);await financial.locator('[name="proposal_id"]').selectOption(draft.id);
    await fill(financial,{revision:"TEST final EPC finance",owner_terms:"30",owner_retainage:"10",retainage_month:"2027-12",schedule_source:source,budget_source:source,review_source:source});
    const rows=financial.locator("fieldset");for(let index=0;index<await rows.count();index++){
      const row=rows.nth(index),owner=Number(await row.locator('[name="owner"]').inputValue());
      if(!await row.locator('[name="period"]').inputValue())await row.locator('[name="period"]').fill("2027-03");
      await fill(row,{cost:String(Math.round(owner*80)/100),cost_terms:"30",cost_retainage:"5",line_source:source});
    }
    await financial.getByRole("button",{name:"Freeze reviewed scenario"}).click();await ensure("summary","TEST final EPC finance · epc");
    const currentFinance=await find("preaward_financial_versions","engagement_id",engagement.id);assert.equal(currentFinance.proposal_source_id,draft.id);assert.equal(currentFinance.schedule_version_id,currentSchedule.id);assert.equal(Number(currentFinance.owner_budget_cents),Math.round(Number(draft.price)*100));
    const handoff=form("Freeze handoff review");await handoff.locator('[name="finance"]').selectOption(currentFinance.id);
    await fill(handoff,{handoff_revision:"TEST EPC reviewed",recipient:"TEST receiving EPC",scope_review:source,drawing_review:source,procurement_review:source,risk_review:source,client_summary:"TEST scoped preconstruction received and reviewed; engineering production excluded."});
    await handoff.getByRole("button",{name:"Freeze handoff review"}).click();await ensure("h2","TEST EPC reviewed · TEST receiving EPC · Reviewed package");
    const positive=await find("preaward_handoff_versions","engagement_id",engagement.id);assert.equal(positive.snapshot.readiness,"reviewed_package");assert.equal(positive.snapshot.schedule_ready,true);assert.equal(positive.snapshot.feasibility_ready,true);assert.equal(positive.snapshot.proposal_ready,true);assert.equal(positive.snapshot.pending_utility,0);assert.doesNotMatch(JSON.stringify(positive.snapshot),/cost_cents|cost_terms|margin_pct/);
    const manifest=await page.request.get(route("/bd/engagements/"+engagement.id+"/handoff/"+positive.id+"/export?format=csv"));
    assert.equal(manifest.status(),200);const csv=await manifest.text();assert.match(csv,/"Feasibility revision","2"/);assert.match(csv,/"Feasibility decision","advance"/);assert.doesNotMatch(csv,/cost_cents|cost_terms|margin_pct/);
    await page.screenshot({path:"horizon-browser-artifacts/rapid-epc-ready-handoff.png",fullPage:true});
  });

  await check("Rapid scenario 7: contracted capacity allocation inside portfolio",async()=>{
    portfolio=await seed("bd_portfolios",{company_id:client.id,name:"TEST Rapid Partner portfolio"});
    const {error:linkError}=await db.from("bd_opportunities").update({portfolio_id:portfolio.id}).eq("id",opportunity.id);
    assert.ifError(linkError);
    const catalog=await seed("service_catalog_versions",{operating_company:"AMH",service_code:"commercial",name:"TEST retainer catalog",revision:"1",
      scope:"TEST scope",inclusions:"TEST included",exclusions:"TEST excluded",deliverables:"TEST package",evidence_url:source,created_by:activeReviewerId});
    const fee=await seed("service_fee_revisions",{engagement_id:engagement.id,catalog_version_id:catalog.id,revision:"TEST signed fixture",purpose:"base",
      mode:"retainer",term_months:6,base_fee_cents:100000,hours:1,labor_rate_cents:100,partner_cents:0,other_cost_cents:0,
      basis:"Synthetic approved fixture for capacity QA",evidence_url:source,status:"active",created_by:activeReviewerId});
    await page.goto(route(`/bd/engagements/${engagement.id}/proposal`));
    await page.getByRole("link",{name:"Download proposal draft (PDF)"}).first().waitFor();
    const serviceProposal=await page.request.get(route(`/bd/engagements/${engagement.id}/proposal/${fee.id}/pdf`));
    assert.equal(serviceProposal.status(),200);
    const serviceProposalBytes=await serviceProposal.body();
    assert(serviceProposalBytes.subarray(0,4).equals(Buffer.from("%PDF")));
    await writeFile("horizon-browser-artifacts/rapid-professional-proposal.pdf",serviceProposalBytes);
    await page.goto(route("/bd/portfolios/"+portfolio.id+"/capacity?company=AMH&period=2026-01"));
    const entitlement=form("Record contracted entitlement");
    await entitlement.locator('[name="fee"]').selectOption(fee.id);
    await fill(entitlement,{limit:"20",start:"2026-01",agreement:source});
    await entitlement.getByRole("button",{name:"Record contracted entitlement"}).click();
    await ensure("h2","hours · TEST signed fixture · active");
    await page.locator("summary").filter({hasText:"Allocate capacity"}).click();
    const allocation=form("Save planned allocation");
    await allocation.locator('[name="engagement"]').selectOption(engagement.id);
    await fill(allocation,{task:"TEST task",assigned_to:"TEST person",units:"15",traditional:"18",assisted:"12",source,reference:"TEST allocation"});
    await allocation.getByRole("button",{name:"Save planned allocation"}).click();
    await ensure("summary","TEST task · 15 hours");
    await page.locator("summary").filter({hasText:"Record team availability revision"}).click();
    const availability=form("Record availability");
    await fill(availability,{person:"TEST person",revision:"1",hours:"12",source});
    await availability.getByRole("button",{name:"Record availability"}).click();
    await page.locator("summary").filter({hasText:"TEST task · 15 hours"}).click();
    const usage=form("Record actual usage");
    await fill(usage,{units:"16",source,reference:"TEST actual usage",actual_hours:"14",completed_on:"2026-01-20",rework_rounds:"1"});
    await usage.getByRole("button",{name:"Record actual usage"}).click();
    await page.getByText("Actual human hours 14",{exact:false}).waitFor();
    await page.locator("summary").filter({hasText:"Record role cost forecast"}).click();
    const roleForecast=form("Save role forecast");await fill(roleForecast,{role:"TEST estimator",traditional:"18",assisted:"12",rate:"10",rate_source:source,evidence:source,reference:"TEST role plan"});
    await roleForecast.locator('[name="confirm"]').check();await roleForecast.getByRole("button",{name:"Save role forecast"}).click();
    await page.getByText("TEST estimator · plan",{exact:false}).waitFor();
    await page.locator("summary").filter({hasText:"Record reviewed actual role cost"}).click();
    const roleActual=form("Post reviewed role actual");await fill(roleActual,{role:"TEST estimator",actual:"14",rate:"10",rate_source:source,evidence:source,reference:"TEST role ledger",posted_on:"2026-01-20"});
    await roleActual.locator('[name="confirm"]').check();await roleActual.getByRole("button",{name:"Post reviewed role actual"}).click();
    await page.getByText("Actual labor $140.00",{exact:false}).waitFor();

    const capacityExport=await page.request.get(route("/bd/portfolios/"+portfolio.id+"/capacity/client?company=AMH&period=2026-01"));
    assert.equal(capacityExport.status(),200);const clientCapacity=await capacityExport.text();
    assert.match(clientCapacity,/"Portfolio total","20.00","0.00","16.00","16.00","4.00"/);
    assert.doesNotMatch(clientCapacity,/TEST person|TEST task|example.invalid|TEST actual usage/);
    const otherCompanyExport=await page.request.get(route("/bd/portfolios/"+portfolio.id+"/capacity/client?company=AHC&period=2026-01"));
    assert.equal(otherCompanyExport.status(),200);assert.doesNotMatch(await otherCompanyExport.text(),/Portfolio total/);
    const secondSite=await seed("bd_opportunities",{name:"TEST Rapid second retainer site",company_id:client.id,portfolio_id:portfolio.id,stage:"lead",state:"DE",next_follow_up_date:"2027-01-15"});
    const secondEngagement=await seed("service_engagements",{opportunity_id:secondSite.id,engagement_type:"rapid_precon",operating_company:"AMH",service_codes:["commercial","sourcing"],created_by:activeReviewerId});
    await page.reload();await page.locator("summary").filter({hasText:"Allocate capacity"}).click();
    const secondAllocation=form("Save planned allocation");await secondAllocation.locator('[name="engagement"]').selectOption(secondEngagement.id);
    await fill(secondAllocation,{task:"TEST second site scope",assigned_to:"TEST second person",units:"5",source,reference:"TEST second plan"});await secondAllocation.getByRole("button",{name:"Save planned allocation"}).click();
    await secondAllocation.getByRole("alert").getByText(/Monthly entitlement exceeded/).waitFor();
    await fill(secondAllocation,{units:"4"});await secondAllocation.getByRole("button",{name:"Save planned allocation"}).click();await ensure("summary","TEST second site scope · 4 hours");
    const consolidated=await page.request.get(route("/bd/portfolios/"+portfolio.id+"/capacity/client?company=AMH&period=2026-01"));assert.equal(consolidated.status(),200);assert.match(await consolidated.text(),/"Portfolio total","20.00","4.00","16.00","20.00","0.00"/);
    await page.screenshot({path:"horizon-browser-artifacts/rapid-capacity.png",fullPage:true});
    const nextMonth=await page.request.get(route("/bd/portfolios/"+portfolio.id+"/capacity/client?company=AMH&period=2026-02"));assert.equal(nextMonth.status(),200);assert.match(await nextMonth.text(),/"Portfolio total","20.00","0.00","0.00","0.00","20.00"/);

  });

  if(portfolio)await check("Rapid scenario 8: developer independent cost plan and portfolio report",async()=>{
    await page.goto(route("/bd/engagements/"+engagement.id+"/handoff"));
    const financial=form("Freeze reviewed scenario");
    await financial.locator('[name="perspective"]').selectOption("developer");
    const currentSchedule=await find("precon_schedule_versions","engagement_id",engagement.id);
    await financial.locator('[name="schedule_version_id"]').selectOption(currentSchedule.id);
    await fill(financial,{revision:"2",owner_budget:"12000",owner_terms:"30",owner_retainage:"0",retainage_month:"2026-05",
      schedule_source:source,budget_source:source,review_source:source,label:"TEST independent plan",period:"2026-01",owner:"12000",cost:"10000",
      cost_terms:"0",cost_retainage:"0",line_source:source});
    await financial.getByRole("button",{name:"Freeze reviewed scenario"}).click();
    await ensure("summary","2 · developer");
    const developerFinance=await find("preaward_financial_versions","engagement_id",engagement.id);
    const developerHandoff=form("Freeze handoff review");await developerHandoff.locator('[name="finance"]').selectOption(developerFinance.id);
    await fill(developerHandoff,{handoff_revision:"TEST developer ready",recipient:"TEST developer owner",scope_review:source,drawing_review:source,procurement_review:source,risk_review:source,client_summary:"TEST developer cost plan and independent advisory bid comparison"});
    await developerHandoff.getByRole("button",{name:"Freeze handoff review"}).click();await ensure("h2","TEST developer ready · TEST developer owner · Reviewed package");
    const manifest=await find("preaward_handoff_versions","engagement_id",engagement.id);assert.equal(manifest.snapshot.developer_review_current,true);assert.equal(manifest.snapshot.developer_bid_review.bids.length,2);assert.equal(manifest.snapshot.owner_budget_cents,1200000);assert.doesNotMatch(JSON.stringify(manifest.snapshot),/cost_cents|cost_terms|margin_pct/);
    await page.screenshot({path:"horizon-browser-artifacts/rapid-developer-ready-handoff.png",fullPage:true});

    await page.goto(route("/bd/portfolios/"+portfolio.id+"/report?company=AMH"));
    await page.getByRole("heading",{name:"TEST Rapid Partner portfolio delivery report"}).waitFor();
    await page.screenshot({path:"horizon-browser-artifacts/rapid-developer-portfolio.png"});
  });

  await check("Rapid cross-client report IDs cannot be reused across independent sites",async()=>{
    const otherClient=await seed("bd_companies",{name:"TEST unrelated Rapid client",company_type:"Developer",relationship_stage:"not_contacted",next_touch_date:"2027-01-15",created_by:activeReviewerId});
    const otherOpportunity=await seed("bd_opportunities",{company_id:otherClient.id,name:"TEST unrelated client site",stage:"lead",state:"DE",next_follow_up_date:"2027-01-15"});
    const otherEngagement=await seed("service_engagements",{opportunity_id:otherOpportunity.id,engagement_type:"rapid_precon",operating_company:"AMH",service_codes:["commercial","feasibility","sourcing"],created_by:activeReviewerId});
    for(const href of [reviewPdfHref,handoffHref,developerExportHref]){
      assert(href,"Expected retained client-safe export");
      const own=await page.request.get(route(href));assert.equal(own.status(),200);assert.match(own.headers()["cache-control"]??"",/no-store/);
      const crossed=await page.request.get(route(href.replace(engagement.id,otherEngagement.id)));assert.equal(crossed.status(),404);
    }
    const wrongPortfolio=await db.from("bd_opportunities").update({portfolio_id:portfolio.id}).eq("id",otherOpportunity.id);assert(wrongPortfolio.error,"Cross-client portfolio assignment must fail at the database boundary");
  });

  await check("Five isolated Rapid project types and lifecycle screens",async()=>{
    await page.setViewportSize({width:1440,height:1000});
    const serviceSet=["commercial","feasibility","engineering","production","permitting","sourcing","reporting","oversight"];
    const fixtures=[
      {slug:"solar",name:"TEST Rapid Solar-only",solar:5,storage:null,services:serviceSet},
      {slug:"storage",name:"TEST Rapid Battery",solar:null,storage:20,services:serviceSet},
      {slug:"hybrid",name:"TEST Rapid Hybrid",solar:8,storage:16,services:serviceSet},
      {slug:"professional",name:"TEST Rapid Professional Services",solar:4,storage:null,services:["commercial","feasibility","engineering","production","reporting"]},
      {slug:"epc",name:"TEST Rapid EPC Preconstruction",solar:20,storage:40,services:serviceSet},
    ];
    for(const fixture of fixtures){
      const opp=await seed("bd_opportunities",{name:fixture.name,company_id:client.id,stage:"lead",state:"DE",size_mw_dc:fixture.solar,size_mwh:fixture.storage,next_follow_up_date:"2027-01-15"});
      const rapid=await seed("service_engagements",{opportunity_id:opp.id,engagement_type:"rapid_precon",operating_company:"AMH",service_codes:fixture.services,created_by:activeReviewerId});
      const root="/bd/engagements/"+rapid.id;
      const technology=fixture.solar&&fixture.storage?"Solar and battery":fixture.solar?"Solar":"Battery";
      const facts={project_name:fixture.name,address:"TEST synthetic project location",technology,...(fixture.solar?{solar_dc_mw:String(fixture.solar)}:{}),...(fixture.storage?{storage_mwh:String(fixture.storage)}:{})};
      const sourceName=`TEST-${fixture.slug}-RFP.xlsx`;
      const book=XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([
        [`Project name: ${fixture.name}`],[`Site address: ${facts.address}`],[`Technology: ${technology}`],
        ...(fixture.solar?[[`Solar target: ${fixture.solar} MWdc`]]:[]),...(fixture.storage?[[`Battery target: ${fixture.storage} MWh`]]:[]),
        ["Scope of work: preliminary desktop feasibility and reviewed planning assessment"],
      ]),"RFP basis");
      await page.goto(route(root+"/intake"));
      await page.locator("summary").filter({hasText:"Upload RFP drawings and quantity documents"}).click();
      const uploadForm=form("Upload");
      await uploadForm.locator('[name="file"]').setInputFiles({name:sourceName,mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:XLSX.write(book,{type:"buffer",bookType:"xlsx"})});
      await uploadForm.getByRole("button",{name:"Upload",exact:true}).click();
      await page.getByText("1 of 1 file uploaded",{exact:false}).waitFor();
      const doc=await find("takeoff_sources","opportunity_id",opp.id);
      if(fixture===fixtures[0]){
        // Folder upload: subfolders kept in the name, unreadable types listed, lock files ignored.
        const folderDir=await mkdtemp(join(tmpdir(),"rfp-folder-"));
        await mkdir(join(folderDir,"TEST RFP","Civil"),{recursive:true});
        await writeFile(join(folderDir,"TEST RFP","Civil","TEST grading notes.csv"),"Notes\nTEST folder upload, civil\n");
        await writeFile(join(folderDir,"TEST RFP","TEST cover.csv"),"Project,TEST\n");
        await writeFile(join(folderDir,"TEST RFP","Civil","TEST plan.dwg"),"not readable");
        await writeFile(join(folderDir,"TEST RFP","~$TEST cover.csv"),"lock");
        await uploadForm.locator('input[webkitdirectory]').setInputFiles(join(folderDir,"TEST RFP"));
        await page.getByText("2 files ready, 1 skipped",{exact:false}).waitFor();
        await page.getByRole("button",{name:"Upload 2 files",exact:true}).click();
        await page.getByText("2 of 2 files uploaded",{exact:false}).waitFor();
        await page.getByText("Skipped 1 file the intake cannot read",{exact:false}).waitFor();
        const names=(await db.from("takeoff_sources").select("file_name").eq("opportunity_id",opp.id)).data.map(r=>r.file_name);
        assert(names.includes("TEST RFP/Civil/TEST grading notes.csv"),"folder upload keeps the subfolder path: "+names.join(" | "));
        assert(names.includes("TEST RFP/TEST cover.csv"));
        assert(!names.some(n=>/dwg|~\$/.test(n)),"unreadable and lock files are not uploaded");
        // The same folder again: identical files are recognised and not stored twice.
        await uploadForm.locator('input[webkitdirectory]').setInputFiles(join(folderDir,"TEST RFP"));
        await page.getByRole("button",{name:"Upload 2 files",exact:true}).click();
        await page.getByText("2 already on this bid, not added again",{exact:false}).waitFor();
        const again=(await db.from("takeoff_sources").select("id").eq("opportunity_id",opp.id)).data.length;
        assert.equal(again,names.length,"a repeated upload adds no rows");
        // The viewer shows a spreadsheet in the window, not just a download link.
        await page.reload();
        await page.getByRole("button",{name:/^TEST cover\.csv/}).first().click();
        const preview=page.frameLocator('iframe[title="Preview TEST RFP/TEST cover.csv"]');
        await preview.getByText("TEST",{exact:true}).first().waitFor();
        await rm(folderDir,{recursive:true,force:true});

        // Measuring by hand on a PDF sheet: scale, two clicks, save to the takeoff.
        const sheet=await PDFDocument.create();const sheetPage=sheet.addPage([2592,1728]);
        sheetPage.drawLine({start:{x:100,y:1628},end:{x:244,y:1628},thickness:1});
        sheetPage.drawText('SCALE: 1" = 75\'-0"',{x:2100,y:100,size:12,font:await sheet.embedFont(StandardFonts.Helvetica)});
        // The reload above folded the upload panel away; open it again.
        await page.locator("summary").filter({hasText:"Upload RFP drawings and quantity documents"}).click();
        await uploadForm.locator('[name="file"]').setInputFiles({name:"TEST site plan.pdf",mimeType:"application/pdf",buffer:Buffer.from(await sheet.save())});
        await uploadForm.getByRole("button",{name:"Upload",exact:true}).click();
        await page.getByText("1 of 1 file uploaded",{exact:false}).waitFor();
        await page.reload();
        await page.getByRole("button",{name:/^TEST site plan\.pdf/}).first().click();
        await page.getByRole("group",{name:"PDF mode"}).getByRole("button",{name:"Measure"}).click();
        const layer=page.getByRole("img",{name:"Measurement layer"});
        // The dev server compiles pdf.js the first time it is asked for, which can take a while.
        const consoleLines=[];const onConsole=m=>{if(m.type()==="error"||m.type()==="warning")consoleLines.push(m.type()+": "+m.text().slice(0,300))};
        const onPageError=e=>consoleLines.push("pageerror: "+String(e).slice(0,300));
        page.on("console",onConsole);page.on("pageerror",onPageError);
        try{
          await page.getByRole("group",{name:"Measure tool"}).waitFor({timeout:30000});
          await layer.waitFor({timeout:60000});
        }catch(e){
          const alerts=await page.getByRole("alert").allInnerTexts();
          const groupCount=await page.getByRole("group",{name:"Measure tool"}).count();
          const canvasCount=await page.locator("canvas").count();
          throw Error("Measure viewer did not draw. alerts="+JSON.stringify(alerts)+" toolbar="+groupCount+" canvases="+canvasCount+" console="+JSON.stringify(consoleLines.slice(-15))+" cause="+e.message.split("\n")[0]);
        }finally{page.off("console",onConsole);page.off("pageerror",onPageError)}
        await page.getByLabel("Drawing scale").selectOption("75");
        // Click on the sheet itself, so Playwright scrolls it into view first.
        await layer.scrollIntoViewIfNeeded();
        const box=await layer.boundingBox();
        const at=(x,y)=>({position:{x:x/2592*box.width,y:y/1728*box.height}});
        await layer.click(at(100,100));
        await layer.click(at(244,100));
        await page.getByLabel("What this measures").selectOption("FENCE");
        await page.getByLabel("Measurement name").fill("TEST fence");
        await page.getByRole("button",{name:"Save to takeoff"}).click();
        await page.getByText(/Saved 1\d\d\.\d LF of /).waitFor();
        const manual=(await db.from("takeoff_items").select("*").eq("opportunity_id",opp.id).eq("scope_code","FENCE")).data;
        assert.equal(manual.length,1);
        assert.equal(manual[0].computation.method,"pdf_manual");
        assert.equal(manual[0].needs_review,false,"a hand measurement is accepted as made");
        assert(Math.abs(Number(manual[0].derived_quantity)-150)<3,"2 paper inches at 1\" = 75' is 150 ft: "+manual[0].derived_quantity);

        // A drawing the review job measured becomes proposed lines on the next page load,
        // and stays off the bid until accepted.
        const square=(layer,x,y,w,h)=>({layer,kind:"area",pts:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]],length:2*(w+h),area:w*h});
        const measured=await seed("takeoff_sources",{opportunity_id:opp.id,kind:"pdf",file_name:"TEST RFP/Civil/TEST measured plan.pdf",storage_path:opp.id+"/TEST-measured-plan.pdf",doc_review_status:"sorted",doc_category:"Civil",doc_facts:{facts:{modules:30,mw_dc:5}}});
        const measurePath=opp.id+"/measure/"+measured.id+".json";
        const json={version:"pdf-vector-1",status:"measured",note:"",warnings:[],pages:[{page:1,width_pt:2592,height_pt:1728,scale_ft_per_in:75,scale_text:'1" = 75\'',scales:[],layers:[],
          shapes:[square("Base|Fence",100,100,400,300),...Array.from({length:30},(_,i)=>square("Base|Modules",120+(i%10)*4,120+Math.floor(i/10)*9,3.4,7.1))]}]};
        assert.ifError((await db.storage.from("takeoff-files").upload(measurePath,Buffer.from(JSON.stringify(json)),{contentType:"application/json",upsert:true})).error);
        assert.ifError((await db.from("takeoff_sources").update({measure_status:"measured",measure_path:measurePath}).eq("id",measured.id)).error);
        await page.reload();
        await page.getByText(/Added \d+ proposed quantit/).waitFor();
        const proposedRows=(await db.from("takeoff_items").select("*").eq("opportunity_id",opp.id).eq("computation->>method","pdf_vector")).data;
        const mods=proposedRows.find(r=>r.scope_code==="MODULE"),drawnFence=proposedRows.find(r=>r.scope_code==="FENCE");
        assert(mods&&mods.needs_review&&Number(mods.derived_quantity)===30,"30 modules proposed");
        assert(drawnFence&&!drawnFence.is_pay_item,"the hand-measured fence outranks the drawing's fence");
        await page.goto(route(`/bd/opportunities/${opp.id}/takeoff`));
        await page.getByText("Cross-checks between sources").waitFor();
        await page.getByRole("button",{name:"Accept all 1"}).click();
        await page.getByText("Proposed, not on the bid yet").waitFor({state:"detached"});
        assert.equal((await db.from("takeoff_items").select("needs_review").eq("id",mods.id).single()).data.needs_review,false);
        await db.from("takeoff_items").delete().eq("opportunity_id",opp.id).in("scope_code",["FENCE","MODULE"]);
        await db.from("takeoff_sources").delete().eq("id",measured.id);
        await page.goto(route(root+"/intake"));
        await page.locator("summary").filter({hasText:"Upload RFP drawings and quantity documents"}).click();
      }
      await page.getByLabel("Choose RFP source").selectOption(doc.id);
      await page.getByRole("button",{name:"Prepare review",exact:true}).click();
      const nameExcerpt=page.getByRole("row").filter({hasText:`Project name: ${fixture.name}`});
      await nameExcerpt.getByRole("button",{name:"Use excerpt"}).click();
      const intakeForm=form("Confirm reviewed basis");
      assert.match(await intakeForm.locator('[name="project_name_source"]').inputValue(),/RFP basis/);
      const values={revision:"TEST 1",source_url:source};
      for(const [key,value] of Object.entries(facts)){values[key]=value;values[key+"_source"]=`${sourceName} / Sheet: RFP basis`;}
      await fill(intakeForm,values);await intakeForm.locator('[name="confirm"]').check();
      await intakeForm.getByRole("button",{name:"Confirm reviewed basis"}).click();
      await page.getByText("Current reviewed basis: TEST 1",{exact:false}).waitFor();
      const basis=await find("engineering_site_records","engagement_id",rapid.id);
      assert.equal(JSON.parse(basis.notes).facts.technology.value,technology);

      const draftPdf=await page.request.get(route(root+"/feasibility/preliminary-pdf"));
      assert.equal(draftPdf.status(),200);assert.match(draftPdf.headers()["cache-control"]??"",/no-store/);
      const draftBytes=await draftPdf.body();assert(draftBytes.subarray(0,4).equals(Buffer.from("%PDF")));
      await writeFile(`horizon-browser-artifacts/rapid-${fixture.slug}-preliminary-feasibility.pdf`,draftBytes);
      await page.goto(route(root+"/feasibility"));
      const review=form("Record reviewed revision");
      await fill(review,{revision:"TEST hold",review_url:source,parcel_ids:"Unknown"});
      await review.getByRole("button",{name:"Record reviewed revision"}).click();
      await ensure("h2","TEST synthetic project location · TEST hold");
      const {data:reviewed,error:reviewError}=await db.from("feasibility_review_versions").select("decision").eq("engagement_id",rapid.id).single();assert.ifError(reviewError);assert.equal(reviewed.decision,"hold");
      await page.goto(route(root+"/scope"));
      await page.locator("summary").filter({hasText:"Review TEST configurable package · 1"}).click();
      const scoped=form("Freeze reviewed scope");await fill(scoped,{revision:"TEST scope",review_source:source,delivery_start:"2027-01-04"});
      await scoped.getByRole("button",{name:"Freeze reviewed scope"}).click();
      await ensure("h3","TEST configurable package · Scope TEST scope");
      await page.locator("summary").filter({hasText:/^TEST Rapid module · 1$/}).click();
      await page.getByText("TEST reviewed planning assessment",{exact:true}).waitFor();
      const scopeRow=await find("service_package_scopes","engagement_id",rapid.id);
      const author=await seed("engineering_assignments",{engagement_id:rapid.id,discipline:"civil",reviewer_role:"lead",person:"TEST civil lead",assignment_url:source,created_by:activeReviewerId});
      await page.goto(route(root+"/engineering"));const candidateCode=fixture.storage?"C-005":"C-004";
      await page.getByRole("link",{name:`Prepare ${candidateCode}`,exact:true}).click();
      const drawingForm=form("Register drawing or document revision");await drawingForm.locator('[name="document_code"]').waitFor({state:"visible"});
      assert.equal(await drawingForm.locator('[name="document_code"]').inputValue(),candidateCode);
      await drawingForm.locator('[name="author_id"]').selectOption(author.id);
      await fill(drawingForm,{revision:"TEST concept",due_on:"2027-01-12"});
      await drawingForm.getByRole("button",{name:"Register drawing or document revision"}).click();
      await page.locator("summary").filter({hasText:`${candidateCode} /`}).filter({hasText:"TEST concept / draft"}).waitFor();
      const drawing=await find("engineering_deliverable_revisions","engagement_id",rapid.id);assert.equal(drawing.status,"draft");assert.equal(drawing.document_code,candidateCode);
      if(fixture.services.includes("permitting")){
        await page.goto(route(root+"/permits"));const permitForm=form("Save researched permit");
        await fill(permitForm,{identifier:"TEST-U",title:"TEST mock utility application",jurisdiction:"TEST Utility",research_url:source,verified_on:"2020-01-01",submission_owner:"TEST coordinator",start_on:"2027-01-04",review_days:"20",requirements:"TEST synthetic utility requirements"});
        await permitForm.getByRole("button",{name:"Save researched permit"}).click();await ensure("h2","TEST-U / TEST mock utility application");
        const mockPermit=await find("service_permits","engagement_id",rapid.id);
        await page.goto(route(root+"/interconnection"));const utilityForm=form("Link utility application");await utilityForm.locator('[name="permit"]').selectOption(mockPermit.id);
        await fill(utilityForm,{utility:"TEST Utility",territory:"TEST territory",application_type:"TEST application",poi:"Unknown",requirements_source:source,verified_on:"2020-01-01",...(fixture.storage?{export_mw:"4",charging_mw:"4"}:{})});
        await utilityForm.getByRole("button",{name:"Link utility application"}).click();await ensure("h2","TEST Utility · TEST-U");
        const utility=await find("service_interconnection_cases","permit_id",mockPermit.id);if(fixture.storage){assert.equal(Number(utility.export_mw),4);assert.equal(Number(utility.charging_mw),4);}
        await page.locator("summary").filter({hasText:"TEST Utility · TEST1"}).click();const requirements=form("Populate reviewed checklist");await requirements.locator('[name="confirm"]').check();await requirements.getByRole("button",{name:"Populate reviewed checklist"}).click();await ensure("strong","TEST required impact study");
      }
      await page.goto(route(root+"/precon-schedule"));
      const scheduleForm=form("Calculate and freeze schedule");
      await fill(scheduleForm,{revision:"TEST planning forecast",start_on:"2027-01-04",review_url:source});
      const firstTask=scheduleForm.locator("fieldset").first();
      if(fixture.services.includes("permitting")){
        const option=await firstTask.locator('select[name="source_key"] option').filter({hasText:"permit · TEST mock utility application"}).getAttribute("value");assert(option);await firstTask.locator('[name="source_key"]').selectOption(option);
      }else await fill(firstTask,{label:"TEST feasibility assessment",duration:"5",source_url:source});
      await scheduleForm.getByRole("button",{name:"Add schedule task"}).click();
      const nextTask=scheduleForm.locator("fieldset").nth(1);
      await fill(nextTask,{label:"TEST owner review",duration:"2",predecessors:"1",source_url:source,...(fixture.services.includes("sourcing")?{estimate_code:"A-1"}:{})});
      if(fixture.services.includes("sourcing")){
        for(const [label,duration,phase,prior,estimateCode] of [["TEST installation",5,"construction","2","TEST-SITE"],["TEST commissioning",2,"construction","3",""],["TEST closeout",2,"closeout","4",""]]){
          await scheduleForm.getByRole("button",{name:"Add schedule task"}).click();const task=scheduleForm.locator("fieldset").last();await task.locator('[name="phase"]').selectOption(phase);await fill(task,{label,duration,predecessors:prior,estimate_code:estimateCode,source_url:source});
        }
      }
      await scheduleForm.getByRole("button",{name:"Calculate and freeze schedule"}).click();
      await page.getByText("TEST planning forecast · Reviewed",{exact:true}).waitFor();
      const forecast=await find("precon_schedule_versions","engagement_id",rapid.id);
      assert.equal(forecast.forecast.length,fixture.services.includes("sourcing")?5:2);assert(forecast.forecast[1].start>forecast.forecast[0].finish);
      if(fixture.services.includes("permitting")){
        await page.getByRole("button",{name:"Prepare schedule from available records"}).click();
        const selectedSources=await page.locator('select[name="source_key"]').evaluateAll(nodes=>nodes.map(node=>node.selectedOptions[0]?.textContent));
        assert(selectedSources.some(label=>label?.includes("TEST mock utility application")));
        await page.screenshot({path:`horizon-browser-artifacts/rapid-${fixture.slug}-prepared-schedule.png`});
      }
      const catalog=await find("service_catalog_versions","name","TEST Rapid module");
      await page.goto(route(root+"/fees"));const feeForm=form("Save draft fee");
      await feeForm.locator('[name="catalog_version_id"]').selectOption(catalog.id);
      await feeForm.locator('[name="scope_id"]').selectOption(scopeRow.id);
      await fill(feeForm,{revision:"TEST proposed fee",base_fee:"1000.00",hours:"5",labor_rate:"50",partner:"50",other_cost:"0",overhead:"25",evidence_url:source,basis:"TEST synthetic scope pricing"});
      await feeForm.getByRole("button",{name:"Save draft fee"}).click();
      const revision=page.locator("details").filter({has:page.locator("summary").filter({hasText:/^TEST proposed fee/})});
      await revision.locator("summary").first().click();const feeApproval=form("Approve fee internally");
      await fill(feeApproval,{note:"TEST internal review"});await feeApproval.getByRole("button",{name:"Approve fee internally"}).click();
      const activation=form("Record signed fee and deposit");await activation.waitFor({state:"visible"});
      assert.equal(await activation.evaluate(form=>form.checkValidity()),false);
      const approved=await find("service_fee_revisions","engagement_id",rapid.id);assert.equal(approved.status,"approved");assert.equal(Number(approved.fee_cents),100000);assert.equal(Number(approved.budget_cents)+Number(approved.overhead_cents),32500);
      if(fixture.slug==="professional"){
        await page.goto(route(root+"/proposal"));
        const serviceDraft=await page.request.get(route(root+`/proposal/${approved.id}/pdf`));assert.equal(serviceDraft.status(),200);
        await writeFile("horizon-browser-artifacts/rapid-professional-fixed-proposal.pdf",await serviceDraft.body());
        await page.goto(route(root+"/fees"));await page.locator("summary").filter({hasText:/^TEST proposed fee/}).click();
        const award=form("Record signed fee and deposit");
        await fill(award,{note:"TEST signed professional engagement",signed_proposal_url:source,deposit_url:source,amanda_approval_url:source});
        await award.getByRole("button",{name:"Record signed fee and deposit"}).click();
        await ensure("summary","TEST proposed fee / TEST scope / Base fee / active");
        const active=await find("service_fee_revisions","engagement_id",rapid.id);assert.equal(active.status,"active");
        await page.goto(route(root+"/contract"));
        await page.locator("summary").filter({hasText:/^TEST proposed fee/}).click();
        await page.getByRole("link",{name:"Signed agreement evidence"}).waitFor();
        assert.equal(await page.getByRole("link",{name:"Signed agreement evidence"}).getAttribute("href"),source);
        await page.goto(route(root+"/handoff"));await page.getByRole("heading",{name:"Professional services finance"}).waitFor();await page.getByText("$675.00",{exact:true}).waitFor();
        await page.screenshot({path:"horizon-browser-artifacts/rapid-professional-handoff.png"});
      }else{
        await page.goto(route(root+"/contract"));await page.getByText("No active professional service fee",{exact:false}).waitFor();
      }
      if(fixture.services.includes("sourcing")){
        // Synthetic received quotations use the same permission and coverage controls as real bids.
        const mockSheet=await seed("bid_sheets",{opportunity_id:opp.id,company_id:companyId,created_by:activeReviewerId});
        await seed("bid_sheet_gc_rows",{sheet_id:mockSheet.id,company_id:companyId,kind:"staff",code:"A-1",item:"TEST GC coordination",weekly_rate:500,pct_precon:100,pct_construction:0,pct_closeout:0,sort:1});
        await page.goto(route(root+"/precon-schedule"));const currentSchedule=page.locator("article").filter({has:page.getByText("TEST planning forecast · Reviewed",{exact:true})});const applyGc=currentSchedule.locator("form");await applyGc.locator('[name="confirm"]').check();await applyGc.getByRole("button",{name:"Apply reviewed GC phase durations"}).click();await page.waitForFunction(()=>!document.querySelector("article form input[name=confirm]:checked"));
        const estimatedSchedule=await db.from("bid_sheets").select("notes,precon_weeks,construction_weeks").eq("id",mockSheet.id).single();assert.ifError(estimatedSchedule.error);assert(estimatedSchedule.data.notes.includes(forecast.id));
        const mockLine=await seed("bid_sheet_lines",{sheet_id:mockSheet.id,company_id:companyId,section:"C",code:"TEST-SITE",name:"TEST installation scope",uom:"LS",qty:1,qty_source:"entered"});
        const mockRound=await seed("rfp_rounds",{opportunity_id:opp.id,label:`TEST ${fixture.slug} EPC bids`,state:"DE",created_by:activeReviewerId});
        const mockQuotes=[];
        for(const [firm,amount] of [["TEST qualified Rapid vendor",50000.25],["TEST second EPC vendor",52000.75]]){
          const mockBidder=await seed("rfp_bidders",{round_id:mockRound.id,opportunity_id:opp.id,firm,package:"civil",status:"received",printed_total:amount,bid_total:amount,validity_date:"2027-12-31",created_by:activeReviewerId});
          const mockQuoteLine=await seed("rfp_bid_lines",{bidder_id:mockBidder.id,package:"civil",description:"TEST comparable installation scope",amount,sort_order:1});
          const confirmed=await db.from("rfp_bidders").update({lines_confirmed_at:new Date().toISOString()}).eq("id",mockBidder.id);assert.ifError(confirmed.error);
          const quote=await find("rfp_bid_versions","bidder_id",mockBidder.id),vendor=await find("bd_vendor_revisions","legal_name",firm);
          await page.goto(route(`/bd/opportunities/${opp.id}/quote-qualification`));
          const qualify=form("Save quote coverage review");await qualify.locator('[name="quote"]').selectOption(quote.id);await qualify.locator('[name="vendor"]').selectOption(vendor.id);
          await fill(qualify,{coverage:"100",gaps:"TEST comparable scope and explicit exclusions",valid_until:"2027-12-31",reviewed_on:new Date().toLocaleDateString("en-CA",{timeZone:"America/New_York"}),source});
          await qualify.locator('[name="confirm"]').check();await qualify.getByRole("button",{name:"Save quote coverage review"}).click();
          await page.getByText(`${firm} · civil · Coverage 100%`,{exact:true}).waitFor();
          mockQuotes.push({mockBidder,mockQuoteLine,quote});
        }
        await page.goto(route(root+"/preaward-sourcing"));
        const proc=form("Retain unsigned procurement draft");await proc.locator('[name="quote"]').selectOption(mockQuotes[0].quote.id);await proc.locator('[name="status"]').selectOption("reviewed");
        await fill(proc,{package:"TEST civil",revision:"1",title:"TEST installation package",party:"TEST purchasing lead",earliest:"2027-01-04",needed:"2027-01-15",lead_days:"5",source,gaps:"TEST documented scope exclusions"});await proc.locator('[name="confirm"]').check();await proc.getByRole("button",{name:"Retain unsigned procurement draft"}).click();await ensure("h2","TEST civil · TEST installation package · Revision 1 · reviewed");
        const compare=form("Freeze advisory bid comparison");for(const entry of mockQuotes)await compare.locator(`[name="quote"][value="${entry.quote.id}"]`).check();
        await compare.locator('[name="recommended"]').selectOption(mockQuotes[0].quote.id);await fill(compare,{revision:"TEST comparison",basis:"TEST equal scope",gaps:"TEST exclusions reviewed",rationale:"TEST lower confirmed price",source});
        await compare.locator('[name="confirm"]').check();await compare.getByRole("button",{name:"Freeze advisory bid comparison"}).click();await ensure("h2","TEST comparison");
        const selected=mockQuotes[0];await page.goto(route(`/bd/opportunities/${opp.id}/quote-import?bidder=${selected.mockBidder.id}`));
        const mapping=form("Import mapped pricing");await mapping.locator(`[name="map_${selected.mockQuoteLine.id}"]`).selectOption(mockLine.id);await mapping.locator('[name="confirm_mapping"]').check();await mapping.getByRole("button",{name:"Import mapped pricing"}).click();await page.getByRole("heading",{name:"Estimating",exact:true}).first().waitFor();
        await page.goto(route(`/bd/opportunities/${opp.id}/bid-sheet?section=C`));await page.getByRole("button",{name:/TEST-SITE.*TEST installation scope/}).click();const detail=page.getByRole("dialog");await detail.getByRole("button",{name:"Carry on this line",exact:true}).click();await detail.getByRole("status").filter({hasText:/^Saved$/}).waitFor();
        const priced=await db.from("bid_sheet_lines").select("carry_bidder_id").eq("id",mockLine.id).single();assert.ifError(priced.error);assert(priced.data.carry_bidder_id);
        await page.goto(route(`/bd/opportunities/${opp.id}/proposals`));
        const proposalSummary=page.locator("summary").filter({hasText:"Freeze current estimate"});if(!await proposalSummary.evaluate(el=>el.parentElement.open))await proposalSummary.click();const proposalForm=form("Create frozen draft");await proposalForm.locator('[name="revision_type"]').selectOption("final");await proposalForm.locator('[name="equipment_basis"]').selectOption("epc_furnished");
        await fill(proposalForm,{expected_decision_date:"2027-01-15",client_scope:"TEST synthetic installation planning scope",valid_until:"2027-12-31",client_schedule:"TEST preliminary schedule pending authority review",client_clarifications:"TEST unverified site constraints",exclusions:"TEST construction authorization remains pending"});
        await proposalForm.getByRole("button",{name:"Create frozen draft"}).click();await page.getByRole("button",{name:"Request review"}).waitFor();const proposal=await find("bd_proposal_drafts","opportunity_id",opp.id);assert(Number(proposal.price)>0);
        await form("Request review").getByRole("button",{name:"Request review"}).click();await page.getByRole("button",{name:"Approve price"}).waitFor();
        while(await form("Record price evidence").count()){const evidence=form("Record price evidence").first();await fill(evidence,{source_url:source,review_note:"TEST verified quote and estimate scope"});const previousCount=await page.getByRole("link",{name:"Reviewed evidence",exact:true}).count();await evidence.getByRole("button",{name:"Record price evidence"}).click();await page.waitForFunction(n=>Array.from(document.querySelectorAll("a")).filter(a=>a.textContent==="Reviewed evidence").length>n,previousCount);}
        await form("Approve price").getByRole("button",{name:"Approve price"}).click();await page.getByText(/final \/ approved/).waitFor();
        const accepted=await db.from("bd_proposal_drafts").select("status,price").eq("id",proposal.id).single();assert.ifError(accepted.error);assert.equal(accepted.data.status,"approved");
        await page.goto(route(`/bd/opportunities/${opp.id}/proposals/${proposal.id}/print`));await page.getByRole("heading",{name:"EPC proposal summary"}).waitFor();await page.pdf({path:`horizon-browser-artifacts/rapid-${fixture.slug}-epc-proposal.pdf`,format:"Letter",printBackground:true});
        // A reviewed planning estimate does not establish construction award or overcome hold status.
        await page.goto(route(root+"/handoff"));const financial=form("Freeze reviewed scenario");await financial.locator('[name="schedule_version_id"]').selectOption(forecast.id);await financial.locator('[name="proposal_id"]').selectOption(proposal.id);
        await fill(financial,{revision:"TEST mock EPC finance",owner_terms:"30",owner_retainage:"10",retainage_month:"2027-12",schedule_source:source,budget_source:source,review_source:source});
        const moneyRows=financial.locator("fieldset");for(let i=0;i<await moneyRows.count();i++){const row=moneyRows.nth(i),owner=Number(await row.locator('[name="owner"]').inputValue());if(!await row.locator('[name="period"]').inputValue())await row.locator('[name="period"]').fill("2027-03");await fill(row,{cost:String(Math.round(owner*80)/100),cost_terms:"30",cost_retainage:"5",line_source:source});}
        await financial.getByRole("button",{name:"Freeze reviewed scenario"}).click();await ensure("summary","TEST mock EPC finance · epc");const finance=await find("preaward_financial_versions","engagement_id",rapid.id);assert.equal(Number(finance.owner_budget_cents),Math.round(Number(proposal.price)*100));
        const handoff=form("Freeze handoff review");await handoff.locator('[name="finance"]').selectOption(finance.id);await fill(handoff,{handoff_revision:"TEST mock handoff",recipient:"TEST prospective contractor",scope_review:source,drawing_review:source,procurement_review:source,risk_review:source,client_summary:"TEST reviewed preliminary commercial package; authority and final design remain pending."});await handoff.getByRole("button",{name:"Freeze handoff review"}).click();await ensure("h2","TEST mock handoff");const frozenHandoff=await find("preaward_handoff_versions","engagement_id",rapid.id);assert.equal(frozenHandoff.snapshot.readiness,"blocked");
      }
      await page.goto(route(root));
      await page.getByRole("complementary",{name:"Rapid Preconstruction navigation"}).getByText(fixture.slug==="professional"?"Contracted services":"Feasibility · hold",{exact:true}).waitFor();
      await page.getByRole("navigation",{name:"Dashboard view"}).getByRole("link",{name:"Technical"}).click();
      await page.getByRole("heading",{name:"Reviewed RFP data"}).waitFor();
      await page.getByText("Feasibility findings",{exact:true}).waitFor();
      assert.equal(await page.getByRole("link",{name:"Technical",exact:true}).getAttribute("aria-current"),"page");
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"Unexpected technical dashboard overflow "+fixture.slug);
      await page.screenshot({path:`horizon-browser-artifacts/rapid-${fixture.slug}-technical-dashboard.png`});
      for(const [suffix,heading] of [["",fixture.name],["/intake","RFP intake"],["/feasibility","Site feasibility review"],["/scope","Scope development"],["/fees","Professional service fees"],["/engineering","Feasibility and engineering"],["/precon-schedule","Integrated pre-award schedule"],["/proposal","Proposal"],["/contract","Contracted scope"],["/delivery","Delivery and reporting"],["/history","History"],...(fixture.services.includes("permitting")?[["/permits","Permit register"],["/interconnection","Interconnection management"]]:[]),...(fixture.services.includes("sourcing")?[["/preaward-sourcing","Pre-award procurement and EPC comparison"],["/handoff","Pre-award finance and handoff"]]:[])]){
        await page.goto(route(root+suffix));
        await page.getByRole("heading",{name:heading,exact:true}).waitFor();
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"Unexpected page overflow "+fixture.slug+suffix);
        await page.screenshot({path:`horizon-browser-artifacts/rapid-${fixture.slug}-${suffix.slice(1)||"dashboard"}.png`});
      }
      if(fixture.slug==="professional"){
        await page.goto(route(root+"/intake"));
        await page.locator("summary").filter({hasText:"Upload RFP drawings and quantity documents"}).click();
        const revisedWorkbook=XLSX.utils.book_new();XLSX.utils.book_append_sheet(revisedWorkbook,XLSX.utils.aoa_to_sheet([["Solar target: 4.5 MWdc"],["TEST revised project scope"]]),"RFP revision 2");
        const revisionUpload=form("Upload");await revisionUpload.locator('[name="file"]').setInputFiles({name:"TEST-revised-RFP.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:XLSX.write(revisedWorkbook,{type:"buffer",bookType:"xlsx"})});
        await revisionUpload.getByRole("button",{name:"Upload",exact:true}).click();
        await page.getByText("New source documents since the current review",{exact:true}).waitFor();
        await page.locator("summary").filter({hasText:"Review and retain project basis"}).click();
        const changed=form("Confirm reviewed basis");
        await fill(changed,{revision:"TEST 2",solar_dc_mw:"4.5",solar_dc_mw_source:"TEST-revised-RFP.xlsx / Sheet: RFP revision 2",source_url:source});
        await page.getByRole("heading",{name:"Proposed changes and affected reviews"}).waitFor();
        await changed.locator('[name="confirm"]').check();await changed.getByRole("button",{name:"Confirm reviewed basis"}).click();
        await page.getByText("Current reviewed basis: TEST 2",{exact:false}).waitFor();
        const original=await db.from("engineering_site_records").select("notes").eq("id",basis.id).single();assert.ifError(original.error);assert.equal(JSON.parse(original.data.notes).facts.solar_dc_mw.value,"4");
        await page.goto(route(root+"/fees"));await page.getByText("The retained feasibility assessment has not been reviewed against current intake revision TEST 2",{exact:false}).waitFor();
        await page.locator("summary").filter({hasText:"Reviewed RFP project basis · TEST 2"}).click();
        await page.getByText("Review changes since intake revision TEST 1",{exact:true}).waitFor();
        await page.screenshot({path:"horizon-browser-artifacts/rapid-revised-basis-impact.png",fullPage:true});
      }
    }
  });

  const visual=[
    ["mobile-dark",390,844,"dark","/bd/engagements/"+engagement.id+"/feasibility","Site feasibility review"],
    ["tablet-light",768,1024,"light","/bd/engagements/"+engagement.id+"/interconnection","Interconnection management"],
    ["desktop-dark",1440,1000,"dark","/bd/opportunities/"+opportunity.id+"/crew-estimating","Crew-driven estimating"],
    ["mobile-light",390,844,"light","/bd/engagements/"+engagement.id+"/handoff","Pre-award finance and handoff"],
  ];
  for(const [label,width,height,scheme,path,heading] of visual)await check("Rapid responsive "+label+" "+heading,async()=>{
    await page.setViewportSize({width,height});await page.emulateMedia({colorScheme:scheme});
    await page.goto(route(path));await page.evaluate(theme=>document.documentElement.classList.toggle("dark",theme==="dark"),scheme);
    await page.getByRole("heading",{name:heading,exact:true}).waitFor();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"Unexpected page overflow");
    await page.screenshot({path:"horizon-browser-artifacts/rapid-"+label+".png",fullPage:true});
  });
  await check("Rapid approved EPC award transfers the existing opportunity into delivery exactly once",async()=>{
    assert(approvedProposalId,"Positive EPC review fixture must be retained before award.");
    const proposal=await db.from("bd_proposal_drafts").select("submitted_bid_id,price").eq("id",approvedProposalId).single();assert.ifError(proposal.error);assert(proposal.data.submitted_bid_id);
    await page.goto(route(`/bd/opportunities/${opportunity.id}`));await page.getByRole("button",{name:"More actions",exact:true}).click();await page.getByRole("menuitem",{name:"Record outcome",exact:true}).click();
    const award=page.locator("form").filter({has:page.locator('select[name="outcome"]')});await award.locator('[name="outcome"]').selectOption("won");await award.getByRole("button",{name:"Record outcome",exact:true}).click();
    await page.getByRole("heading",{name:"Won: set up the project?"}).waitFor();
    await page.locator('[name="awarded_bid_id"]').selectOption(proposal.data.submitted_bid_id);await page.getByLabel("Contract value",{exact:true}).fill(String(proposal.data.price));
    await page.getByLabel("NTP date",{exact:true}).fill("2027-02-01");await page.getByLabel("COD date",{exact:true}).fill("2027-12-01");
    await page.locator('[name="confirm_award"]').check();await page.getByRole("button",{name:"Create project",exact:true}).click();
    await page.getByRole("heading",{name:"Preconstruction handoff",exact:true}).waitFor({timeout:20000});
    const projectId=new URL(page.url()).pathname.split("/")[2];const linked=await db.from("bd_opportunities").select("project_id,stage").eq("id",opportunity.id).single();assert.ifError(linked.error);assert.equal(linked.data.project_id,projectId);assert.equal(linked.data.stage,"won");
    const project=await db.from("projects").select("contract_value").eq("id",projectId).single();assert.ifError(project.error);assert.equal(Math.round(Number(project.data.contract_value)*100),Math.round(Number(proposal.data.price)*100));
    await page.screenshot({path:"horizon-browser-artifacts/rapid-awarded-construction-handoff.png",fullPage:true});
    await page.goto(route(`/bd/opportunities/${opportunity.id}/transfer`));await page.waitForURL(route(`/projects/${projectId}`));
    const retained=await db.from("bd_opportunities").select("project_id").eq("id",opportunity.id).single();assert.ifError(retained.error);assert.equal(retained.data.project_id,projectId);
    await page.goto(route(`/bd/engagements/${engagement.id}`));await page.getByRole("complementary",{name:"Rapid Preconstruction navigation"}).getByText("Awarded · delivery",{exact:true}).waitFor();
  });
  const takeoffPath=opportunity.id+"/TEST-private-takeoff.geojson";
  const upload=await db.storage.from("takeoff-files").upload(takeoffPath,Buffer.from('{"type":"FeatureCollection","features":[]}'),{contentType:"application/geo+json"});
  assert.ifError(upload.error);
  return {reviewPdfHref,layoutStoragePath,handoffHref,takeoffPath,opportunityId:opportunity.id,lineId:line.id,qualifiedBidderId,approvedProposalId,developerExportHref,engagementId:engagement.id};
}
