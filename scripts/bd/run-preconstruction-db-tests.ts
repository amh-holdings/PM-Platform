import assert from "node:assert/strict";
import {calculatePreconSchedule,scheduleOwnerAllocation,type ScheduleSource,type ScheduleTask,type PreconSchedule} from "../../src/lib/precon-schedule";
import {benchmark,withRateSiteReviews,type RateSiteApplicability} from "../../src/lib/bd-benchmarks";
import type {BdReferenceRate} from "../../src/lib/bd-db";
import {renderSiteLayout} from "../../src/lib/feasibility-layout";
import {PDFDocument} from "pdf-lib";
import {feasibilityPdf} from "../../src/lib/feasibility-pdf";
import {crewCalendarForecast,type CrewEstimate} from "../../src/lib/crew-estimating";
import {classifyRateReview,RATE_HEADERS} from "../../src/lib/bd-rate-import";
import {capacityPeriod,clientCapacityCsv,type RetainerEntitlement,type RetainerUsage} from "../../src/lib/retainer-capacity";
import type {FeeRevision} from "../../src/lib/service-fees";
import {preawardCashflow,type PreawardFinance,type CashEvent} from "../../src/lib/preaward-financial";
import {SCORECARD_FACTORS} from "../../src/lib/feasibility-review";
import type {FeasibilityReview} from "../../src/lib/feasibility-review";
import {readFileSync,readdirSync} from "node:fs";
import {permitRegisterSchedule,type ServicePermit,type PermitDependency} from "../../src/lib/service-permits";
import {clientPortfolioCsv,portfolioFinancialTotals,type PortfolioDeliverySite} from "../../src/lib/portfolio-delivery";
import {PGlite} from "@electric-sql/pglite";
async function main(){
 const db=new PGlite();
 try{
  await db.exec(readFileSync("scripts/bd/preconstruction-fixture.sql","utf8"));
  for(const file of readdirSync("db/migrations").filter(f=>/^01(?:0[7-9]|1[0-9]|2[0-9]|3[0-9]|4[0-9]|5[0-9]|6[0-9])_.*\.sql$/.test(f)).sort()){
   await db.exec(readFileSync("db/migrations/"+file,"utf8"));
   console.log("Migration checked:",file);
  }
  const id=(n:number)=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
  const actor=id(1),company=id(2),otherCompany=id(3),opp=id(4),otherOpp=id(5),portfolio=id(6),sheet=id(7),line=id(8),round=id(9),bidder=id(10),quoteLine=id(11),draft=id(12),milestone=id(13),doc=id(14);
  const q=async<T>(sql:string,args:unknown[]=[])=> (await db.query<T>(sql,args)).rows;
  const role=async(r:string)=>{await q("select set_config('test.role',$1,false),set_config('test.actor',$2,false)",[r,actor]);};
  await role("phil");
  await q("insert into profiles values($1)",[actor]);
  await q("insert into bd_companies(id,name) values($1,'Client'),($2,'Other client')",[company,otherCompany]);
  await q("insert into bd_opportunities(id,company_id,name,stage) values($1,$2,'Site','bidding'),($3,$4,'Other','bidding')",[opp,company,otherOpp,otherCompany]);
  await q("insert into bd_portfolios(id,company_id,name) values($1,$2,'Portfolio')",[portfolio,company]);
  await q("update bd_opportunities set portfolio_id=$1 where id=$2",[portfolio,opp]);
  await assert.rejects(()=>q("update bd_opportunities set portfolio_id=$1 where id=$2",[portfolio,otherOpp]));
  await q("insert into bid_sheets values($1,$2,$3)",[sheet,company,opp]);
  await q("insert into bid_sheet_lines values($1,$2,'C')",[line,sheet]);
  await q("insert into rfp_rounds(id,opportunity_id,label) values($1,$2,'R1')",[round,opp]);
  await q("insert into rfp_bidders(id,round_id,firm,package,status) values($1,$2,'Vendor','civil','received')",[bidder,round]);
  await q("insert into rfp_bid_lines(id,bidder_id,package,description,amount,sort_order) values($1,$2,'civil','Scope',100,1)",[quoteLine,bidder]);
  await q("update rfp_bidders set lines_confirmed_at=now(),printed_total=(select sum(amount) from rfp_bid_lines where bidder_id=$1) where id=$1",[bidder]);
  assert.equal((await q("select * from rfp_bid_versions")).length,1);
  await role("bd");
  await assert.rejects(()=>q("select import_bd_quote($1,$2,$3::jsonb)",[opp,bidder,JSON.stringify({[quoteLine]:line})]));
  await role("phil");
  await assert.rejects(()=>q("select import_bd_quote($1,$2,$3::jsonb)",[otherOpp,bidder,JSON.stringify({[quoteLine]:line})]));
  await q("select import_bd_quote($1,$2,$3::jsonb)",[opp,bidder,JSON.stringify({[quoteLine]:line})]);
  assert.equal(Number((await q<{amount:string}>("select amount from bid_sheet_bids"))[0].amount),100);
  await assert.rejects(()=>q("select import_bd_quote($1,$2,$3::jsonb)",[opp,bidder,JSON.stringify({[quoteLine]:line})]));
  const version= (await q<{updated_at:string}>("select updated_at::text as updated_at from rfp_bidders where id=$1",[bidder]))[0].updated_at;
  await assert.rejects(()=>q("select replace_rfp_quote_lines($1,$2,$3,$4::jsonb,$5::jsonb)",[bidder,round,version,JSON.stringify([{package:"civil",description:null,amount:200}]),"{}"]));
  assert.equal((await q("select * from rfp_bid_lines where id=$1",[quoteLine])).length,1,"failed replace rolls back old lines");
  await q("select replace_rfp_quote_lines($1,$2,$3,$4::jsonb,$5::jsonb)",[bidder,round,version,JSON.stringify([{package:"civil",description:"Revised scope",amount:200}]),JSON.stringify({source_file_name:"rebid.xlsx",printed_total:200})]);
  await q("update rfp_bidders set lines_confirmed_at=now(),printed_total=(select sum(amount) from rfp_bid_lines where bidder_id=$1) where id=$1",[bidder]);
  assert.equal((await q("select * from rfp_bid_versions")).length,2);
  assert.equal(Number((await q<{amount:string}>("select amount from bid_sheet_bids"))[0].amount),100,"old estimate import stays frozen");
  await q("insert into bd_precon_records(id,opportunity_id,kind,title,status,source_url,revision) values($1,$2,'document','Drawing','verified','https://example.com/rev1','1')",[doc,opp]);
  await assert.rejects(()=>q("update bd_precon_records set revision='2' where id=$1",[doc]));
  await q("insert into bd_precon_records(id,opportunity_id,kind,title,status,due_date) values($1,$2,'milestone','Mobilize','planned','2027-02-01')",[milestone,opp]);
  // Actual issued manifests and bidder-specific evidence remain immutable.
  await q("insert into rfp_round_packages(round_id,package) values($1,'civil')",[round]);
  const freeze=(docs:string[],site=opp,identifier="TEST-ISSUE-1")=>q<{id:string}>("select record_bd_package_manifest($1,$2,'civil',$3,'2020-01-01','https://example.invalid/issue',$4::uuid[]) as id",[site,round,identifier,docs]);
  await role("bd");await assert.rejects(()=>freeze([doc]),/Not authorized/);
  await role("phil");await assert.rejects(()=>freeze([doc],otherOpp),/Round does not belong/);
  await assert.rejects(()=>freeze([doc,doc]),/distinct/);
  await assert.rejects(()=>freeze([id(99)]),/verified retained revision/);
  const manifest=(await freeze([doc]))[0].id;
  await assert.rejects(()=>freeze([doc]),/unique|duplicate/i);
  await assert.rejects(()=>q("update bd_package_manifests set package_identifier='changed' where id=$1",[manifest]),/immutable/);
  const recordDelivery=(kind:string,date="2020-01-02")=>q("select record_bd_package_delivery($1,$2,$3,$4::date,'https://example.invalid/delivery')",[manifest,bidder,kind,date]);
  await assert.rejects(()=>recordDelivery("acknowledged"),/send event/);
  await assert.rejects(()=>recordDelivery("sent","2019-12-31"),/actual distribution/);
  await recordDelivery("sent");await recordDelivery("acknowledged");
  await assert.rejects(()=>recordDelivery("sent"),/unique|duplicate/i);
  const versionId=(await q<{id:string}>("select id from rfp_bid_versions where bidder_id=$1 order by confirmed_at desc limit 1",[bidder]))[0].id;
  await role("bd");await assert.rejects(()=>q("select record_bd_quote_basis($1,$2,'https://example.invalid/quote')",[versionId,manifest]),/Not authorized/);
  await role("phil");await q("select record_bd_quote_basis($1,$2,'https://example.invalid/quote')",[versionId,manifest]);
  await assert.rejects(()=>q("select record_bd_quote_basis($1,$2,'https://example.invalid/quote')",[versionId,manifest]),/unique|duplicate/i);
  await q("update bd_precon_records set status='superseded' where id=$1",[doc]);
  const frozen=(await q<{revision:string}>("select documents->0->>'revision' as revision from bd_package_manifests where id=$1",[manifest]))[0];
  assert.equal(frozen.revision,"1");
  assert.equal((await q("select * from bd_package_delivery_events")).length,2);
  assert.equal((await q("select * from bd_quote_pricing_basis")).length,1);
  await assert.rejects(()=>q("delete from bd_package_manifests where id=$1",[manifest]),/immutable/);
  console.log("Phase 2 issued package and quote basis integration checks passed.");
  const archive=()=>q("insert into bd_master_history_imports(filename,sha256,source_sheets,report) values('Test.xlsx',$1,$2::jsonb,$3::jsonb)",["a".repeat(64),JSON.stringify({"By State":[],"Bid Lines":[],"Projects":[],"Read Me":[]}),"{}"]);
  await archive();
  await assert.rejects(archive,/unique|duplicate/i);
  await assert.rejects(()=>q("update bd_master_history_imports set filename='changed'"),/immutable/);
  await assert.rejects(()=>q("delete from bd_master_history_imports"),/immutable/);
  assert.equal((await q("select * from bd_master_history_imports")).length,1);
  assert.equal((await q("select * from bd_reference_rates")).length,0,"archiving does not create verified carry candidates");
  console.log("Master workbook archival integration checks passed.");
  const archiveId = id(80);
  const archivedSheets = {
    "By State": [], Projects: [], "Read Me": [],
    "Bid Lines": [["State","Project","Code","Line Item","Sub / Supplier","Bid Date","Price ($)","In Stats"],
      ["DE","TEST site","Legacy","Civil","TEST vendor","2020-01-02",100.25,"No"]],
  };
  await q(`insert into bd_master_history_imports(id,filename,sha256,source_sheets,report)
    values($1,'TEST.xlsx',$2,$3::jsonb,'{}')`,[archiveId,"c".repeat(64),JSON.stringify(archivedSheets)]);
  const mapArchive = (amount: number, wage: string, included: boolean) => q(
    `insert into bd_reference_rates(state,line_code,scope,firm,source_project,bid_date,scale_basis,scale_quantity,amount,
      wage_basis,source_url,source_ref,in_stats,master_archive_id,master_bid_row,mapping_evidence)
      values('DE','C-1','Civil','TEST vendor','TEST site','2020-01-02','site',1,$1,$2,
      'https://example.invalid/bid','Bid Lines row 2',$3,$4,2,
      '{"wage":"https://example.invalid/w","scope":"https://example.invalid/s","scale":"https://example.invalid/q"}')`,
    [amount,wage,included,archiveId],
  );
  await assert.rejects(()=>mapArchive(100,"Open shop",false),/archived bidder/);
  await assert.rejects(()=>mapArchive(100.25,"Unknown",false),/must be verified/);
  await assert.rejects(()=>mapArchive(100.25,"Open shop",true),/excluded/);
  await mapArchive(100.25,"Open shop",false);
  await assert.rejects(()=>mapArchive(100.25,"Open shop",false),/duplicate|unique/i);
  await assert.rejects(()=>q("update bd_reference_rates set in_stats=true where master_archive_id=$1",[archiveId]),/excluded/);
  console.log("Verified archived rate mapping, immutable source and benchmark exclusions checked.");
  const assembly=id(20),item=id(21);
  await q("insert into bd_quantity_assemblies(id,name,revision,kind,estimate_code,width_ft,depth_in,waste_pct,specification_url,notes) values($1,'Test road',1,'linear_volume','C-7',12,6,10,'https://example.invalid/spec','Test only')",[assembly]);
  await q("insert into takeoff_items(id,opportunity_id,label,quantity,unit) values($1,$2,'Road length',270,'LF')",[item,opp]);
  const updated=(await q<{updated_at:string}>("select updated_at::text as updated_at from takeoff_items where id=$1",[item]))[0].updated_at;
  const review=(site=opp,quantity=270)=>q("select record_bd_quantity_candidate($1,$2,$3,$4,$5::timestamptz,'Review test source')",[site,assembly,item,quantity,updated]);
  await role("bd");await assert.rejects(()=>review(),/Not authorized/);
  await role("phil");await assert.rejects(()=>review(otherOpp),/Source quantity/);
  await assert.rejects(()=>review(opp,269),/Source quantity/);
  await review();
  const candidate=(await q<{candidate_quantity:string;candidate_unit:string}>("select candidate_quantity,candidate_unit from bd_quantity_candidates"))[0];
  assert.equal(Number(candidate.candidate_quantity),66);assert.equal(candidate.candidate_unit,"CY");
  await assert.rejects(()=>q("update bd_quantity_assemblies set waste_pct=20 where id=$1",[assembly]),/immutable/);
  await q("update takeoff_items set quantity=300,updated_at=now()+interval '1 second' where id=$1",[item]);
  await assert.rejects(()=>review(),/Source quantity/);
  assert.equal(Number((await q<{candidate_quantity:string}>("select candidate_quantity from bd_quantity_candidates"))[0].candidate_quantity),66);
  console.log("Quantity assembly review and immutable source checks passed.");
  await q("insert into bd_alert_rule_revisions(min_margin_pct,review_note) values(15,'Synthetic company advisory')");
  await q("insert into bd_alert_rule_revisions(opportunity_id,min_margin_pct,owner_price_cap,review_note) values($1,10,150,'Synthetic override')",[opp]);
  await assert.rejects(()=>q("insert into bd_alert_rule_revisions(owner_price_cap,review_note) values(150,'Invalid global cap')"));
  await assert.rejects(()=>q("insert into bd_alert_rule_revisions(min_margin_pct,review_note) values(101,'Invalid margin')"));
  await assert.rejects(()=>q("update bd_alert_rule_revisions set min_margin_pct=5"),/immutable/);
  await q("insert into bd_vendor_revisions(vendor_key,legal_name,status,trade,verification_url,verified_on,notes) values('test vendor','Test Vendor','reviewed','civil','https://example.invalid/source','2020-01-01','Synthetic identity')");
  await assert.rejects(()=>q("delete from bd_vendor_revisions"),/immutable/);
  assert.equal((await q("select * from bd_alert_rule_revisions")).length,2);
  assert.equal((await q("select * from bd_vendor_revisions")).length,1);
  console.log("Commercial control revision integrity checks passed.");
  const insertPermitPlan = () => q(`insert into bd_permit_plan_revisions
    (opportunity_id,jurisdiction,jurisdiction_source,reviewed_on,start_date,activities,protocol,review_note)
    values($1,'Test AHJ','https://example.invalid/ahj','2020-01-01','2020-01-02','[{}]','{}','Synthetic plan')`,[opp]);
  await q("set role authenticated");
  await role("bd");
  await assert.rejects(insertPermitPlan, /row-level security/);
  await role("phil");
  await insertPermitPlan();
  await role("bd");
  assert.equal((await q("select * from bd_permit_plan_revisions")).length,0);
  await q("reset role");
  await role("phil");
  await assert.rejects(()=>q("update bd_permit_plan_revisions set jurisdiction='Altered'"),/immutable/);
  console.log("Reviewed permit plan migration, permissions and immutability checked.");

  const fingerprint = async (site = opp) => (await q<{ hash: string }>(
    "select bd_scenario_basis($1)->>'fingerprint' as hash", [site],
  ))[0].hash;
  const applyScenario = (hash: string, request = id(70), site = opp, evidence: string | null = "https://example.invalid/schedule") =>
    q<{ id: string }>(`select apply_bd_reviewed_scenario(
      $1,$2,$3,9.50,6.25,18.5,0,'Synthetic review decision',$4,null
    ) as id`,[site,request,hash,evidence]);
  const basis = await fingerprint();
  await q("set role authenticated");
  await role("bd");
  assert.equal(await fingerprint(), null);
  await assert.rejects(() => applyScenario(basis), /commercial reviewer/);
  await role("phil");
  await assert.rejects(() => applyScenario(basis,id(70),otherOpp), /not found/);
  await assert.rejects(() => applyScenario(basis,id(70),opp,null), /schedule basis/);
  await assert.rejects(() => q("insert into bd_scenario_applications(opportunity_id) values($1)",[opp]), /permission denied/);
  await q("reset role");
  await q("update bid_sheet_bids set amount=101 where line_id=$1",[line]);
  await q("set role authenticated");
  await assert.rejects(() => applyScenario(basis), /estimate changed/);
  const current = await fingerprint();
  const [{ id: scenarioId }] = await applyScenario(current);
  assert.equal((await applyScenario(current))[0].id,scenarioId,"same request returns its original decision");
  const inputs = await q<{ construction_weeks: string; profit_pct: string; contingency_pct: string }>(
    "select construction_weeks,profit_pct,contingency_pct from bid_sheets where id=$1",[sheet],
  );
  assert.deepEqual(Object.values(inputs[0]).map(Number),[18.5,9.5,6.25]);
  assert.equal((await q("select * from bd_scenario_applications")).length,1);
  await q("reset role");
  await assert.rejects(() => q("delete from bd_scenario_applications"),/immutable/);
  console.log("Reviewed scenario source, stale-price, authorization, atomic application and retry checked.");
  const carriedVendor=id(90),historicalVendor=id(91);
  const templateHash="d".repeat(64);
  const template=(owner:string|null,revision:string,hash:string,ownerHash=hash)=>q(
    `insert into bd_proposal_template_versions(owner_id,template_name,revision,file_sha256,source_url,review_note,owner_mapping)
     values($1,'TEST template',$2,$3,'https://example.invalid/file','Synthetic review',$4::jsonb)`,
    [owner,revision,hash,owner?JSON.stringify({version:1,workbookSha256:ownerHash,mapping:{}}):null],
  );
  await q("set role authenticated");
  await role("bd");await assert.rejects(()=>template(null,"r1",templateHash),/row-level security/);
  await role("phil");
  await template(null,"r1",templateHash);
  await template(null,"r2",templateHash);
  await assert.rejects(()=>template(null,"R1",templateHash),/duplicate|unique/i);
  await assert.rejects(()=>template(company,"r1",templateHash,"e".repeat(64)),/check constraint/);
  await template(company,"r1",templateHash);
  await template(otherCompany,"r1",templateHash);
  await q("reset role");
  await assert.rejects(()=>q("update bd_proposal_template_versions set revision='rewritten'"),/immutable/);
  console.log("Proposal template revision identity, workbook pairing, permissions and immutability checked.");
  const snapshot={
    rollup:{sections:{C:100},sell:120,profit:20,missing:0,selfPending:0},
    bidders:[
      {id:carriedVendor,name:"TEST trade partner",section:"C",carried:true},
      {id:historicalVendor,name:"Past Bids - TEST",section:"C",carried:false},
    ],
    lines:[
      {id:id(92),section:"C",code:"C-1",name:"Mobilize",install:"sub"},
      {id:id(93),section:"C",code:"C-2",name:"Survey",install:"sub",carry_bidder_id:carriedVendor},
      {id:id(94),section:"C",code:"C-3",name:"Excluded item",install:"sub"},
      {id:id(95),section:"C",code:"C-4",name:"Historical item",install:"sub",carry_bidder_id:historicalVendor},
    ],
    bids:[
      {line_id:id(92),bidder_id:carriedVendor,scope:"included",amount:33.73},
      {line_id:id(93),bidder_id:carriedVendor,scope:"included",amount:66.27},
      {line_id:id(94),bidder_id:carriedVendor,scope:"excluded",amount:80,plug:12},
      {line_id:id(95),bidder_id:historicalVendor,scope:"included",amount:50},
    ],
  };
  await q("insert into bd_proposal_drafts(id,opportunity_id,revision_type,price,equipment_basis,expected_decision_date,snapshot,breakdown) values($1,$2,'final',120,'epc_furnished','2027-01-01',$3::jsonb,$4::jsonb)",[draft,opp,JSON.stringify(snapshot),JSON.stringify([{category:"civil",label:"Civil",amount:120}])]);
  assert.equal((await q("select * from bd_bids")).length,0,"draft does not count as submitted");
  await q("select transition_bd_proposal($1,'review')",[draft]);
  await role("bd");await assert.rejects(()=>q("select transition_bd_proposal($1,'approve')",[draft]));
  await role("phil");await q("select transition_bd_proposal($1,'approve')",[draft]);
  const submit=()=>q<{bid:string}>("select transition_bd_proposal($1,'submit','2020-12-01','https://example.com/proposal') as bid",[draft]);
  const bid=(await submit())[0].bid;
  assert.equal((await submit())[0].bid,bid);assert.equal((await q("select * from bd_bids")).length,1);assert.equal((await q("select * from bd_activities")).length,1);
  const transfer=()=>q<{project:string}>("select transfer_bd_project_with_handoff($1,'Site','Client',120,1,null,null,null,$2) as project",[opp,bid]);
  await assert.rejects(transfer);
  await q("update bd_opportunities set stage='won' where id=$1",[opp]);
  const project=(await transfer())[0].project;
  assert.equal((await transfer())[0].project,project);
  assert.equal((await q("select * from projects")).length,1);
  await q("select apply_bd_handoff_budget($1,$2::jsonb)",[project,JSON.stringify({C:"300-1010"})]);
  assert.equal(Number((await q<{estimated_cost:string}>("select estimated_cost from cost_codes"))[0].estimated_cost),100);
  await q("select apply_bd_handoff_budget($1,$2::jsonb)",[project,JSON.stringify({C:"300-1010"})]);
  assert.equal((await q("select * from cost_codes")).length,1);
  await q("select apply_bd_handoff_milestones($1,$2::jsonb)",[project,JSON.stringify({[milestone]:"1"})]);
  assert.equal((await q("select * from schedule_tasks")).length,1);
  const draftPo=(site=project,vendor=carriedVendor,source="https://example.invalid/vendor-quote")=>
    q<{ id: string }>("select create_bd_procurement_handoff_draft($1,$2,$3,'Synthetic scope review') as id",[site,vendor,source]);
  await q("set role authenticated");
  await role("bd");
  await assert.rejects(()=>draftPo(),/commercial reviewer/);
  await role("phil");
  await assert.rejects(()=>draftPo(id(99)),/awarded proposal/);
  await assert.rejects(()=>draftPo(project,historicalVendor),/No explicitly carried/);
  await assert.rejects(()=>draftPo(project,carriedVendor,""),/quote URL/);
  const [{id:poId}]=await draftPo();
  assert.equal((await draftPo())[0].id,poId);
  assert.equal((await q("select * from bd_handoff_procurement_drafts")).length,1);
  await q("reset role");
  const po=await q<{status:string;signed_at:string|null;total_value:string}>(
    "select status,signed_at,total_value from procurement_orders where id=$1",[poId],
  );
  assert.equal(po[0].status,"draft");
  assert.equal(po[0].signed_at,null);
  assert.equal(Number(po[0].total_value),100);
  assert.deepEqual((await q<{extended_price:string}>("select extended_price from procurement_order_lines order by line_no"))
    .map(line=>Number(line.extended_price)),[33.73,66.27]);
  console.log("Procurement handoff draft scope, cent reconciliation, permissions and retry checked.");
  const engagementKinds=[
    ["epc",["commercial","sourcing","construction","engineering","permitting","reporting"]],
    ["preconstruction",["commercial","sourcing","feasibility","engineering","permitting","reporting"]],
    ["engineering_permitting",["commercial","engineering","permitting"]],
    ["rfp_estimating",["commercial","sourcing"]],
    ["owner_representation",["commercial","oversight","reporting"]],
    ["engineering_support",["commercial","production"]],
  ] as const;
  for(const [index,[kind,services]] of Array.from(engagementKinds.entries())){
    const parent=id(100+index);
    await q("insert into bd_opportunities(id,company_id,name) values($1,$2,$3)",[parent,company,"TEST "+kind]);
    await q("set role authenticated");
    await role("bd");
    const add=(codes:readonly string[])=>q<{id:string}>(`insert into service_engagements(
      opportunity_id,engagement_type,operating_company,service_codes) values($1,$2,$3,$4::text[]) returning id`,
      [parent,kind,index===0?"AHC":"AMH",codes]);
    await assert.rejects(()=>add(services),/row-level security/);
    await role("phil");
    await assert.rejects(()=>add(["commercial","not_a_service"]),/available services/);
    const [{id:engagementId}]=await add(services);
    assert.equal((await q("select * from service_engagement_milestones where engagement_id=$1",[engagementId])).length,services.length);
    await assert.rejects(()=>q("update service_engagement_milestones set status='verified' where engagement_id=$1 and milestone_key='scope'",[engagementId]),/check constraint/);
    await q(`update service_engagement_milestones set status='verified',assigned_to='TEST Lead',
      evidence_url='https://example.invalid/contract' where engagement_id=$1 and milestone_key='scope'`,[engagementId]);
    await assert.rejects(()=>q("update service_engagement_milestones set status='planned' where engagement_id=$1 and milestone_key='scope'",[engagementId]),/Preserve the verified/);
    await role("bd");
    assert.equal((await q("select * from service_engagements where id=$1",[engagementId])).length,0);
    assert.equal((await q("select * from service_engagement_milestones where engagement_id=$1",[engagementId])).length,0);
    await q("reset role");
    await role("phil");
  }
  assert.equal((await q("select * from service_engagements where project_id=$1",[project])).length,0,"legacy EPC stays unchanged");
  console.log("All six engagement types, milestone requirements and existing authorization checked.");
  await q("update bd_opportunities set portfolio_id=$1 where id=$2",[portfolio,id(102)]);
  const catalog = (await q<{id:string}>(`insert into service_catalog_versions(
    operating_company,service_code,name,revision,scope,inclusions,exclusions,deliverables,evidence_url)
    values('AMH','commercial','TEST scope','1','Scope','In','Out','Deliverable','https://example.invalid/scope') returning id`))[0].id;
  const findEngagement=async(parent:string)=>(await q<{id:string}>("select id from service_engagements where opportunity_id=$1",[parent]))[0].id;
  const fixedEngagement=await findEngagement(id(105));
  const retainerEngagement=await findEngagement(id(102));
  const makeFee=(engagement:string,mode:string,revision:string,purpose="base",rate:number|null=3456,fixedBase=123456)=>{
    const fixed=mode==="fixed";
    return q<{id:string;fee_cents:string;budget_cents:string;portfolio_id:string|null}>(`insert into service_fee_revisions(
      engagement_id,catalog_version_id,revision,purpose,mode,term_months,base_fee_cents,jurisdiction_cents,complexity_cents,
      hours,labor_rate_cents,partner_cents,other_cost_cents,basis,evidence_url)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,12.35,$10,2345,12,'Synthetic basis','https://example.invalid/fee')
      returning id,fee_cents,budget_cents,portfolio_id`,
      [engagement,catalog,revision,purpose,mode,fixed?1:6,fixed?fixedBase:200000,fixed?33:250,fixed?-21:-100,rate]);
  };
  const [{id:fixedFee,fee_cents:fixedTotal,budget_cents:costBudget}]=await makeFee(fixedEngagement,"fixed","Fix 1");
  assert.equal(Number(fixedTotal),123468);
  assert.equal(Number(costBudget),45039);
  const [{id:retainerFee,fee_cents:retainerTotal,portfolio_id:feePortfolio}]=await makeFee(retainerEngagement,"retainer","Ret 1");
  assert.equal(Number(retainerTotal),1200150);
  assert.equal(feePortfolio,portfolio);
  const [{id:unknownFee}]=await makeFee(fixedEngagement,"fixed","Unknown","amendment",null);
  const approveFee=(fee:string)=>q("select transition_service_fee($1,'approve','Synthetic review')",[fee]);
  const activateFee=(fee:string,deposit:string|null="https://example.invalid/deposit",amanda:string|null="https://example.invalid/amanda",existingTerms:string|null=null)=>
    q("select transition_service_fee($1,'activate','Synthetic acceptance','https://example.invalid/signed',$2,$3,$4)",[fee,deposit,amanda,existingTerms]);
  const importCost=()=>q(`insert into service_actual_costs(engagement_id,kind,posted_on,cents,description,source_url,source_ref)
    values($1,'labor','2020-01-02',12345,'Synthetic cost','https://example.invalid/cost','one')`,[fixedEngagement]);
  await assert.rejects(importCost,/Activate/);
  await role("bd");await assert.rejects(()=>approveFee(fixedFee),/authorized/);
  await role("phil");
  await assert.rejects(()=>approveFee(unknownFee),/cost basis/);
  await approveFee(fixedFee);await approveFee(retainerFee);
  await assert.rejects(()=>activateFee(fixedFee,null),/signed proposal and deposit/);
  await assert.rejects(()=>activateFee(fixedFee,undefined,null),/Amanda/);
  await activateFee(fixedFee);await activateFee(retainerFee);
  await importCost();
  await assert.rejects(importCost,/duplicate|unique/i);
  const actual=Number((await q<{total:string}>("select sum(cents) as total from service_actual_costs where engagement_id=$1",[fixedEngagement]))[0].total);
  assert.equal(Number(fixedTotal)-actual,111123,"fixed-fee actual gross profit");
  assert.equal(Number(costBudget)-actual,32694,"fixed-fee remaining budget");
  assert.equal(Number(retainerTotal)-Number(costBudget),1155111,"retainer planned profit");
  const feeRound=(n:number,fee:string|null)=>q(`insert into service_comment_rounds(engagement_id,round_number,fee_revision_id,source_url)
    values($1,$2,$3,'https://example.invalid/comments')`,[fixedEngagement,n,fee]);
  await feeRound(1,null);
  await assert.rejects(()=>feeRound(2,fixedFee),/separate active fee/);
  const [{id:commentFee}]=await makeFee(fixedEngagement,"fixed","Extra comment","additional_comments");
  await approveFee(commentFee);
  await assert.rejects(()=>activateFee(commentFee,undefined,null),/Amanda/);
  await activateFee(commentFee,undefined,null,"https://example.invalid/existing-signed-terms");
  await feeRound(2,commentFee);
  await assert.rejects(()=>feeRound(3,commentFee),/duplicate|unique/i);
  console.log("Fixed fee, portfolio retainer, gates and cent-exact profitability checked.");
  const eng=retainerEngagement;
  const paused=await findEngagement(id(101));
  const putIntake=(engagement:string)=>q(`insert into engineering_site_records(engagement_id,kind,title,notes,jurisdiction,
    source_url,reviewed_on,status) values($1,'intake','TEST Site','Synthetic site intake','VA','https://example.invalid/site','2020-01-02','verified')`,[engagement]);
  await putIntake(eng);
  const assign=(engagement:string,discipline:string,role:string,person:string,licensed=false,partner:string|null=null)=>
    q<{id:string}>(`insert into engineering_assignments(engagement_id,discipline,reviewer_role,person,partner_org,assignment_url,
      license_jurisdiction,license_reference,license_verified_on,license_expires_on,license_source)
      values($1,$2,$3,$4,$5,'https://example.invalid/assignment',$6,$7,$8,$9,$10) returning id`,
      [engagement,discipline,role,person,partner,...(licensed?["VA","TEST REGISTRATION","2020-01-01","2099-01-01","https://example.invalid/license"]:[null,null,null,null,null])]);
  await assert.rejects(()=>assign(eng,"electrical","partner","TEST Electric"),/check constraint/);
  const [{id:lead}]=await assign(eng,"civil","lead","TEST Author");
  const [{id:eor}]=await assign(eng,"civil","eor","TEST EOR",true);
  const [{id:unverifiedEor}]=await assign(eng,"civil","eor","TEST Unverified");
  const [{id:field}]=await assign(eng,"civil","field","TEST Field");
  const [{id:authorField}]=await assign(eng,"civil","field","TEST Author");
  const [{id:qa}]=await assign(eng,"civil","qa","TEST QA");
  const [{id:pausedAuthor}]=await assign(paused,"civil","lead","TEST Pending");
  const drawing=(engagement:string,author:string,stage:string,rev:string)=>
    q<{id:string}>(`insert into engineering_deliverable_revisions(engagement_id,document_code,title,revision,discipline,stage,author_id,source_url)
      values($1,'SITE-P1','TEST Site Plan',$2,'civil',$3,$4,'https://example.invalid/drawing') returning id`,
      [engagement,rev,stage,author]);
  const [{id:sixty}]=await drawing(eng,lead,"sixty","60-A");
  const [{id:pausedDrawing}]=await drawing(paused,pausedAuthor,"layout","LA");
  const workBasis=(author:string,predecessors:string[])=>q("insert into engineering_work_basis(deliverable_id,revision,assignment_id,planning_hours,workdays,predecessor_ids,assumptions,review_url) values($1,1,$2,24.5,5,$3::uuid[],'TEST discipline work estimate','https://example.invalid/work-basis')",[sixty,author,predecessors]);
  await assert.rejects(()=>workBasis(pausedAuthor,[]),/same-site assigned discipline/);await assert.rejects(()=>workBasis(lead,[pausedDrawing]),/same-site revisions/);await workBasis(lead,[]);
  const drawingSource=(await q<ScheduleSource>("select * from precon_schedule_sources($1)",[eng])).find(source=>source.key==="drawing/"+sixty);assert.equal(drawingSource?.duration,5);
  assert.equal(Number((await q<{planning_hours:number}>("select planning_hours from engineering_work_basis where deliverable_id=$1",[sixty]))[0].planning_hours),24.5);

  const advance=(revision:string,target:string,issue:string|null=null)=>
    q("select transition_engineering_revision($1,$2,$3,$4)",[revision,target,issue,issue?"https://example.invalid/issue":null]);
  const engReview=(revision:string,kind:string,reviewer:string)=>
    q(`insert into engineering_review_evidence(revision_id,kind,reviewer_id,evidence_url,reviewed_on,note)
      values($1,$2,$3,'https://example.invalid/review','2020-01-03','Synthetic technical evidence')`,[revision,kind,reviewer]);
  await assert.rejects(()=>advance(pausedDrawing,"working"),/authorization and deposit/);
  await assert.rejects(()=>advance(sixty,"working"),/criteria approval/);
  await assert.rejects(()=>engReview(sixty,"criteria",unverifiedEor),/verified coverage/);
  await engReview(sixty,"criteria",eor);
  await advance(sixty,"working");
  await assert.rejects(()=>advance(sixty,"review"),/EOR acceptance/);
  await engReview(sixty,"eor_sixty",eor);
  await advance(sixty,"review");
  await assert.rejects(()=>advance(sixty,"issued","2020-01-04"),/constructability review/);
  await assert.rejects(()=>engReview(sixty,"constructability",authorField),/independent assigned field reviewer/);
  await engReview(sixty,"constructability",field);
  await engReview(sixty,"qa",qa);
  await advance(sixty,"issued","2020-01-04");
  const [{id:final}]=await drawing(eng,lead,"final","IFC-A");
  await engReview(final,"criteria",eor);
  await advance(final,"working");await advance(final,"review");
  await engReview(final,"constructability",field);await engReview(final,"qa",qa);
  await advance(final,"issued","2020-01-05");
  assert.equal((await q<{status:string}>("select status from engineering_deliverable_revisions where id=$1",[sixty]))[0].status,"superseded");
  await q("set role authenticated");await role("bd");
  assert.equal((await q("select * from engineering_deliverable_revisions")).length,0);
  await q("reset role");await role("phil");
  console.log("Feasibility source, EOR criteria and 60 percent, independent field and QA, and revision issue gates checked.");
  const createPermit=(identifier:string,engagement=eng)=>q<ServicePermit>(`insert into service_permits(
    engagement_id,identifier,title,jurisdiction,research_url,verified_on,requirements,submission_owner,
    start_on,target_on,review_days,turnaround_days,owner_extra_cycles)
    values($1,$2,'TEST permit','TEST AHJ','https://example.invalid/research','2020-01-01','TEST requirements',
      'TEST lead','2020-01-01','2020-02-01',10,2,1) returning *`,[engagement,identifier]);
  await assert.rejects(()=>createPermit("Wrong scope",fixedEngagement),/no permitting scope/);
  const [permit]=await createPermit("01"), [dependent]=await createPermit("02");
  const link=async (child:string,parent:string)=>
    q<PermitDependency>("insert into service_permit_dependencies(permit_id,predecessor_id) values($1,$2) returning *",[child,parent]);
  const dependencies=await link(dependent.id,permit.id);
  await assert.rejects(()=>link(permit.id,dependent.id),/cycle/);
  const iso=(value:unknown)=>value instanceof Date?value.toISOString().slice(0,10):String(value);
  const networkPermits=[permit,dependent].map(row=>({...row,start_on:iso(row.start_on),target_on:iso(row.target_on)}));
  const schedule=permitRegisterSchedule(networkPermits,dependencies);
  assert.equal(schedule[1].pricingFinish,"2020-01-21");
  assert.equal(schedule[1].ownerFinish,"2020-02-14");
  assert.equal(schedule[1].floatDays,-13);
  const permitStatus=(status:string,reference:string,application:string|null=null)=>q(
    "select transition_service_permit($1,$2,'2020-01-05',$3,'Synthetic lifecycle','https://example.invalid/actual',$4)",
    [permit.id,status,reference,application]);
  const permitEvent=(kind:string,reference:string,related:string|null=null,feeCents:number|null=null)=>
    q<{id:string}>(`insert into service_permit_events(permit_id,kind,event_on,reference,notes,source_url,related_event_id,fee_cents)
      values($1,$2,'2020-01-04',$3,'Synthetic event','https://example.invalid/event',$4,$5) returning id`,
      [permit.id,kind,reference,related,feeCents]);
  await assert.rejects(()=>permitStatus("ready","Ready 1"),/portal audit/);
  for(const kind of ["research","ahj_meeting","portal_audit","signatures","schedule_confirmed"])await permitEvent(kind,kind);
  await assert.rejects(()=>permitStatus("ready","Ready 1"),/required permit checklist/);
  await q(`insert into service_permit_checklist(permit_id,title,evidence_url,verified_on)
    values($1,'TEST drainage plans','https://example.invalid/check','2020-01-04')`,[permit.id]);
  await permitStatus("ready","Ready 1");
  await assert.rejects(()=>permitStatus("submitted","Sub 1"),/application revision/);
  const [{id:app1}]=await permitEvent("application","A1");
  await permitStatus("submitted","Sub 1",app1);await permitStatus("agency_review","Cycle 1");
  const [{id:comment}]=await permitEvent("comment","C1");
  await assert.rejects(()=>permitStatus("approved","Approval 1"),/agency comments/);
  await permitStatus("revision_required","Revisions");
  const [{rows:revisionSnapshot}]=await q<{rows:PortfolioDeliverySite[]}>(
    "select portfolio_delivery_snapshot($1,'AMH') as rows",[portfolio]);
  assert.equal(revisionSnapshot[0].permit_ready,0);
  assert.equal(revisionSnapshot[0].permit_revisions,1);
  await assert.rejects(()=>permitStatus("ready","Ready 2"),/outstanding agency comments/);
  await permitEvent("response","R1",comment);
  const [{id:app2}]=await permitEvent("application","A2");
  await permitStatus("ready","Ready 2");await assert.rejects(()=>permitStatus("submitted","Sub 2",app1),/new application revision/);
  await permitStatus("submitted","Sub 2",app2);
  await permitEvent("fee","Receipt",null,12345);
  await permitStatus("agency_review","Cycle 2");
  await permitEvent("condition","Condition 1");
  await permitStatus("approved","Approval 1");await permitStatus("closed","Archive");
  assert.equal((await q<{status:string}>("select status from service_permits where id=$1",[permit.id]))[0].status,"closed");
  await q("set role authenticated");await role("bd");
  assert.equal((await q("select * from service_permits")).length,0);
  await assert.rejects(()=>permitStatus("approved","Restricted"),/Not authorized/);
  await q("reset role");await role("phil");
  console.log("Permit research to approval, evidence, application revisions, fees, conditions and float checked.");
  await q("update bd_opportunities set portfolio_id=$1 where id=$2",[portfolio,id(105)]);
  await q("insert into bd_opportunities(id,company_id,name,project_id,portfolio_id) values($1,$2,'Duplicate link',$3,$4)",
    [id(150),company,project,portfolio]);
  const snapshotOf=async(companyName:string)=>(await q<{rows:PortfolioDeliverySite[]|null}>(
    "select portfolio_delivery_snapshot($1,$2) as rows",[portfolio,companyName]))[0].rows;
  const amh=(await snapshotOf("AMH"))!;
  const ahc=(await snapshotOf("AHC"))!;
  assert.deepEqual(amh.map(site=>site.name).sort(),["TEST engineering_permitting","TEST engineering_support"]);
  assert.equal(ahc.length,1,"a project linked from two opportunities counts as one site");
  const amhTotals=portfolioFinancialTotals(amh),ahcTotals=portfolioFinancialTotals(ahc);
  assert.equal(String(amhTotals.fee_cents.cents),"1447086");
  assert.equal(String(amhTotals.actual_cents.cents),"12345");
  assert.equal(String(ahcTotals.epc_estimate_cents.cents),"10000");
  assert.equal(amhTotals.epc_estimate_cents.recorded,0);
  const csv=clientPortfolioCsv([...amh,{...amh[0],name:"=2+2"}]);
  assert.match(csv,/"TEST engineering_support"/);
  assert.match(csv,/"'=2\+2"/);
  assert.doesNotMatch(csv,/1447086|12345|internal margin|buy-side|contractor|cost_cents/i);
  await q("grant select on public.bd_precon_records to authenticated");
  await q("set role authenticated");await role("bd");assert.equal(await snapshotOf("AMH"),null);
  await q("reset role");await role("phil");
  console.log("Portfolio site deduplication, entity isolation, exact totals and client-safe fields checked.");
  const ownerEngagement=await findEngagement(id(104));
  await q("update bd_opportunities set project_id=$1 where id=$2",[project,id(104)]);
  const assignment=(name:string,role:string)=>q<{id:string}>(`insert into owner_rep_assignments(
    engagement_id,name,role,authority_scope,source_url,starts_on)
    values($1,$2,$3,'Synthetic defined authority','https://example.invalid/authority','2020-01-01') returning id`,[ownerEngagement,name,role]);
  const [{id:representative}]=await assignment("TEST Independent Representative","representative");
  const [{id:ownerContact}]=await assignment("TEST Owner Decision Contact","owner_contact");
  const oversight=(kind:string,assigned:string,responsibility:string,summary:string|null,progress:number|null=null,amount:number|null=null,
    relatedKind:string|null=null,relatedId:string|null=null)=>q<{id:string}>(`insert into owner_rep_records(
      engagement_id,assignment_id,kind,responsibility,observed_on,title,internal_note,owner_summary,source_url,
      progress_pct,budget_cents,related_kind,related_id)
      values($1,$2,$3,$4,'2020-01-03','TEST review','INTERNAL RESTRICTED COST NOTE',$5,
      'https://example.invalid/private-source',$6,$7,$8,$9) returning id`,
    [ownerEngagement,assigned,kind,responsibility,summary,progress,amount,relatedKind,relatedId]);
  const reviewOversight=(rec:string)=>q("select review_owner_oversight_record($1,'https://example.invalid/independent')",[rec]);
  const [{id:observation}]=await oversight("observation",representative,"contractor","Verify laydown access before mobilization.");
  await assert.rejects(()=>reviewOversight(observation),/authorization and deposit/);
  const [{id:ownerFee}]=await makeFee(ownerEngagement,"fixed","Owner base");
  await approveFee(ownerFee);await activateFee(ownerFee);
  await reviewOversight(observation);
  await assert.rejects(()=>oversight("owner_decision",representative,"owner","Invalid assumed action."),/owner contact/);
  const [{id:ownerDecision}]=await oversight("owner_decision",ownerContact,"owner","Owner recorded approval of access planning.");
  await reviewOversight(ownerDecision);
  const [{id:changeReview}]=await oversight("change_recommendation",representative,"owner","Review proposed alternate gate.",null,719);
  await reviewOversight(changeReview);
  const [{id:rfi}]=await q<{id:string}>("insert into rfis(project_id) values($1) returning id",[project]);
  const [{id:rfiReview}]=await oversight("rfi_review",representative,"designer","Design response pending.",null,null,"rfi",rfi);
  await reviewOversight(rfiReview);
  await assert.rejects(()=>oversight("rfi_review",representative,"designer","Foreign source",null,null,"rfi",id(999)),/linked project/);
  const [{id:progressRecord}]=await oversight("progress",representative,"contractor","Mobilization progress observed.",12.5);
  await reviewOversight(progressRecord);
  await oversight("escalation",representative,"owner","DRAFT SHOULD NOT EXPORT");
  const freezeOwner=()=>q<{id:string}>(`select freeze_owner_oversight_report($1,'TEST Owner Advisory','2020-01-01','2020-01-05','Synthetic review') as id`,
    [ownerEngagement]);
  const [{id:ownerReport}]=await freezeOwner();
  assert.equal((await freezeOwner())[0].id,ownerReport);
  const frozenOwner=(await q<{report_json:unknown}>("select report_json from owner_rep_reports where id=$1",[ownerReport]))[0].report_json;
  assert.match(JSON.stringify(frozenOwner),/Review proposed alternate gate/);
  assert.match(JSON.stringify(frozenOwner),/owner_decision/);
  assert.doesNotMatch(JSON.stringify(frozenOwner),/RESTRICTED|private-source|DRAFT SHOULD NOT EXPORT|719/);
  assert.equal(Number((await q<{contract_value:string}>("select contract_value from projects where id=$1",[project]))[0].contract_value),120);
  await q("set role authenticated");await role("bd");
  assert.equal((await q("select * from owner_rep_reports")).length,0);
  await assert.rejects(freezeOwner,/Not authorized/);
  await q("reset role");await role("phil");
  console.log("Owner representation authority, sources, advisory review, permissions and clean frozen report checked.");
  const addLockedSite=async(n:number)=>{
    await q("insert into bd_opportunities(id,company_id,name,portfolio_id) values($1,$2,$3,$4)",[id(n),company,"TEST fixed-rate site "+n,portfolio]);
    return (await q<{id:string}>(`insert into service_engagements(opportunity_id,engagement_type,operating_company,service_codes)
      values($1,'rfp_estimating','AMH','{commercial}') returning id`,[id(n)]))[0].id;
  };
  const lockedSite=await addLockedSite(210),nextSite=await addLockedSite(211);
  const [{id:lockFirst}]=await makeFee(lockedSite,"fixed","First fixed site");
  await approveFee(lockFirst);await activateFee(lockFirst);
  const [{id:lockMismatch}]=await makeFee(nextSite,"fixed","Mismatched fixed site","base",3456,123457);
  await approveFee(lockMismatch);
  await assert.rejects(()=>activateFee(lockMismatch),/first contracted site set this portfolio fixed rate/);
  const [{id:lockMatch}]=await makeFee(nextSite,"fixed","Matched fixed site");
  await approveFee(lockMatch);await activateFee(lockMatch);
  console.log("Fixed pricing carried across portfolio sites and existing signed comment terms verified.");
  // Carry a complete distributed-generation engagement through the delivery registers and its portfolio snapshot.
  const dgOpportunity=id(101);
  const dgPortfolio=id(212);
  await q("insert into bd_portfolios(id,company_id,name) values($1,$2,'TEST DG Delivery')",[dgPortfolio,company]);
  await q("update bd_opportunities set portfolio_id=$1 where id=$2",[dgPortfolio,dgOpportunity]);
  const [{id:dgFee}]=await makeFee(paused,"fixed","DG contracted scope");
  await approveFee(dgFee);await activateFee(dgFee);
  await putIntake(paused);
  for(const kind of ["constraint","source_document","survey","geotechnical","environmental","interconnection","owner_budget","criteria"]){
    await q(`insert into engineering_site_records(engagement_id,kind,title,notes,jurisdiction,source_url,reviewed_on,status,budget_cents)
      values($1,$2,$2,'Reviewed synthetic DG source','VA','https://example.invalid/dg-source','2020-01-02','verified',$3)`,
      [paused,kind,kind==="owner_budget"?9876543:null]);
  }
  await assign(paused,"electrical","partner","TEST Electrical Partner",false,"TEST Independent Engineering");
  const [{id:dgEor}]=await assign(paused,"civil","eor","TEST DG EOR",true);
  const [{id:dgField}]=await assign(paused,"civil","field","TEST DG Field");
  const [{id:dgQa}]=await assign(paused,"civil","qa","TEST DG QA");
  await engReview(pausedDrawing,"criteria",dgEor);
  await advance(pausedDrawing,"working");await advance(pausedDrawing,"review");
  await engReview(pausedDrawing,"constructability",dgField);await engReview(pausedDrawing,"qa",dgQa);
  await advance(pausedDrawing,"issued","2020-01-05");
  const [dgPermit]=await createPermit("TEST DG grading",paused);
  for(const kind of ["research","ahj_meeting","portal_audit","signatures","schedule_confirmed","condition"]){
    await q(`insert into service_permit_events(permit_id,kind,event_on,reference,notes,source_url)
      values($1,$2,'2020-01-04',$2,'Synthetic DG protocol','https://example.invalid/dg-protocol')`,[dgPermit.id,kind]);
  }
  await q(`insert into service_permit_checklist(permit_id,title,evidence_url,verified_on)
    values($1,'TEST DG approved layout','https://example.invalid/dg-layout','2020-01-04')`,[dgPermit.id]);
  const [{id:dgApplication}]=await q<{id:string}>(`insert into service_permit_events(permit_id,kind,event_on,reference,notes,source_url)
    values($1,'application','2020-01-04','DG R1','Synthetic application','https://example.invalid/dg-application') returning id`,[dgPermit.id]);
  for(const status of ["ready","submitted","agency_review","approved"]){
    await q("select transition_service_permit($1,$2,'2020-01-05',$2,'Synthetic DG decision','https://example.invalid/dg-decision',$3)",
      [dgPermit.id,status,status==="submitted"?dgApplication:null]);
  }
  await q("insert into rfp_rounds(id,opportunity_id,label) values($1,$2,'TEST DG contractor evaluation')",[id(213),dgOpportunity]);
  await q("insert into rfp_bidders(id,round_id,firm,package,status) values($1,$2,'TEST DG Bidder','civil','received')",[id(214),id(213)]);
  await q("insert into rfp_bid_lines(id,bidder_id,package,description,amount,sort_order) values($1,$2,'civil','DG site package',911.37,1)",[id(215),id(214)]);
  await q("update rfp_bidders set lines_confirmed_at=now(),printed_total=911.37 where id=$1",[id(214)]);
  await q(`update service_engagement_milestones set status='verified',assigned_to='TEST DG delivery lead',
    evidence_url='https://example.invalid/dg-readiness' where engagement_id=$1 and milestone_key in ('packages','feasibility','design','permit','report')`,[paused]);
  const [{rows:dgReport}]=await q<{rows:PortfolioDeliverySite[]}>(
    "select portfolio_delivery_snapshot($1,'AMH') as rows",[dgPortfolio]);
  assert.equal(dgReport.length,1);
  assert.equal(dgReport[0].project_id,null);
  assert.equal(Number(dgReport[0].verified_work),6);
  assert.equal(Number(dgReport[0].deliverable_issued),1);
  assert.equal(Number(dgReport[0].permit_approved),1);
  assert.equal(dgReport[0].owner_budget_cents,"9876543");
  assert.equal(dgReport[0].fee_cents,"123468");
  assert.match(clientPortfolioCsv(dgReport),/TEST preconstruction/);
  assert.doesNotMatch(clientPortfolioCsv(dgReport),/9876543|123468|DG Bidder/);

  const [{id:scopeFee}]=await makeFee(eng,"fixed","Permit response scope","additional_scope");
  await approveFee(scopeFee);
  await assert.rejects(()=>activateFee(scopeFee,undefined,null),/Amanda/);
  await activateFee(scopeFee);
  const retainerActual=54321;
  await q(`insert into service_actual_costs(engagement_id,kind,posted_on,cents,description,source_url,source_ref)
    values($1,'partner','2020-01-06',$2,'Synthetic partner delivery','https://example.invalid/partner','DG-PORTFOLIO-1')`,
    [eng,retainerActual]);
  const recomputed=portfolioFinancialTotals((await snapshotOf("AMH"))!);
  assert.equal(String(recomputed.fee_cents.cents),String(1200150+5*123468));
  assert.equal(String(recomputed.actual_cents.cents),String(actual+retainerActual));
  assert.equal(Number(retainerTotal)-retainerActual,1145829);

  const [{id:escalated}]=await oversight("escalation",representative,"owner","Escalate the outstanding permit timing.");
  await reviewOversight(escalated);
  const [{id:ownerBudget}]=await oversight("owner_budget",representative,"owner","Owner reviewed the updated budget basis.",null,102030);
  await reviewOversight(ownerBudget);
  const [{id:ownerSchedule}]=await q<{id:string}>(`insert into owner_rep_records(
    engagement_id,assignment_id,kind,responsibility,observed_on,title,internal_note,owner_summary,source_url,baseline_on,forecast_on)
    values($1,$2,'schedule','contractor','2020-01-03','TEST schedule review','Internal forecast note',
      'Milestone moved by two days.','https://example.invalid/dg-schedule','2020-01-07','2020-01-09') returning id`,[ownerEngagement,representative]);
  await reviewOversight(ownerSchedule);
  const [{id:updatedOwnerReport}]=await q<{id:string}>(`select freeze_owner_oversight_report(
    $1,'TEST Owner Escalation','2020-01-01','2020-01-06','Synthetic second review') as id`,[ownerEngagement]);
  const updatedOwner=(await q<{report_json:unknown}>("select report_json from owner_rep_reports where id=$1",[updatedOwnerReport]))[0].report_json;
  assert.match(JSON.stringify(updatedOwner),/Escalate the outstanding permit timing/);
  assert.match(JSON.stringify(updatedOwner),/Milestone moved by two days/);
  assert.doesNotMatch(JSON.stringify(updatedOwner),/102030|Internal forecast note/);
  console.log("DG readiness handoff, retainer actuals, additional scope and owner escalation reconciled.");
  // Package revisions retain exact catalog identities and reject cross-company modules.
  const packageModule=(company:string,name:string)=>q<{id:string}>(`insert into service_catalog_versions
    (operating_company,service_code,name,revision,scope,inclusions,exclusions,deliverables,evidence_url)
    values($1,'commercial',$2,'1','Synthetic scope','Synthetic inclusion','Synthetic exclusion','Synthetic deliverable','https://example.invalid/package') returning id`,[company,name]);
  await q("insert into bd_opportunities(id,company_id,name) values($1,$2,'TEST Rapid site')",[id(222),company]);
  const [{id:rapidEngagement}]=await q<{id:string}>(`insert into service_engagements
    (opportunity_id,engagement_type,operating_company,service_codes)
    values($1,'rapid_precon','AMH','{commercial,feasibility}') returning id`,[id(222)]);
  await q(`insert into engineering_site_records(engagement_id,kind,title,notes,source_url,status)
    values($1,'intake','TEST rapid intake','Synthetic site','https://example.invalid/site','open')`,[rapidEngagement]);
  await q("update service_engagements set service_codes='{commercial,feasibility,sourcing,permitting}' where id=$1",[rapidEngagement]);
  assert.equal((await q("select * from engineering_site_records where engagement_id=$1",[rapidEngagement])).length,1);
  assert.equal((await q("select * from service_engagement_milestones where engagement_id=$1",[rapidEngagement])).length,4);
  // The frozen Rapid proposal requires individual price and commercial approvals.
  const rapidDraft=id(223);
  await q("update bd_opportunities set stage='bidding' where id=$1",[id(222)]);
  const rapidPriceSnapshot={rollup:{missing:0,selfPending:0},prices:[{code:"C-1",price:{status:"priced",amount:100}},{code:"C-2",price:{status:"excluded",amount:0}}]};
  await q("insert into bd_proposal_drafts(id,opportunity_id,revision_type,price,equipment_basis,expected_decision_date,snapshot,breakdown) values($1,$2,'final',100,'epc_furnished','2027-01-01',$3::jsonb,$4::jsonb)",[rapidDraft,id(222),JSON.stringify(rapidPriceSnapshot),JSON.stringify([{category:"civil",label:"Civil",amount:100}])]);
  await role("bd");await assert.rejects(()=>q("select transition_bd_proposal($1,'review')",[rapidDraft]),/Not authorized/);
  await role("phil");await q("select transition_bd_proposal($1,'review')",[rapidDraft]);
  await assert.rejects(()=>q("select transition_bd_proposal($1,'approve')",[rapidDraft]),/Review evidence required/);
  const priceEvidence=(index:number)=>q("insert into bd_rapid_price_reviews(draft_id,line_index,source_url,review_note) values($1,$2,'https://example.invalid/verified','TEST synthetic reviewed source')",[rapidDraft,index]);
  await q("set role authenticated");
  await priceEvidence(0);
  await assert.rejects(()=>priceEvidence(2),/Choose a priced frozen line/);
  await assert.rejects(()=>q("select transition_bd_proposal($1,'approve')",[rapidDraft]),/Review evidence required/);
  await role("bd");await assert.rejects(()=>priceEvidence(1),/Not authorized|row-level security/);
  await role("phil");await priceEvidence(1);
  await q("select transition_bd_proposal($1,'approve')",[rapidDraft]);
  await assert.rejects(()=>priceEvidence(1),/unapproved frozen draft|duplicate key/);
  await q("reset role");
  console.log("Rapid AMH frozen line and commercial price evidence gate passed; unauthorized direct transition and unreviewed approval denied.");
  const [{id:amhModule}]=await packageModule("AMH","TEST AMH package module");
  const [{id:ahcModule}]=await packageModule("AHC","TEST AHC package module");
  const createPackage=(revision:string,modules:string[])=>q<{id:string}>(`insert into service_package_versions
    (operating_company,name,revision,audience,module_ids,scope_note)
    values('AMH','TEST draft package',$1,'either',$2::uuid[],'TEST planning assumptions') returning id`,[revision,modules]);
  await assert.rejects(()=>createPackage("1",[ahcModule]),/package company/);
  await assert.rejects(()=>createPackage("1",[amhModule,amhModule]),/distinct catalog/);
  const [{id:packageOne}]=await createPackage("1",[amhModule]);
  const [{id:packageTwo}]=await createPackage("2",[amhModule]);
  assert.notEqual(packageOne,packageTwo);
  const addScope=(version:string,revision:string,addons:string[]=[])=>q<{id:string}>(`insert into service_package_scopes
    (engagement_id,package_version_id,revision,purpose,review_source,selected_addons)
    values($1,$2,$3,'initial','https://example.invalid/scope',$4::uuid[]) returning id`,[rapidEngagement,version,revision,addons]);
  await assert.rejects(()=>addScope(packageOne,"1",[ahcModule]),/optional package modules/);
  const [{id:packageScope}]=await addScope(packageOne,"1");
  await assert.rejects(()=>q("update service_package_versions set scope_note='changed' where id=$1",[packageOne]),/immutable/);
  await assert.rejects(()=>q("update service_package_scopes set package_version_id=$2 where id=$1",[packageScope,packageTwo]),/immutable/);
  assert.equal((await q<{package_version_id:string}>("select package_version_id from service_package_scopes where id=$1",[packageScope]))[0].package_version_id,packageOne);
  await q("set role authenticated");
  await role("bd");
  assert.equal((await q("select * from service_package_versions")).length,0);
  assert.equal((await q("select * from service_package_scopes")).length,0);
  await assert.rejects(()=>createPackage("3",[amhModule]),/row-level security|package company/);
  await role("phil");
  assert.equal((await q("select * from service_package_versions")).length,2);
  await q("reset role");
  console.log("Package version ownership, immutable scope history and role access checked.");
  const [{id:sourcingModule}]=await q<{id:string}>(`insert into service_catalog_versions
    (operating_company,service_code,name,revision,scope,inclusions,exclusions,deliverables,planning_hours,evidence_url)
    values('AMH','sourcing','TEST estimating module','1','TEST scope','TEST included','TEST excluded','TEST estimate',12,'https://example.invalid/catalog') returning id`);
  const packagePlan=(cycle=false)=>[
    {module_id:amhModule,label:"TEST verify scope",planning_hours:1,due_offset_days:2,dependency_ids:cycle?[sourcingModule]:[]},
    {module_id:sourcingModule,label:"TEST budget estimate",planning_hours:12,due_offset_days:5,dependency_ids:[amhModule]},
  ];
  const dependentPackage=(revision:string,cycle:boolean)=>q<{id:string}>(`insert into service_package_versions
    (operating_company,name,revision,audience,module_ids,optional_module_ids,scope_note,module_plan)
    values('AMH','TEST modular upgrade',$1,'either',$2::uuid[],$3::uuid[],'TEST planning assumptions',$4::jsonb) returning id`,
    [revision,[amhModule],[sourcingModule],JSON.stringify(packagePlan(cycle))]);
  await assert.rejects(()=>dependentPackage("Invalid",true),/cycle/);
  const [{id:dependentPackageId}]=await dependentPackage("1",false);
  const [{id:expandedScope}]=await q<{id:string}>(`insert into service_package_scopes
    (engagement_id,package_version_id,revision,purpose,review_source,selected_addons,delivery_start)
    values($1,$2,'TEST expanded','upgrade','https://example.invalid/upgrade',$3::uuid[],'2026-01-01') returning id`,
    [rapidEngagement,dependentPackageId,[sourcingModule]]);
  assert.equal((await q("select * from service_scope_work where scope_id=$1",[expandedScope])).length,2);
  const verifyModule=(module:string)=>q(`update service_scope_work set status='verified',responsible_party='TEST lead',evidence_url='https://example.invalid/module'
    where scope_id=$1 and module_id=$2`,[expandedScope,module]);
  await assert.rejects(()=>verifyModule(sourcingModule),/prerequisite/);
  await verifyModule(amhModule);await verifyModule(sourcingModule);
  await assert.rejects(()=>verifyModule(sourcingModule),/Retain the verified/);
  const createScopedFee=(scope:string,catalogModule:string,revision:string,purpose="base")=>q<{id:string}>(`insert into service_fee_revisions
    (engagement_id,scope_id,catalog_version_id,revision,purpose,mode,base_fee_cents,hours,labor_rate_cents,partner_cents,other_cost_cents,basis,evidence_url)
    values($1,$2,$3,$4,$5,'fixed',10000,1,100,0,0,'TEST scoped fee','https://example.invalid/scoped-fee') returning id`,
    [rapidEngagement,scope,catalogModule,revision,purpose]);
  await assert.rejects(()=>createScopedFee(packageScope,sourcingModule,"Outside scope"),/containing this catalog module/);
  const [{id:initialScopeFee}]=await createScopedFee(packageScope,amhModule,"TEST first scope fee");
  const [{id:expandedScopeFee}]=await createScopedFee(expandedScope,sourcingModule,"TEST expanded scope fee");
  await approveFee(initialScopeFee);await activateFee(initialScopeFee);await approveFee(expandedScopeFee);await activateFee(expandedScopeFee);
  assert.equal((await q("select id from service_fee_revisions where engagement_id=$1 and status='active' and scope_id is not null",[rapidEngagement])).length,2);
  const [{id:scopeAmendment}]=await createScopedFee(expandedScope,sourcingModule,"TEST scoped amendment","amendment");
  await approveFee(scopeAmendment);await activateFee(scopeAmendment);
  assert.equal((await q("select id from service_fee_revisions where id=$1 and status='active'",[initialScopeFee])).length,1);
  assert.equal((await q("select id from service_fee_revisions where id=$1 and status='superseded'",[expandedScopeFee])).length,1);
  console.log("Package dependency graph, frozen work and concurrent scoped base fees with independent amendment checked.");

  const [{id:intake}]=await q<{id:string}>(`insert into engineering_site_records
    (engagement_id,kind,title,revision,notes,source_url,status,reviewed_on)
    values($1,'intake','TEST rapid reviewed intake','2','Synthetic site verification','https://example.invalid/site','verified','2020-01-01') returning id`,[rapidEngagement]);
  const assess=(revision:string,sourceIds:string[],utility="unknown")=>q<FeasibilityReview>(`insert into feasibility_review_versions
    (engagement_id,revision,address,latitude,longitude,parcel_ids,technology,size_basis,decision,rationale,
    layout_note,planning_note,utility_capacity,source_ids,review_url)
    values($1,$2,'TEST address',40,-75,'TEST parcel','ground_mount','Unknown capacity','hold','Utility confirmation needed',
      'Conceptual layout pending','Cost and timeline unknown',$3,$4::uuid[],'https://example.invalid/review') returning *`,
    [rapidEngagement,revision,utility,sourceIds]);
  await assert.rejects(()=>assess("1",[intake,intake]),/distinct current/);
  await assert.rejects(()=>assess("1",[intake],"documented"),/interconnection evidence/);
  const [{id:otherIntake}]=await q<{id:string}>(`insert into engineering_site_records
    (engagement_id,kind,title,notes,source_url,status,reviewed_on)
    values($1,'intake','TEST unrelated intake','Other site','https://example.invalid/other','verified','2020-01-01') returning id`,[eng]);
  await assert.rejects(()=>assess("1",[intake,otherIntake]),/distinct current/);
  const [assessment]=await assess("1",[intake]);
  const report=await feasibilityPdf({...assessment,reviewed_at:new Date(assessment.reviewed_at).toISOString()});
  assert.equal((await PDFDocument.load(report)).getPageCount(),3);
  await assert.rejects(()=>q("update feasibility_review_versions set decision='advance' where id=$1",[assessment.id]),/immutable/);
  await q("set role authenticated");await role("bd");
  assert.equal((await q("select * from feasibility_review_versions")).length,0);
  await q("reset role");await role("phil");
  console.log("Manual feasibility review: same-site provenance, unknown utility, immutability, access and three-page PDF checked.");
  const boundaryGeometry={type:"Polygon" as const,coordinates:[[[-75,40],[-74.999,40],[-74.999,40.001],[-75,40.001],[-75,40]]]};
  const overlay=await renderSiteLayout({name:"TEST parcel",geometries:[boundaryGeometry]},[],true,async()=>new Response("unavailable",{status:503}));
  assert(overlay.areaAcres>2&&overlay.areaAcres<3);assert(overlay.perimeterFeet>1200&&overlay.perimeterFeet<1500);assert.equal(overlay.aerialStatus,"unavailable");assert.equal(overlay.png.subarray(1,4).toString(),"PNG");
  const [{id:layoutDrawing}]=await q<{id:string}>("insert into takeoff_sources(opportunity_id) values($1) returning id",[id(222)]);
  const [{id:layoutLayer}]=await q<{id:string}>("insert into takeoff_layers(source_id) values($1) returning id",[layoutDrawing]);
  const [{id:unrelatedDrawing}]=await q<{id:string}>("insert into takeoff_sources(opportunity_id) values($1) returning id",[opp]);
  const [{id:unrelatedLayer}]=await q<{id:string}>("insert into takeoff_layers(source_id) values($1) returning id",[unrelatedDrawing]);
  const generatedPath=rapidEngagement+"/"+id(774)+".png";
  await q("set role authenticated");await q("insert into storage.objects(bucket_id,name) values('rapid-feasibility-layouts',$1)",[generatedPath]);
  const generateOverlay=(layer:string)=>q(`insert into feasibility_layout_evidence(engagement_id,storage_path,title,source_url,source_date,boundary_layer_id,mapped_acres,mapped_perimeter_ft,aerial_status,aerial_source_url)
    values($1,$2,'TEST generated overlay','https://example.invalid/drawing','2020-01-01',$3,$4,$5,'unavailable',$6)`,[rapidEngagement,generatedPath,layer,overlay.areaAcres,overlay.perimeterFeet,overlay.url]);
  await assert.rejects(()=>generateOverlay(unrelatedLayer),/Drawing layer must belong/);await generateOverlay(layoutLayer);await q("reset role");
  console.log("Georeferenced parcel overlay: exact ellipsoid area and perimeter, provider outage fallback and cross-site layer denial checked.");
  const layoutPath=rapidEngagement+"/"+id(770)+".png";
  await q("set role authenticated");
  await q("insert into storage.objects(bucket_id,name) values('rapid-feasibility-layouts',$1)",[layoutPath]);
  const [{id:layoutEvidence}]=await q<{id:string}>(`insert into feasibility_layout_evidence
    (engagement_id,storage_path,title,source_url,source_date) values($1,$2,'TEST concept layout','https://example.invalid/layout','2020-01-01') returning id`,
    [rapidEngagement,layoutPath]);
  const ratings=Object.keys(SCORECARD_FACTORS).map(factor=>({factor,rating:"unknown",reason:"TEST evidence remains open."}));
  const [ratedAssessment]=await q<FeasibilityReview>(`insert into feasibility_review_versions
    (engagement_id,revision,address,parcel_ids,technology,size_basis,decision,rationale,layout_note,planning_note,
      utility_capacity,source_ids,review_url,recipient,public_data_as_of,scorecard,next_steps,layout_evidence_id)
    values($1,'2','TEST address','TEST parcel','ground_mount','Unknown capacity','hold','TEST decision',
     'TEST concept assumptions','TEST planning constraints','unknown',$2::uuid[],'https://example.invalid/assessment',
     'TEST recipient','2020-01-01',$3::jsonb,'TEST follow-up steps',$4) returning *`,[rapidEngagement,[intake],JSON.stringify(ratings),layoutEvidence]);
  assert.equal(ratedAssessment.scorecard.length,8);
  assert.equal((await PDFDocument.load(await feasibilityPdf({...ratedAssessment,reviewed_at:iso(ratedAssessment.reviewed_at),public_data_as_of:iso(ratedAssessment.public_data_as_of)}))).getPageCount(),3);
  await q("delete from storage.objects where name=$1",[layoutPath]);
  assert.equal((await q("select id from storage.objects where name=$1",[layoutPath])).length,1,"retained layout survives attempted deletion");
  await role("bd");
  assert.equal((await q("select * from storage.objects where bucket_id='rapid-feasibility-layouts'")).length,0);
  assert.equal((await q("select * from feasibility_layout_evidence")).length,0);
  await assert.rejects(()=>q("insert into storage.objects(bucket_id,name) values('rapid-feasibility-layouts',$1)",[rapidEngagement+"/"+id(771)+".png"]),/row-level security/);
  await q("reset role");await role("phil");
  console.log("Approved-format scorecard, private layout storage policies and immutable evidence tested in isolated fixture.");

  const [{id:rateId}]=await q<{id:string}>(`insert into bd_reference_rates
    (state,line_code,scope,firm,source_project,bid_date,scale_basis,scale_quantity,amount,wage_basis,source_url,source_ref,in_stats)
    values('DE','C-1','TEST verified scope','TEST Firm','TEST source',current_date,'site',1,100,'Open shop','https://example.invalid/rate','TEST COMPANY USE',true) returning id`);
  const scopedRates=(opportunity:string)=>q<{id:string}>(`select id from reference_rates_for_opportunity($1,'DE',current_date-365,current_date)`,[opportunity]);
  assert.equal((await scopedRates(id(222))).some(row=>row.id===rateId),false);
  const addRateApproval=(owner:string,eligible:string)=>q(`insert into bd_rate_company_approvals
    (rate_id,source_company,eligible_company,permission_url,applicability,reviewed_on,expires_on)
    values($1,$2,$3,'https://example.invalid/permission','TEST approved scope',current_date,current_date+30)`,[rateId,owner,eligible]);
  await q("set role authenticated");
  await addRateApproval("AHC","AMH");
  await q("reset role");
  assert.equal((await scopedRates(id(222))).some(row=>row.id===rateId),true);
  await assert.rejects(()=>addRateApproval("AMH","AHC"),/documented ownership/);
  await assert.rejects(()=>q("update bd_rate_company_approvals set permission_url='https://example.invalid/changed' where rate_id=$1",[rateId]),/immutable/);
  await q("set role authenticated"); await role("bd");
  await assert.rejects(()=>scopedRates(id(222)),/Not authorized/);
  await q("reset role"); await role("phil");
  console.log("AMH benchmark company permission, preserved ownership and unauthorized role denial checked.");
  const amhAssembly=id(772),amhTakeoff=id(773);
  await q(`insert into bd_quantity_assemblies(id,operating_company,name,revision,kind,estimate_code,width_ft,depth_in,waste_pct,specification_url,notes)
    values($1,'AMH','Test road',1,'linear_volume','C-7',12,6,10,'https://example.invalid/amh-spec','Synthetic separate company')`,[amhAssembly]);
  await q("insert into takeoff_items(id,opportunity_id,label,quantity,unit) values($1,$2,'TEST AMH road length',270,'LF')",[amhTakeoff,id(222)]);
  const [{updated_at:amhUpdated}]=await q<{updated_at:string}>("select updated_at::text as updated_at from takeoff_items where id=$1",[amhTakeoff]);
  const assemblyFor=(definition:string)=>q<{id:string}>("select record_bd_quantity_candidate($1,$2,$3,270,$4::timestamptz,'TEST reviewed AMH quantity') as id",[id(222),definition,amhTakeoff,amhUpdated]);
  await assert.rejects(()=>assemblyFor(assembly),/company-owned/);
  const [{id:amhCandidate}]=await assemblyFor(amhAssembly);
  assert.equal(Number((await q<{candidate_quantity:string}>("select candidate_quantity from bd_quantity_candidates where id=$1",[amhCandidate]))[0].candidate_quantity),66);
  console.log("AHC quantity revisions cannot be selected on an AMH opportunity; separate AMH revision validated.");
  const rawRate=["DE","C-1","TEST reviewed civil","TEST vendor","TEST site","2020-01-01","site","1","100.25","Open shop","https://example.invalid/queue","TEST queued rate","yes","TEST"];
  const badRate=rawRate.map((value,index)=>RATE_HEADERS[index]==="wage_basis"?"Unknown":RATE_HEADERS[index]==="source_ref"?"TEST missing wage":value);
  const classified=classifyRateReview([[...RATE_HEADERS],rawRate,badRate,rawRate],["C-1"],"2026-12-18");
  assert.equal(classified.filter(row=>row.normalized).length,1);
  assert.equal(classified.filter(row=>!row.normalized).length,2);
  const stageQueue=()=>q<{id:string}>(`select stage_rate_review('AMH','test.csv',$1,'https://example.invalid/queue',$2::jsonb,$3::jsonb) as id`,
    ["d".repeat(64),JSON.stringify({valid:1,quarantined:2}),JSON.stringify(classified)]);
  const [{id:queue}]=await stageQueue();assert.equal((await stageQueue())[0].id,queue);
  const queued=await q<{id:string;row_number:number;normalized:unknown}>("select id,row_number,normalized from bd_rate_review_rows where batch_id=$1 order by row_number",[queue]);
  assert.equal(queued.length,3);
  assert.equal((await q("select id from bd_reference_rates where source_ref='TEST queued rate'")).length,0);
  const approveQueue=(row:string)=>q<{id:string}>("select approve_rate_review($1,'https://example.invalid/review','TEST applicability',current_date+30) as id",[row]);
  await assert.rejects(()=>approveQueue(queued[1].id),/Quarantined/);
  await assert.rejects(()=>approveQueue(queued[2].id),/Quarantined/);
  const [{id:approvedQueueRate}]=await approveQueue(queued[0].id);
  assert.equal((await approveQueue(queued[0].id))[0].id,approvedQueueRate);
  assert.equal(Number((await q<{amount:string}>("select amount from bd_reference_rates where id=$1",[approvedQueueRate]))[0].amount),100.25);
  assert.equal((await q("select id from bd_rate_company_approvals where rate_id=$1 and eligible_company='AMH'",[approvedQueueRate])).length,1);
  await q("set role authenticated");await role("bd");
  assert.equal((await q("select * from bd_rate_review_rows")).length,0);
  await assert.rejects(()=>stageQueue(),/Not authorized/);
  await q("reset role");await role("phil");
  console.log("Mixed rate queue retains invalid and duplicate rows, publishes reviewed eligible row once, scopes company permission and denies unauthorized access.");


  const crewSheet=id(223),crewLine=id(224);
  await q("insert into bid_sheets(id,company_id,opportunity_id) values($1,$2,$3)",[crewSheet,company,id(222)]);
  await q("insert into bid_sheet_lines(id,sheet_id,section,qty,uom) values($1,$2,'C',8000,'EA')",[crewLine,crewSheet]);
  await q("update bd_opportunities set state='DE' where id=$1",[id(222)]);await q("update bid_sheet_lines set code='C-1' where id=$1",[crewLine]);
  const reviewSiteRate=(lineId:string,min:number,max:number)=>q<RateSiteApplicability>(`insert into bd_rate_site_applicability(opportunity_id,line_id,rate_id,min_quantity,max_quantity,scope_note,exclusions,source_url,expires_on)
   values($1,$2,$3,$4,$5,'TEST same scope','TEST exclusions','https://example.invalid/scope',current_date+20) returning *`,[id(222),lineId,rateId,min,max]);
  await assert.rejects(()=>reviewSiteRate(line,1,1),/matching site estimate line/);await assert.rejects(()=>reviewSiteRate(crewLine,1,2),/Per-site observations/);
  const [siteApproval]=await reviewSiteRate(crewLine,1,1);
  const [siteRate]=await q<BdReferenceRate>("select * from bd_reference_rates where id=$1",[rateId]);
  const siteBasis={state:"DE",lineCode:"C-1",lineId:crewLine,basis:"site",quantity:1,wageBasis:"Open shop",today:iso(siteRate.bid_date)};
  const rateNormalized={...siteRate,bid_date:iso(siteRate.bid_date)};
  assert.equal(benchmark(withRateSiteReviews([rateNormalized],true,[]),siteBasis),null);
  const siteReviewed=withRateSiteReviews([rateNormalized],true,[{...siteApproval,expires_on:iso(siteApproval.expires_on)}]);
  assert.equal(benchmark(siteReviewed,siteBasis)?.median,100);assert.equal(benchmark(siteReviewed,{...siteBasis,quantity:2}),null);assert.equal(benchmark(siteReviewed,{...siteBasis,lineId:line}),null);
  console.log("Site-specific historical source applicability: matching line, same-site evidence, range, and exact candidate checked.");

  const crewVersion=(company:string,reviewed:boolean)=>q<{id:string}>(`insert into crew_assembly_versions
    (operating_company,name,revision,category,unit,production_per_shift,labor_per_shift_cents,equipment_per_shift_cents,
      shift_hours,wage_basis,region,composition,reviewed,evidence_url)
    values($1,'TEST module crew','1','modules','EA',400,430000,60000,10,'TEST wage','DE','TEST crew breakdown',$2,'https://example.invalid/crew') returning id`,[company,reviewed]);
  const [{id:crewId}]=await crewVersion("AMH",true);
  const [{id:otherCrewId}]=await crewVersion("AHC",true);
  const crewEstimate=(revision:string,crew:string,crews:number,self:number,sub:number,source:string|null,qty=8000,factor=1,ot=0)=>q<{
    id:string;crew_days:string;workdays:number;direct_cents:string;gc_cents:string;labor_cents:string
  }>(`insert into crew_estimate_versions
    (opportunity_id,line_id,crew_version_id,revision,total_quantity,self_quantity,crew_count,productivity_factor,
      subcontract_cents,subcontract_source,gc_per_workday_cents,overtime_per_shift_cents,basis,source_url)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,100000,$11,'TEST basis','https://example.invalid/takeoff') returning *`,
    [id(222),crewLine,crew,revision,qty,self,crews,factor,sub,source,ot]);
  const [oneCrew]=await crewEstimate("1",crewId,1,8000,0,null);
  assert.equal(Number(oneCrew.crew_days),20);
  assert.equal(oneCrew.workdays,20);
  assert.equal(Number(oneCrew.direct_cents),9800000);
  assert.equal(Number(oneCrew.gc_cents),2000000);
  const [twoCrews]=await crewEstimate("2",crewId,2,8000,0,null);
  assert.equal(twoCrews.workdays,10);
  assert.equal(Number(twoCrews.direct_cents),9800000);
  assert.equal(Number(twoCrews.gc_cents),1000000);
  const [hybrid]=await crewEstimate("3",crewId,2,4000,5000000,"https://example.invalid/subquote");
  assert.equal(Number(hybrid.direct_cents),9900000);
  assert.equal(hybrid.workdays,5);
  const [congested]=await crewEstimate("4",crewId,2,8000,0,null,8000,.8,10000);
  assert.equal(Number(congested.crew_days),25);
  assert.equal(congested.workdays,13);
  assert.equal(Number(congested.direct_cents),12500000);
  await assert.rejects(()=>crewEstimate("5",crewId,1,4000,0,null),/check constraint/);
  await assert.rejects(()=>crewEstimate("5",crewId,1,7000,0,null,7000),/retained quantity/);
  await assert.rejects(()=>crewEstimate("5",otherCrewId,1,8000,0,null),/opportunity company/);
  await assert.rejects(()=>q("update crew_estimate_versions set self_quantity=5000 where id=$1",[twoCrews.id]),/immutable/);
  await q("insert into crew_estimate_reviews(estimate_id,evidence_url) values($1,'https://example.invalid/review')",[twoCrews.id]);
  await assert.rejects(()=>q("select publish_crew_estimate($1)",[oneCrew.id]),/Review the estimate/);
  const [{id:published}]=await q<{id:string}>("select publish_crew_estimate($1) as id",[twoCrews.id]);
  assert.equal(Number((await q<{amount:string}>("select amount from bid_sheet_bids where bidder_id=$1",[published]))[0].amount),98000);
  assert.equal((await q<{id:string}>("select publish_crew_estimate($1) as id",[twoCrews.id]))[0].id,published);
  assert.equal((await q<{carry_bidder_id:string|null}>("select carry_bidder_id from bid_sheet_lines where id=$1",[crewLine]))[0].carry_bidder_id,null);
  await assert.rejects(()=>q("update bid_sheet_bids set amount=1 where bidder_id=$1",[published]),/immutable/);
  await q("select select_reviewed_crew_carry($1)",[twoCrews.id]);
  assert.equal((await q<{carry_bidder_id:string}>("select carry_bidder_id from bid_sheet_lines where id=$1",[crewLine]))[0].carry_bidder_id,published);
  await q("update bid_sheet_lines set qty=9000 where id=$1",[crewLine]);
  await assert.rejects(()=>q("select select_reviewed_crew_carry($1)",[twoCrews.id]),/working estimate changed/);
  await q("set role authenticated");await role("bd");
  assert.equal((await q("select * from crew_estimate_versions")).length,0);
  await q("reset role");await role("phil");
  console.log("Crew scenarios: 20 crew-days, 10 two-crew workdays, cents, GC, hybrid, congestion, overtime and ownership checked.");
  const roles=[
    {role:"TEST installer",classification:"TEST classification A",workers:5,hourly_cents:6000,regular_hours:8,overtime_hours:2,overtime_multiplier:1.5},
    {role:"TEST lead",classification:"TEST classification B",workers:2,hourly_cents:5000,regular_hours:10,overtime_hours:0,overtime_multiplier:1.5},
  ];
  const equipment=[{name:"TEST equipment",units:2,rate_cents:30000,basis:"shift"}];
  const [{id:detailedCrew,labor_per_shift_cents:roleCost,equipment_per_shift_cents:gearCost}]=await q<{id:string;labor_per_shift_cents:string;equipment_per_shift_cents:string}>(`insert into crew_assembly_versions
    (operating_company,name,revision,category,unit,production_per_shift,shift_hours,wage_basis,region,composition,reviewed,evidence_url,labor_roles,equipment_items)
    values('AMH','TEST detailed crew','1','modules','EA',400,10,'TEST classification','DE','TEST composition',true,'https://example.invalid/detail',$1::jsonb,$2::jsonb)
    returning id,labor_per_shift_cents,equipment_per_shift_cents`,[JSON.stringify(roles),JSON.stringify(equipment)]);
  assert.equal(Number(roleCost),430000);assert.equal(Number(gearCost),60000);
  await q("update bid_sheet_lines set qty=8000 where id=$1",[crewLine]);
  const [calendarEstimate]=await q<CrewEstimate>(`insert into crew_estimate_versions
    (opportunity_id,line_id,crew_version_id,revision,total_quantity,self_quantity,crew_count,productivity_factor,basis,source_url,schedule_start,work_week,nonworking_dates)
    values($1,$2,$3,'Calendar',8000,8000,2,1,'TEST schedule','https://example.invalid/calendar','2026-01-05',5,array['2026-01-08'::date,'2026-01-19'::date]) returning *`,
    [id(222),crewLine,detailedCrew]);
  assert.equal(Number(calendarEstimate.direct_cents),9800000);
  const forecast=crewCalendarForecast({...calendarEstimate,schedule_start:iso(calendarEstimate.schedule_start),nonworking_dates:calendarEstimate.nonworking_dates.map(iso)});
  assert.equal(forecast?.start,"2026-01-05");
  assert.equal(forecast?.finish,"2026-01-20");
  await q(`insert into crew_field_actual_evidence
    (estimate_id,event_on,produced_quantity,crew_shifts,human_hours,actual_direct_cents,source_url,source_ref,conditions,review_source)
    values($1,'2020-01-05',400,1,70,490000,'https://example.invalid/field','TEST field shift','Synthetic conditions','https://example.invalid/review')`,[twoCrews.id]);
  assert.equal(Number((await q<{labor_per_shift_cents:string}>("select labor_per_shift_cents from crew_assembly_versions where id=$1",[crewId]))[0].labor_per_shift_cents),430000);
  console.log("Role-count and overtime-derived crew wages, equipment, work-calendar exceptions and retained field evidence checked.");
  const rapidRound=id(774),rapidBidder=id(775),rapidQuoteLine=id(776);
  await q("insert into rfp_rounds(id,opportunity_id,label) values($1,$2,'TEST AMH quote round')",[rapidRound,id(222)]);
  await q("insert into rfp_bidders(id,round_id,firm,package,status) values($1,$2,'TEST qualified vendor','civil','received')",[rapidBidder,rapidRound]);
  await q("insert into rfp_bid_lines(id,bidder_id,package,description,amount,sort_order) values($1,$2,'civil','TEST scope',50000.25,1)",[rapidQuoteLine,rapidBidder]);
  await q("update rfp_bidders set lines_confirmed_at=now(),printed_total=50000.25 where id=$1",[rapidBidder]);
  const [{id:quoteRevision}]=await q<{id:string}>("select id from rfp_bid_versions where bidder_id=$1",[rapidBidder]);
  const importRapid=()=>q("select import_bd_quote($1,$2,$3::jsonb)",[id(222),rapidBidder,JSON.stringify({[rapidQuoteLine]:crewLine})]);
  await assert.rejects(importRapid,/vendor qualification/);
  const reviewedVendor=(company:string)=>q<{id:string}>(`insert into bd_vendor_revisions
    (operating_company,vendor_key,legal_name,status,trade,verification_url,verified_on,notes,qualification_scope,qualification_expires_on)
    values($1,'test qualified vendor','TEST qualified vendor','reviewed','civil','https://example.invalid/vendor',current_date,'TEST notes','TEST qualified civil scope',current_date+90) returning id`,[company]);
  const [{id:qualifiedVendor}]=await reviewedVendor("AMH"),[{id:ahcVendor}]=await reviewedVendor("AHC");
  const qualification=(vendor:string)=>q(`insert into bd_quote_vendor_reviews
    (quote_version_id,vendor_revision_id,opportunity_id,coverage_pct,scope_gaps,valid_until,reviewed_on,review_source)
    values($1,$2,$3,80,'TEST declared exclusions',current_date+60,current_date,'https://example.invalid/review')`,[quoteRevision,vendor,id(222)]);
  await assert.rejects(()=>qualification(ahcVendor),/company-qualified/);
  await qualification(qualifiedVendor);await importRapid();
  const [importedRapid]=await q<{id:string}>("select id from bd_quote_imports where source_rfp_bidder_id=$1",[rapidBidder]);
  assert(importedRapid.id);
  await assert.rejects(importRapid,/already imported|already has/);
  console.log("Rapid AMH confirmed quote import requires current matching company-qualified vendor and coverage review.");
  const procurement=(engagement:string,status:string,revision:number)=>q<{id:string;quote_cents:number}>(`insert into precon_procurement_drafts(engagement_id,quote_version_id,package_code,revision,title,responsible_party,earliest_on,needed_on,lead_workdays,status,scope_gaps,source_url,quote_cents)
   values($1,$2,'TEST civil',$3,'TEST civil lead time','TEST buyer','2026-01-05','2026-02-01',10,$4,'TEST reviewed gaps','https://example.invalid/lead',0) returning id,quote_cents`,[engagement,quoteRevision,revision,status]);
  await assert.rejects(()=>procurement(eng,"reviewed",1),/same-site quote/);
  await procurement(rapidEngagement,"draft",1);const [reviewedProcurement]=await procurement(rapidEngagement,"reviewed",2);assert.equal(Number(reviewedProcurement.quote_cents),5000025);
  assert((await q<ScheduleSource>("select * from precon_schedule_sources($1)",[rapidEngagement])).some(s=>s.key==="procurement/"+reviewedProcurement.id&&s.duration===10));
  const secondBidder=id(889),secondLine=id(890);await q("insert into rfp_bidders(id,round_id,firm,package,status) values($1,$2,'TEST second qualified EPC','civil','received')",[secondBidder,rapidRound]);
  await q("insert into rfp_bid_lines(id,bidder_id,package,description,amount,sort_order) values($1,$2,'civil','TEST same scope',52000.75,1)",[secondLine,secondBidder]);
  await q("update rfp_bidders set lines_confirmed_at=now(),printed_total=52000.75 where id=$1",[secondBidder]);
  const [{id:secondQuote}]=await q<{id:string}>("select id from rfp_bid_versions where bidder_id=$1",[secondBidder]);
  const [{id:secondVendor}]=await q<{id:string}>(`insert into bd_vendor_revisions(operating_company,vendor_key,legal_name,status,trade,verification_url,verified_on,notes,qualification_scope,qualification_expires_on) values('AMH','test second qualified epc','TEST second qualified EPC','reviewed','civil','https://example.invalid/vendor',current_date,'TEST notes','TEST qualified scope',current_date+90) returning id`);
  await q(`insert into bd_quote_vendor_reviews(quote_version_id,vendor_revision_id,opportunity_id,coverage_pct,scope_gaps,valid_until,reviewed_on,review_source) values($1,$2,$3,100,'TEST scopes compared',current_date+60,current_date,'https://example.invalid/review')`,[secondQuote,secondVendor,id(222)]);
  const [{snapshot:comparison}]=await q<{snapshot:{amount_cents:number;recommended:boolean}[]}>(`insert into precon_developer_bid_reviews(engagement_id,revision,comparison_basis,quote_versions,recommended_quote,rationale,scope_gaps,source_url) values($1,'TEST independent comparison','TEST same package',$2::uuid[],$3,'TEST advisory recommendation','TEST scope gaps reviewed','https://example.invalid/review') returning snapshot`,[rapidEngagement,[quoteRevision,secondQuote],quoteRevision]);
  assert.deepEqual(comparison.map(b=>Number(b.amount_cents)).sort((a,b)=>a-b),[5000025,5200075]);assert(comparison.find(row=>row.recommended));
  console.log("Pre-award unsigned procurement, linked lead time and independent developer comparison: same-site qualification and exact quote cent totals checked.");



  await q("insert into bd_opportunities(id,company_id,name) values($1,$2,'TEST standalone utility')",[id(225),company]);
  const [{id:utilityEngagement}]=await q<{id:string}>(`insert into service_engagements
    (opportunity_id,engagement_type,operating_company,service_codes)
    values($1,'rapid_precon','AMH','{commercial,permitting}') returning id`,[id(225)]);
  const [utilityPermit]=await createPermit("U1",utilityEngagement),[followingPermit]=await createPermit("U2",utilityEngagement);
  const utilityDependencies=await link(followingPermit.id,utilityPermit.id);
  const [{id:utilityCase}]=await q<{id:string}>(`insert into service_interconnection_cases
    (permit_id,utility,territory,application_type,poi,requirements_source,verified_on)
    values($1,'TEST Utility','TEST territory','TEST application','Unknown','https://example.invalid/utility','2020-01-01') returning id`,[utilityPermit.id]);
  const templateItems=[
    {title:"TEST utility application",kind:"checklist",required:true,responsible_party:null},
    {title:"TEST optional facilities study",kind:"facilities_study",required:false,responsible_party:"TEST Utility"},
  ];
  const [{id:utilityTemplate}]=await q<{id:string}>(`insert into service_requirement_templates
    (operating_company,kind,authority,revision,applicability,source_url,verified_on,expires_on,items)
    values('AMH','utility','TEST Utility','1','TEST applicable utility procedure','https://example.invalid/template',current_date,current_date+60,$1::jsonb) returning id`,
    [JSON.stringify(templateItems)]);
  await q("select apply_requirement_template($1,$2)",[utilityTemplate,utilityPermit.id]);
  await q("select apply_requirement_template($1,$2)",[utilityTemplate,utilityPermit.id]);
  assert.equal((await q("select * from service_permit_checklist where permit_id=$1",[utilityPermit.id])).length,1);
  assert.equal((await q("select * from service_utility_requirements where case_id=$1",[utilityCase])).length,1);
  await assert.rejects(()=>q("select apply_requirement_template($1,$2)",[utilityTemplate,followingPermit.id]),/matching the research-stage/);
  const [{id:study}]=await q<{id:string}>(`insert into service_utility_requirements
    (case_id,kind,title,responsible_party,source_url)
    values($1,'impact_study','TEST required impact study','TEST Utility','https://example.invalid/study') returning id`,[utilityCase]);
  const utilityEvent=(kind:string,ref:string,requirement:string|null=null,amount:number|null=null,forecast:string|null=null)=>q<{id:string}>(`insert into service_utility_events
    (case_id,kind,event_on,reference,note,source_url,requirement_id,amount_cents,forecast_on)
    values($1,$2,'2020-01-05',$3,'TEST utility event','https://example.invalid/utility-event',$4,$5,$6) returning id`,
    [utilityCase,kind,ref,requirement,amount,forecast]);
  const [{id:queueForecast}]=await utilityEvent("queue_milestone","Forecast 1",null,null,"2020-01-21");
  await q("select apply_utility_forecast($1)",[queueForecast]);
  const utilityUpdated=await q<ServicePermit>("select * from service_permits where id in ($1,$2)",[utilityPermit.id,followingPermit.id]);
  const updatedSchedule=permitRegisterSchedule(utilityUpdated.map(row=>({...row,start_on:iso(row.start_on),target_on:iso(row.target_on)})),utilityDependencies);
  assert.equal(updatedSchedule.find(s=>s.id===followingPermit.id)?.pricingFinish,"2020-01-31");
  const utilityStatus=(status:string,ref:string,application:string|null=null)=>q("select transition_service_permit($1,$2,'2020-01-05',$3,'TEST utility lifecycle','https://example.invalid/status',$4)",[utilityPermit.id,status,ref,application]);
  for(const kind of ["research","ahj_meeting","portal_audit","signatures","schedule_confirmed"]) await q(`insert into service_permit_events
    (permit_id,kind,event_on,reference,notes,source_url)
    values($1,$2,'2020-01-04',$2,'TEST utility preparation','https://example.invalid/prep')`,[utilityPermit.id,kind]);
  await assert.rejects(()=>utilityStatus("ready","Ready"),/required permit checklist/);
  await q(`update service_permit_checklist set evidence_url='https://example.invalid/application',verified_on='2020-01-04'
    where permit_id=$1 and title='TEST utility application'`,[utilityPermit.id]);
  const [{id:utilityApplication}]=await q<{id:string}>(`insert into service_permit_events(permit_id,kind,event_on,reference,notes,source_url)
    values($1,'application','2020-01-04','TEST utility application','TEST revision','https://example.invalid/application') returning id`,[utilityPermit.id]);
  await q("set role authenticated");
  const [{id:utilityRevision1}]=await q<{id:string}>(`insert into service_utility_application_revisions(case_id,permit_application_id,revision,poi,mw_ac,mw_dc,export_mw,applicability_note,source_url) values($1,$2,'1','TEST POI',5,6,5,'TEST sourced parameters','https://example.invalid/revision') returning id`,[utilityCase,utilityApplication]);
  await q("reset role");
  await utilityStatus("ready","Ready");await utilityStatus("submitted","Submitted",utilityApplication);await utilityStatus("agency_review","Utility review");
  await utilityEvent("deposit","Receipt 1",null,120000);
  await utilityEvent("study_fee","Receipt 2",study,34567);
  assert.equal(Number((await q<{total:string}>("select sum(amount_cents) as total from service_utility_events where case_id=$1",[utilityCase]))[0].total),154567);
  await assert.rejects(()=>utilityEvent("authorization","Premature authorization"),/Resolve(?: or reconfirm all)? required studies/);
  await assert.rejects(()=>utilityStatus("approved","Premature permit"),/Document actual utility authorization/);
  await utilityEvent("requirement_resolved","Study resolved",study);
  await utilityStatus("revision_required","Authority revision");
  const [{id:utilityApplication2}]=await q<{id:string}>(`insert into service_permit_events(permit_id,kind,event_on,reference,notes,source_url) values($1,'application','2020-01-05','TEST revision 2','TEST updated parameters','https://example.invalid/rev2') returning id`,[utilityPermit.id]);
  const [{id:utilityRevision2}]=await q<{id:string}>(`insert into service_utility_application_revisions(case_id,permit_application_id,revision,poi,mw_ac,mw_dc,export_mw,applicability_note,source_url) values($1,$2,'2','TEST revised POI',4,6,4,'TEST revised export','https://example.invalid/rev2') returning id`,[utilityCase,utilityApplication2]);
  assert.notEqual(utilityRevision1,utilityRevision2);
  await assert.rejects(()=>utilityEvent("authorization","Before revised submission"),/has not been submitted/);
  await utilityStatus("ready","Revised ready");await utilityStatus("submitted","Revised submission",utilityApplication2);await utilityStatus("agency_review","Revised review");
  await assert.rejects(()=>utilityEvent("authorization","Outdated study resolution"),/current utility application revision/);
  await utilityEvent("requirement_resolved","Study reconfirmed for revision 2",study);
  await utilityEvent("authorization","Authorization evidence");
  await utilityStatus("approved","Actual approval");
  assert.equal((await q<{status:string}>("select status from service_permits where id=$1",[utilityPermit.id]))[0].status,"approved");
  await q("set role authenticated");await role("bd");
  assert.equal((await q("select * from service_utility_events")).length,0);
  await assert.rejects(()=>q("select apply_utility_forecast($1)",[queueForecast]),/Not authorized/);
  await q("reset role");await role("phil");
  console.log("Standalone utility case: checklist, queue forecast dependency, exact fees, study authorization and role access checked.");
  const authoritySources=(await q<ScheduleSource>("select * from precon_schedule_sources($1)",[utilityEngagement])).map(s=>({...s,start_on:s.start_on?iso(s.start_on):null,due_on:s.due_on?iso(s.due_on):null}));
  const task=(code:string,key:string|null,phase:ScheduleTask["phase"],duration:number,predecessors="",estimate_code=""):ScheduleTask=>({code,label:"TEST task "+code,phase,source_key:key,source_url:"https://example.invalid/schedule",duration,predecessors,estimate_code,crew_limit:null});
  const tasks=[task("1","permit/"+utilityPermit.id,"precon",20),task("2","permit/"+followingPermit.id,"precon",10),task("3",null,"construction",10,"2","C-1"),task("4",null,"closeout",2,"3")];
  const calculated=calculatePreconSchedule(tasks,authoritySources,"2020-01-01",5,[],[]);
  assert(calculated.forecast[1].start>calculated.forecast[0].finish);assert.equal(calculated.weeks.construction,2);
  assert.throws(()=>calculatePreconSchedule([task("1",null,"construction",4,"2"),task("2",null,"construction",4,"1")],[],"2026-01-05",5,[],[]),/cyclic/);
  const shared=(key:string):ScheduleSource=>({key,label:key,kind:"crew",duration:10,start_on:null,due_on:null,source_url:"https://example.invalid/crew",dependencies:[],crew_pool:"TEST shared",crew_count:2,fingerprint:key});
  const crewTasks=[{...task("1","crew/a","construction",10),crew_limit:2},{...task("2","crew/b","construction",10),crew_limit:2}];
  assert.throws(()=>calculatePreconSchedule(crewTasks,[shared("crew/a"),shared("crew/b")],"2026-01-05",5,[],[]),/Shared crew demand/);
  const sequential=calculatePreconSchedule([crewTasks[0],{...crewTasks[1],predecessors:"1"}],[shared("crew/a"),shared("crew/b")],"2026-01-05",5,[],[]);
  assert.equal(sequential.weeks.construction,4);
  const freezeSchedule=(engagement:string,snapshot:ScheduleSource[])=>q<PreconSchedule>(`insert into precon_schedule_versions(engagement_id,revision,start_on,work_week,tasks,source_snapshot,forecast,weeks,review_url)
    values($1,'TEST integrated','2020-01-01',5,$2::jsonb,$3::jsonb,$4::jsonb,$5::jsonb,'https://example.invalid/review') returning *`,[engagement,JSON.stringify(calculated.tasks),JSON.stringify(snapshot),JSON.stringify(calculated.forecast),JSON.stringify(calculated.weeks)]);
  await assert.rejects(()=>freezeSchedule(rapidEngagement,calculated.source_snapshot),/Schedule source changed/);
  const [integrated]=await freezeSchedule(utilityEngagement,calculated.source_snapshot);
  await assert.rejects(()=>q("update precon_schedule_versions set revision='changed' where id=$1",[integrated.id]),/immutable/);
  const ownerAllocation=scheduleOwnerAllocation([{code:"C-1",label:"TEST civil",cents:100001}],{...integrated,start_on:iso(integrated.start_on)});
  assert.equal(ownerAllocation.reduce((sum,row)=>sum+row.cents,0),100001);assert(ownerAllocation.every(row=>row.month));
  console.log("Integrated schedule: authority predecessor, CPM critical paths, shared crew overlap and exact owner monthly allocation checked.");
  const forecastRows=[
    {label:"TEST owner SOV A",period_month:"2026-01-01",owner_cents:600000,cost_cents:500000,cost_terms_days:0,cost_retainage_pct:5,cost_kind:"subcontract",source_url:"https://example.invalid/line-a"},
    {label:"TEST owner SOV B",period_month:"2026-02-01",owner_cents:400000,cost_cents:300000,cost_terms_days:30,cost_retainage_pct:0,cost_kind:"equipment",source_url:"https://example.invalid/line-b"},
  ];
  const financeVersion=(revision:string,budget:number,perspective="developer")=>q<PreawardFinance>(`insert into preaward_financial_versions
    (engagement_id,revision,perspective,owner_budget_cents,owner_terms_days,owner_retainage_pct,retainage_release_month,inputs,schedule_source,budget_source,review_source)
    values($1,$2,$3,$4,30,10,'2026-05-01',$5::jsonb,'https://example.invalid/schedule','https://example.invalid/budget','https://example.invalid/review') returning *`,
    [rapidEngagement,revision,perspective,budget,JSON.stringify(forecastRows)]);
  await assert.rejects(()=>financeVersion("1",999999),/reconcile exactly/);
  const [preaward]=await financeVersion("1",1000000);
  const cashflow=preawardCashflow({...preaward,retainage_release_month:iso(preaward.retainage_release_month)});
  assert.equal(cashflow.ownerCents,1000000);assert.equal(cashflow.costCents,800000);
  assert.equal(cashflow.peakNegative,475000);assert.equal(cashflow.endingBalance,200000);
  const [{id:handoffId,snapshot:handoffSnapshot}]=await q<{id:string;snapshot:Record<string,unknown>}>(`insert into preaward_handoff_versions
    (engagement_id,financial_version_id,revision,recipient,scope_review_url,drawing_review_url,procurement_review_url,risk_review_url,client_summary)
    values($1,$2,'1','TEST receiving EPC','https://example.invalid/scope','https://example.invalid/drawings','https://example.invalid/procurement','https://example.invalid/risk','TEST owner-facing open items') returning id,snapshot`,
    [rapidEngagement,preaward.id]);
  assert.equal(handoffSnapshot.readiness,"blocked");
  assert.equal(handoffSnapshot.feasibility_ready,false);
  assert.doesNotMatch(JSON.stringify(handoffSnapshot),/cost_cents|cost_terms|cost_retainage|500000|300000/);
  await assert.rejects(()=>q("update preaward_handoff_versions set client_summary='changed' where id=$1",[handoffId]),/immutable/);
  await q("set role authenticated");await role("bd");
  assert.equal((await q("select * from preaward_financial_versions")).length,0);
  assert.equal((await q("select * from preaward_handoff_versions")).length,0);
  await q("reset role");await role("phil");
  console.log("Pre-award SOV: cent reconciliation, payment lags, retainage, peak cash, blocked handoff and client snapshot checked.");
  const [{id:actualReceipt}]=await q<{id:string}>(`insert into preaward_cash_events
    (financial_version_id,line_number,payment_kind,event_on,amount_cents,source_url,source_ref)
    values($1,1,'owner_progress','2026-01-20',100000,'https://example.invalid/receipt','TEST partial receipt') returning id`,[preaward.id]);
  const [actualEvent]=await q<CashEvent>("select * from preaward_cash_events where id=$1",[actualReceipt]);
  const actualFlow=preawardCashflow({...preaward,retainage_release_month:iso(preaward.retainage_release_month)},[{...actualEvent,event_on:iso(actualEvent.event_on)}]);
  assert.equal(actualFlow.actualOwnerCents,100000);
  assert.equal(actualFlow.rows.find(row=>row.month==="2026-01-01")?.actualOwner,100000);
  assert.equal(actualFlow.rows.find(row=>row.month==="2026-02-01")?.remainingOwner,440000);
  assert.equal(actualFlow.effectiveEndingBalance,200000);
  const depositFinance={...preaward,retainage_release_month:"2026-05-01",inputs:preaward.inputs.map((row,index)=>({...row,owner_billing_kind:index===0?"deposit" as const:"progress" as const}))};
  const depositFlow=preawardCashflow(depositFinance);
  assert.equal(depositFlow.rows.find(row=>row.month==="2026-01-01")?.owner,600000);
  assert.equal(depositFlow.ownerCents,1000000);
  await assert.rejects(()=>q("update preaward_cash_events set amount_cents=1 where id=$1",[actualReceipt]),/immutable/);
  // Complete a reviewed developer package on the standalone utility engagement without creating a construction project.
  await q("update service_engagements set service_codes='{commercial,permitting,sourcing,reporting}' where id=$1",[utilityEngagement]);
  for(const kind of ["research","ahj_meeting","portal_audit","signatures","schedule_confirmed","application"])await q(`insert into service_permit_events
    (permit_id,kind,event_on,reference,notes,source_url) values($1,$2,'2020-01-04',$2,'TEST dependent permit evidence','https://example.invalid/dependent')`,[followingPermit.id,kind]);
  await q(`insert into service_permit_checklist(permit_id,title,evidence_url,verified_on)
    values($1,'TEST reviewed dependent checklist','https://example.invalid/check','2020-01-04')`,[followingPermit.id]);
  const [{id:dependentApplication}]=await q<{id:string}>("select id from service_permit_events where permit_id=$1 and kind='application'",[followingPermit.id]);
  for(const [status,ref,application] of [["ready","R",null],["submitted","S",dependentApplication],["agency_review","A",null],["approved","P",null]]){
    await q("select transition_service_permit($1,$2,'2020-01-05',$3,'TEST dependent workflow','https://example.invalid/dependent',$4)",[followingPermit.id,status,ref,application]);
  }
  await q(`update service_engagement_milestones set status='verified',assigned_to='TEST reviewer',evidence_url='https://example.invalid/milestone'
    where engagement_id=$1`,[utilityEngagement]);
  assert.equal((await q<{current:boolean}>("select precon_schedule_is_current($1,$2) as current",[integrated.id,utilityEngagement]))[0].current,false,"completed authority revision invalidates old schedule source");
  const reviewedSources=(await q<ScheduleSource>("select * from precon_schedule_sources($1)",[utilityEngagement])).map(s=>({...s,start_on:s.start_on?iso(s.start_on):null,due_on:s.due_on?iso(s.due_on):null}));
  const revisedSchedule=calculatePreconSchedule(tasks,reviewedSources,"2020-01-01",5,[],[]);
  const [{id:reviewedSchedule}]=await q<{id:string}>(`insert into precon_schedule_versions(engagement_id,revision,start_on,work_week,tasks,source_snapshot,forecast,weeks,review_url)
    values($1,'TEST completed authority','2020-01-01',5,$2::jsonb,$3::jsonb,$4::jsonb,$5::jsonb,'https://example.invalid/review') returning id`,[utilityEngagement,JSON.stringify(revisedSchedule.tasks),JSON.stringify(revisedSchedule.source_snapshot),JSON.stringify(revisedSchedule.forecast),JSON.stringify(revisedSchedule.weeks)]);
  const [{id:developerFinance}]=await q<{id:string}>(`insert into preaward_financial_versions
    (engagement_id,revision,perspective,owner_budget_cents,owner_terms_days,owner_retainage_pct,retainage_release_month,inputs,schedule_source,budget_source,review_source,schedule_version_id)
    values($1,'TEST developer','developer',1000000,30,10,'2026-05-01',$2::jsonb,'https://example.invalid/schedule','https://example.invalid/budget','https://example.invalid/review',$3) returning id`,
    [utilityEngagement,JSON.stringify(forecastRows),reviewedSchedule]);
  const [{snapshot:readySnapshot}]=await q<{snapshot:Record<string,unknown>}>(`insert into preaward_handoff_versions
    (engagement_id,financial_version_id,revision,recipient,scope_review_url,drawing_review_url,procurement_review_url,risk_review_url,client_summary)
    values($1,$2,'TEST reviewed','TEST receiving EPC','https://example.invalid/scope','https://example.invalid/drawings','https://example.invalid/procurement','https://example.invalid/risk','TEST scoped package') returning snapshot`,
    [utilityEngagement,developerFinance]);
  assert.equal(readySnapshot.readiness,"reviewed_package");
  assert.match(JSON.stringify(readySnapshot),/TEST Utility/);
  assert.doesNotMatch(JSON.stringify(readySnapshot),/cost_cents|cost_terms|500000|300000/);
  assert.equal((await q<{project_id:string|null}>("select project_id from bd_opportunities where id=$1",[id(225)]))[0].project_id,null);
  console.log("Partial cash actuals, deposit credit, fully reviewed developer handoff and no construction-project creation checked.");
  // A full scoped Rapid EPC handoff requires the same-site price and current reviewed schedule.
  const epcDraft=id(882),epcPrice=10000;
  await q("update bd_opportunities set stage='bidding' where id=$1",[id(225)]);
  await q("insert into bd_proposal_drafts(id,opportunity_id,revision_type,price,equipment_basis,expected_decision_date,snapshot,breakdown) values($1,$2,'final',$3,'epc_furnished','2027-01-01',$4::jsonb,$5::jsonb)",[epcDraft,id(225),epcPrice,JSON.stringify({rollup:{missing:0,selfPending:0},prices:[{code:"C-1",price:{status:"priced",amount:6000}},{code:"C-2",price:{status:"priced",amount:4000}}]}),JSON.stringify([{category:"civil",label:"Civil",amount:epcPrice}])]);
  await q("select transition_bd_proposal($1,'review')",[epcDraft]);
  for(const index of [0,1,2])await q("insert into bd_rapid_price_reviews(draft_id,line_index,source_url,review_note) values($1,$2,'https://example.invalid/review','TEST synthetic verified price')",[epcDraft,index]);
  await q("select transition_bd_proposal($1,'approve')",[epcDraft]);
  const submittedEpc=await q<{id:string}>("select transition_bd_proposal($1,'submit','2020-01-06','https://example.invalid/synthetic-sent') as id",[epcDraft]);
  await q("set role authenticated");await role("bd");await assert.rejects(()=>q("select transition_bd_proposal($1,'submit','2020-01-06','https://example.invalid/synthetic-sent')",[epcDraft]),/Not authorized/);await q("reset role");await role("phil");
  assert.equal((await q<{id:string}>("select transition_bd_proposal($1,'submit','2020-01-06','https://example.invalid/synthetic-sent') as id",[epcDraft]))[0].id,submittedEpc[0].id);

  const [{id:epcFinance}]=await q<{id:string}>(`insert into preaward_financial_versions(engagement_id,revision,perspective,owner_budget_cents,owner_terms_days,owner_retainage_pct,retainage_release_month,inputs,schedule_source,budget_source,review_source,schedule_version_id,proposal_source_id)
    values($1,'TEST EPC','epc',1000000,30,10,'2026-05-01',$2::jsonb,'https://example.invalid/schedule','https://example.invalid/budget','https://example.invalid/review',$3,$4) returning id`,[utilityEngagement,JSON.stringify(forecastRows),reviewedSchedule,epcDraft]);
  const [{snapshot:epcReady}]=await q<{snapshot:Record<string,unknown>}>(`insert into preaward_handoff_versions(engagement_id,financial_version_id,revision,recipient,scope_review_url,drawing_review_url,procurement_review_url,risk_review_url,client_summary)
    values($1,$2,'TEST EPC ready','TEST EPC','https://example.invalid/scope','https://example.invalid/drawings','https://example.invalid/procurement','https://example.invalid/risk','TEST reviewed scope without contracted engineering production') returning snapshot`,[utilityEngagement,epcFinance]);
  assert.equal(epcReady.readiness,"reviewed_package");assert.equal(epcReady.schedule_ready,true);assert.equal(epcReady.proposal_ready,true);assert.doesNotMatch(JSON.stringify(epcReady),/cost_cents|cost_terms|500000|300000/);
  console.log("Positive scoped EPC handoff: exact approved owner price, current reviewed schedule, cleared authority and utility dependencies, private cost exclusion.");
  const [{id:permitModule}]=await q<{id:string}>(`insert into service_catalog_versions(operating_company,service_code,name,revision,scope,inclusions,exclusions,deliverables,evidence_url) values('AMH','permitting','TEST scoped authority','1','TEST scope','TEST included','TEST excluded','TEST permit','https://example.invalid/scope') returning id`);
  const [{id:permitPackage}]=await q<{id:string}>(`insert into service_package_versions(operating_company,name,revision,audience,module_ids,scope_note) values('AMH','TEST separate permit package','1','either',$1::uuid[],'TEST scoped authority') returning id`,[[permitModule]]);
  const [{id:permitScope}]=await q<{id:string}>(`insert into service_package_scopes(engagement_id,package_version_id,revision,purpose,review_source) values($1,$2,'TEST standalone amendment','independent','https://example.invalid/scope') returning id`,[utilityEngagement,permitPackage]);
  const scopedPermit=(engagementId:string)=>q<{id:string}>(`insert into service_permits(engagement_id,scope_id,identifier,title,jurisdiction,research_url,verified_on,requirements,submission_owner,start_on,review_days) values($1,$2,'TEST scoped permit','TEST authority','TEST AHJ','https://example.invalid/source','2020-01-01','TEST requirement','TEST owner','2020-01-01',10) returning id`,[engagementId,permitScope]);
  await assert.rejects(()=>scopedPermit(rapidEngagement),/permitting scope from this engagement/);const [scoped]=await scopedPermit(utilityEngagement);await assert.rejects(()=>q("update service_permits set scope_id=null where id=$1",[scoped.id]),/contracted scope is retained/);



  const [{id:freeCatalog}]=await q<{id:string}>(`insert into service_catalog_versions
    (operating_company,service_code,name,revision,scope,inclusions,exclusions,deliverables,evidence_url)
    values('AMH','feasibility','TEST free screen','1','TEST scope','TEST in','TEST out','TEST study','https://example.invalid/free') returning id`);
  const [{id:freeRevision,fee_cents:freeCents}]=await q<{id:string;fee_cents:string}>(`insert into service_fee_revisions
    (engagement_id,catalog_version_id,revision,purpose,mode,base_fee_cents,hours,labor_rate_cents,partner_cents,other_cost_cents,basis,evidence_url)
    values($1,$2,'TEST free','free_screen','fixed',0,1,100,0,0,'TEST free study','https://example.invalid/free') returning id,fee_cents`,
    [rapidEngagement,freeCatalog]);
  assert.equal(Number(freeCents),0);
  await assert.rejects(()=>approveFee(freeRevision),/free feasibility draft|check constraint/);
  await q("update bd_opportunities set portfolio_id=$1 where id=$2",[portfolio,id(222)]);
  const beforeCapacity=portfolioFinancialTotals((await snapshotOf("AMH"))!);
  const [{id:entitlement}]=await q<{id:string}>(`insert into service_retainer_entitlements
    (fee_revision_id,unit,monthly_limit,starts_month,agreement_url)
    values($1,'hours',100,'2020-01-01','https://example.invalid/capacity') returning id`,[retainerFee]);
  const allocation=(engagement:string,period:string,units:number,ref:string,approval:string|null=null)=>q<{id:string}>(`insert into service_retainer_usage
    (entitlement_id,engagement_id,period_month,task,assigned_to,planned_units,traditional_hours,assisted_hours,source_url,source_ref,overage_approval_url)
    values($1,$2,$3,'TEST contracted task','TEST assigned team',$4,30,20,'https://example.invalid/allocation',$5,$6) returning id`,
    [entitlement,engagement,period,units,ref,approval]);
  await q("set role authenticated");
  const [{id:firstPlan}]=await allocation(retainerEngagement,"2020-01-01",60,"Plan 1");
  await allocation(rapidEngagement,"2020-01-01",40,"Plan 2");
  await assert.rejects(()=>allocation(rapidEngagement,"2020-01-01",1,"Unapproved overage"),/entitlement exceeded/);
  await assert.rejects(()=>allocation(utilityEngagement,"2020-01-01",1,"Wrong portfolio"),/contracted portfolio/);
  await q(`insert into service_retainer_usage(entitlement_id,engagement_id,period_month,task,assigned_to,actual_units,plan_id,source_url,source_ref,actual_human_hours,completed_on,rework_rounds)
    values($1,$2,'2020-01-01','TEST completed task','TEST assigned team',50,$3,'https://example.invalid/actual-hours','Actual 1',45,'2020-01-20',1)`,
    [entitlement,retainerEngagement,firstPlan]);
  const roleForecast=(roleName:string,traditional:number,assisted:number)=>q("insert into service_retainer_role_costs(plan_id,phase,role_name,traditional_hours,assisted_hours,rate_cents,rate_source,evidence_url,source_ref) values($1,'plan',$2,$3,$4,1000,'https://example.invalid/rate','https://example.invalid/role-plan','TEST role plan')",[firstPlan,roleName,traditional,assisted]);
  await roleForecast("TEST estimator",20,15);await assert.rejects(()=>roleForecast("TEST other role",20,10),/exceed the retained task-hour/);
  const roleActual=(roleName:string,hours:number,ref:string)=>q<{ledger_id:string}>(`insert into service_retainer_role_costs(plan_id,phase,role_name,actual_hours,rate_cents,rate_source,evidence_url,source_ref,posted_on) values($1,'actual',$2,$3,1000,'https://example.invalid/rate','https://example.invalid/role-actual',$4,'2020-01-20') returning ledger_id`,[firstPlan,roleName,hours,ref]);
  const [{ledger_id:roleLedger}]=await roleActual("TEST estimator",40,"TEST role actual");
  assert.equal(Number((await q<{cents:string}>("select cents from service_actual_costs where id=$1",[roleLedger]))[0].cents),40000);
  await assert.rejects(()=>roleActual("TEST second actual",10,"TEST excess hours"),/within recorded human time/);
  await assert.rejects(()=>roleActual("TEST estimator",1,"TEST duplicate role"),/duplicate key/);
  assert.equal((await q("select id from service_actual_costs where source_ref='TEST duplicate role'")).length,0,"failed duplicate role cost leaves no ledger row");
  console.log("Role budget, actual human time allocation, cent-exact labor posting and atomic duplicate rejection checked.");
  await allocation(rapidEngagement,"2020-01-01",20,"Approved overage","https://example.invalid/overage");
  await allocation(rapidEngagement,"2020-02-01",100,"Next month");
  await assert.rejects(()=>allocation(rapidEngagement,"2020-07-01",1,"Outside term"),/outside the retainer term/);
  await q("reset role");
  const [capacity]=await q<RetainerEntitlement>("select * from service_retainer_entitlements where id=$1",[entitlement]);
  const usageRows=await q<RetainerUsage>("select * from service_retainer_usage where entitlement_id=$1",[entitlement]);
  const normalizedUsage=usageRows.map(row=>({...row,period_month:iso(row.period_month)}));
  assert.equal(capacityPeriod(capacity,normalizedUsage,"2020-01-01").used,110);
  assert.equal(capacityPeriod(capacity,normalizedUsage,"2020-01-01").remaining,-10);
  assert.equal(capacityPeriod(capacity,normalizedUsage,"2020-02-01").remaining,0);
  const capacityFees=await q<FeeRevision>("select * from service_fee_revisions where id=$1",[retainerFee]);
  const clientCapacity=clientCapacityCsv(capacityFees,[{...capacity,starts_month:iso(capacity.starts_month)}],normalizedUsage,new Map([[retainerEngagement,"TEST client site 1"],[rapidEngagement,"=TEST client site 2"]]),"2020-01");
  assert.match(clientCapacity,/"Portfolio total","100.00","60.00","50.00","110.00","-10.00"/);
  assert.match(clientCapacity,/"TEST client site 1","","0.00","50.00","50.00"/);
  assert.match(clientCapacity,/"'=TEST client site 2","","60.00","0.00","60.00"/);
  assert.doesNotMatch(clientCapacity,/TEST assigned team|TEST contracted task|example.invalid|Actual 1|Plan 1|labor_rate|partner_cents/);
  assert.doesNotMatch(clientCapacityCsv(capacityFees,[{...capacity,starts_month:iso(capacity.starts_month)}],normalizedUsage,new Map(),"2020-07"),/Portfolio total/);
  await q(`insert into service_team_availability(operating_company,period_month,person,revision,available_hours,source_url)
    values('AMH','2020-01-01','TEST assigned team',1,80,'https://example.invalid/availability')`);
  const team=await q<{person:string;available_hours:string;forecast_hours:string;recorded_human_hours:string;unknown_tasks:string}>(
    "select * from service_team_capacity_snapshot('AMH','2020-01-01')");
  const teamRow=team.find(row=>row.person==="TEST assigned team")!;
  assert.equal(Number(teamRow.available_hours),80);
  assert.equal(Number(teamRow.forecast_hours),40);
  assert.equal(Number(teamRow.recorded_human_hours),45);
  assert.equal(Number(teamRow.unknown_tasks),0);
  assert.equal(Number(teamRow.available_hours)-Number(teamRow.forecast_hours)-Number(teamRow.recorded_human_hours),-5);
  const afterCapacity=portfolioFinancialTotals((await snapshotOf("AMH"))!);
  assert.equal(String(afterCapacity.fee_cents.cents),String(beforeCapacity.fee_cents.cents),"capacity does not duplicate retainer fees");
  await q("set role authenticated");await role("bd");
  assert.equal((await q("select * from service_retainer_usage")).length,0);
  await assert.rejects(()=>allocation(rapidEngagement,"2020-03-01",1,"Restricted"),/Not authorized|row-level security/);
  await q("reset role");await role("phil");
  const [{id:renewedFee}]=await makeFee(retainerEngagement,"retainer","TEST renewal","amendment");
  await approveFee(renewedFee);await activateFee(renewedFee);
  const [{id:renewedEntitlement}]=await q<{id:string}>(`insert into service_retainer_entitlements
    (fee_revision_id,unit,monthly_limit,starts_month,agreement_url)
    values($1,'hours',120,'2020-07-01','https://example.invalid/renewal') returning id`,[renewedFee]);
  await assert.rejects(()=>allocation(rapidEngagement,"2020-03-01",1,"Superseded term"),/contracted portfolio/);
  await q(`insert into service_retainer_usage
    (entitlement_id,engagement_id,period_month,task,assigned_to,planned_units,source_url,source_ref)
    values($1,$2,'2020-07-01','TEST renewed task','TEST team',120,'https://example.invalid/renewed-task','Renewed capacity')`,[renewedEntitlement,rapidEngagement]);
  assert.equal(String(portfolioFinancialTotals((await snapshotOf("AMH"))!).fee_cents.cents),String(afterCapacity.fee_cents.cents));
  console.log("Free feasibility draft, retainer monthly capacity, two sites, actual replacement, workload bottleneck, overage, term, renewal, role and fee deduplication checked.");
  await q("set role authenticated");await role("phil");
  const rapidTakeoffPath=id(222)+"/TEST-private-source.geojson",legacyTakeoffPath=opp+"/TEST-legacy-source.geojson";
  await q("insert into storage.objects(bucket_id,name) values('takeoff-files',$1),('takeoff-files',$2)",[rapidTakeoffPath,legacyTakeoffPath]);
  assert.equal((await q("select id from bd_opportunities where id=$1",[id(222)])).length,1);
  await role("bd");
  assert.equal((await q("select id from bd_opportunities where id=$1",[id(222)])).length,0);
  assert.equal((await q("select id from bid_sheets where id=$1",[crewSheet])).length,0);
  assert.equal((await q("select id from bid_sheet_lines where id=$1",[crewLine])).length,0);
  assert.equal((await q("select id from rfp_bidders where id=$1",[rapidBidder])).length,0);
  assert.equal((await q("select id from rfp_bid_lines where id=$1",[rapidQuoteLine])).length,0);
  assert.equal((await q("select id from takeoff_items where id=$1",[amhTakeoff])).length,0);
  assert.equal((await q("select id from storage.objects where name=$1",[rapidTakeoffPath])).length,0);
  assert.equal((await q("select id from storage.objects where name=$1",[legacyTakeoffPath])).length,1);
  assert.equal((await q("select id from bd_opportunities where id=$1",[opp])).length,1);
  assert.equal((await q("select id from bid_sheet_lines where id=$1",[line])).length,1);
  await assert.rejects(()=>q("insert into storage.objects(bucket_id,name) values('takeoff-files',$1)",[id(222)+"/TEST-denied.geojson"]),/row-level security/);
  await q("reset role");await role("phil");
  console.log("Rapid AMH parent, direct estimate/RFP/takeoff descendants and storage denied to legacy BD while ordinary AHC access retained.");
  // Converted AMH projects inherit the same isolation on indirect records, photo
  // paths and the existing owner-executed equipment retirement RPC.
  const isolatedProject=id(990),legacyProject=id(991),isolatedOrder=id(992),legacyOrder=id(993);
  const isolatedEquipment=id(994),legacyEquipment=id(995);
  await q("insert into projects(id,name) values($1,'TEST AMH converted'),($2,'TEST ordinary AHC')",[isolatedProject,legacyProject]);
  await q("insert into service_engagements(project_id,engagement_type,operating_company,service_codes) values($1,'rapid_precon','AMH','{commercial}')",[isolatedProject]);
  await q("insert into procurement_orders(id,project_id,vendor_name) values($1,$2,'TEST AMH'),($3,$4,'TEST AHC')",[isolatedOrder,isolatedProject,legacyOrder,legacyProject]);
  await q("insert into procurement_order_lines(procurement_order_id,description) values($1,'TEST protected'),($2,'TEST ordinary')",[isolatedOrder,legacyOrder]);
  await q("insert into project_equipment(id,project_id,subcontractor_id) values($1,$2,$3),($4,$5,$3)",[isolatedEquipment,isolatedProject,actor,legacyEquipment,legacyProject]);
  await q("set role authenticated");
  for(const bucket of ["dpr-photos","inspection-photos"]){
    await q("insert into storage.objects(bucket_id,name) values($1,$2),($1,$3)",[bucket,isolatedProject+"/TEST.png",legacyProject+"/TEST.png"]);
  }
  await role("zarina");
  assert.equal((await q("select id from procurement_order_lines where procurement_order_id=$1",[isolatedOrder])).length,0);
  assert.equal((await q("select id from procurement_order_lines where procurement_order_id=$1",[legacyOrder])).length,1);
  for(const bucket of ["dpr-photos","inspection-photos"]){
    assert.equal((await q("select id from storage.objects where bucket_id=$1 and name=$2",[bucket,isolatedProject+"/TEST.png"])).length,0);
    assert.equal((await q("select id from storage.objects where bucket_id=$1 and name=$2",[bucket,legacyProject+"/TEST.png"])).length,1);
  }
  await assert.rejects(()=>q("select retire_project_equipment($1)",[isolatedEquipment]),/unavailable/);
  assert.equal((await q<{retired:boolean}>("select retire_project_equipment($1) as retired",[legacyEquipment]))[0].retired,true);
  await role("phil");
  assert.equal((await q<{retired:boolean}>("select retire_project_equipment($1) as retired",[isolatedEquipment]))[0].retired,true);
  await q("reset role");
  console.log("Converted AMH project isolation: legacy indirect procurement records, both photo buckets and equipment RPC denied; ordinary AHC and reviewer allow checks passed.");








  {
  // Connected Rapid initialization: explicitly reviewed intake is retained even
  // when source cents don't reconcile. Applying anything is atomic and role-scoped.
  await role("phil");
  const workflowProject=id(1101),workflowEngagement=id(1102),workflowSchedule=id(1103);
  await q("insert into projects(id,name,status) values($1,'TEST new project','Planning')",[workflowProject]);
  await q("insert into service_engagements(id,project_id,engagement_type,operating_company,service_codes) values($1,$2,'rapid_precon','AHC','{commercial,sourcing,engineering}')",[workflowEngagement,workflowProject]);
  const scopeNotes=JSON.stringify([{service_code:"commercial",notes:"TEST source terms: review authority"},{service_code:"engineering",notes:"TEST source design review"}]);
  const manifest=JSON.stringify([{name:"TEST agreement.pdf",sha256:"b".repeat(64),pages:4}]);
  const sovPlan=JSON.stringify([{item_number:"1",description:"TEST design",amount_cents:10001},{item_number:"2",description:"TEST delivery",amount_cents:19999}]);
  const intake=(revision:string,sov:string,applyTerms:boolean,applySov:boolean,createScope:boolean)=>q<{id:string}>("select save_rapid_contract_review($1,$2,'https://example.invalid/contract',$3::jsonb,30000,30,5,$4::jsonb,$5::jsonb,'TEST source reviewed',$6,$7,$8) id",[workflowEngagement,revision,manifest,scopeNotes,sov,applyTerms,applySov,createScope]);
  await q("set role authenticated");await role("bd");
  await assert.rejects(()=>intake("Denied",sovPlan,true,true,true),/Not authorized/);
  await assert.rejects(()=>q("select connect_rapid_opportunity($1,$2,'DE','2027-01-01')",[workflowEngagement,company]),/Not authorized/);
  await role("phil");
  const linked=await q<{id:string}>("select connect_rapid_opportunity($1,$2,'DE','2027-01-01') id",[workflowEngagement,company]);
  assert.deepEqual(await q("select connect_rapid_opportunity($1,$2,'DE','2027-01-01') id",[workflowEngagement,company]),linked);
  await q("reset role");
  assert.equal((await q("select id from bd_opportunities where project_id=$1",[workflowProject])).length,1);
  await q("set role authenticated");
  const mismatch=JSON.stringify([{item_number:"1",description:"TEST discrepancy",amount_cents:30001}]);
  await assert.rejects(()=>intake("Mismatch",mismatch,true,true,true),/reconcile/);
  assert.equal((await q("select id from rapid_contract_reviews where engagement_id=$1",[workflowEngagement])).length,0);
  await intake("Reference only",mismatch,false,false,false);
  const saved=await intake("Reviewed",sovPlan,true,true,true);
  assert.deepEqual(await intake("Reviewed",sovPlan,true,true,true),saved);
  await assert.rejects(()=>intake("Existing financials",sovPlan,true,true,false),/Existing billing records/);
  await q("reset role");
  const terms=(await q<{contract_value:string;owner_payment_terms_days:number;retainage_pct_default:string}>("select contract_value,owner_payment_terms_days,retainage_pct_default from projects where id=$1",[workflowProject]))[0];
  assert.equal(Number(terms.contract_value),300);assert.equal(terms.owner_payment_terms_days,30);assert.equal(Number(terms.retainage_pct_default),5);
  assert.equal(Number((await q<{total:string}>("select sum(scheduled_value) total from billing_lines where project_id=$1",[workflowProject]))[0].total),300);
  assert.equal((await q("select w.module_id from service_scope_work w join service_package_scopes s on w.scope_id=s.id where s.engagement_id=$1",[workflowEngagement])).length,2);
  assert.equal((await q("select id from rapid_contract_reviews where engagement_id=$1",[workflowEngagement])).length,2);
  const forecast=calculatePreconSchedule([{code:"1",label:"TEST design",phase:"precon",duration:3,predecessors:"",source_key:null,source_url:"https://example.invalid/design",estimate_code:"1",crew_limit:null},{code:"2",label:"TEST field",phase:"construction",duration:4,predecessors:"1",source_key:null,source_url:"https://example.invalid/field",estimate_code:"2",crew_limit:null}],[],"2027-01-04",5,[],[]);
  await q("insert into precon_schedule_versions(id,engagement_id,revision,start_on,work_week,tasks,source_snapshot,forecast,weeks,review_url) values($1,$2,'TEST startup','2027-01-04',5,$3::jsonb,'[]',$4::jsonb,$5::jsonb,'https://example.invalid/schedule')",[workflowSchedule,workflowEngagement,JSON.stringify(forecast.tasks),JSON.stringify(forecast.forecast),JSON.stringify(forecast.weeks)]);
  await q("set role authenticated");await role("bd");
  assert.equal((await q("select id from rapid_contract_reviews where engagement_id=$1",[workflowEngagement])).length,0);
  await assert.rejects(()=>q("select publish_rapid_project_schedule($1,$2)",[workflowEngagement,workflowSchedule]),/Not authorized/);
  await role("phil");
  await assert.rejects(()=>q("select publish_rapid_project_schedule($1,$2)",[rapidEngagement,workflowSchedule]),/does not belong/);
  const publish=()=>q<{n:number}>("select publish_rapid_project_schedule($1,$2,true) n",[workflowEngagement,workflowSchedule]);
  assert.equal((await publish())[0].n,2);assert.equal((await publish())[0].n,0);
  await q("reset role");
  const tasks=await q<{wbs_code:string;predecessors:string;status:string;pct_complete:string}>("select wbs_code,predecessors,status,pct_complete from schedule_tasks where project_id=$1 order by wbs_code",[workflowProject]);
  assert.equal(tasks.length,2);
  assert.deepEqual((await q<{linked_task_wbs_codes:string[]}>("select linked_task_wbs_codes from billing_lines where project_id=$1 and item_number='1'",[workflowProject]))[0].linked_task_wbs_codes,["1"]);assert.equal(tasks[1].predecessors,"1FS");assert.equal(tasks[1].status,"Not Started");assert.equal(Number(tasks[1].pct_complete),0);
  await assert.rejects(()=>q("update rapid_contract_reviews set review_note='changed' where id=$1",[saved[0].id]),/immutable/);
  assert.equal((await q("select id from billing_lines where project_id=$1",[isolatedProject])).length,0);
  assert.equal((await q<{allowed:boolean}>("select has_function_privilege('anon','public.save_rapid_contract_review(uuid,text,text,jsonb,bigint,integer,numeric,jsonb,jsonb,text,boolean,boolean,boolean,text)','execute') allowed"))[0].allowed,false);
  console.log("Connected contract intake: source revision, exact SOV, scope bootstrap, linked opportunity, initial schedule and access isolation passed.");
  }
  console.log("Preconstruction database integration checks passed.");
 }finally{await db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
