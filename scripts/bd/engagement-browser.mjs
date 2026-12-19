import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

export async function exerciseEngagementBrowser({ page, db, app, client, check, activeReviewerId }) {
  const examples = [
    ["epc", "EPC construction", ["RFP and estimating", "Construction handoff", "Engineering", "Permitting", "Delivery reporting"]],
    ["preconstruction", "Complete preconstruction", ["RFP and estimating", "Feasibility", "Engineering", "Permitting", "Delivery reporting"]],
    ["engineering_permitting", "Engineering and permitting", ["Engineering", "Permitting"]],
    ["rfp_estimating", "RFP and estimating services", ["RFP and estimating"]],
    ["owner_representation", "Owner's representation", ["Owner oversight", "Delivery reporting"]],
    ["engineering_support", "Engineering production support", ["Drawing production"]],
  ];
  let productionHref;
  let engineeringHref;
  let permitsHref;
  let oversightHref;
  let sourcingHref;
  const portfolioSites=[];
  let clientReportHref;
  for (const [kind, label, services] of examples) {
    await check("Configured engagement uses only relevant services: " + label, async () => {
      const title = "TEST - " + label;
      const { data: parent, error } = await db.from("bd_opportunities")
        .insert({ name: title, company_id: client.id, stage: "lead",
          next_follow_up_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10) }).select("id").single();
      assert.ifError(error);
      if(["engineering_support","engineering_permitting","epc"].includes(kind))portfolioSites.push(parent.id);
      const base = new URL("/bd/engagements", app);
      base.searchParams.set("parent", "opportunity/" + parent.id);
      await page.goto(base.href);
      await page.getByLabel("Engagement type").selectOption(kind);
      await page.getByLabel("Operating company").selectOption(["epc","owner_representation"].includes(kind) ? "AHC" : "AMH");
      await page.getByLabel("Delivery lead").fill("TEST - Delivery Lead");
      await page.getByRole("button", { name: "Create engagement workspace" }).click();
      await page.getByRole("heading", { name: title, exact: true }).waitFor();
      const displayed = await page.getByRole("navigation", { name: "Engagement services" }).getByRole("link").allTextContents();
      assert.deepEqual(displayed, ["Contracted scope", ...services]);
      assert.equal(await page.getByRole("progressbar", { name: "Verified milestones" }).getAttribute("max"), String(services.length + 1));

      if(kind==="rfp_estimating"){
        sourcingHref=await page.getByRole("link",{name:"Open opportunity sourcing"}).getAttribute("href");
      }
      if(kind==="owner_representation"){
        oversightHref=await page.getByRole("link",{name:"Open owner oversight"}).getAttribute("href",{timeout:1000}).catch(()=>null);
      }
      if(kind==="engineering_permitting"){
        permitsHref=await page.getByRole("link",{name:"Open permit register"}).getAttribute("href",{timeout:1000}).catch(()=>null);
      }
      if (kind === "engineering_support") {
        await page.locator("summary").filter({ hasText: "Verify scope and delivery authority" }).click();
        const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Save milestone" }) });
        await form.locator('select[name="status"]').selectOption("verified");
        await form.getByRole("button", { name: "Save milestone" }).click();
        await form.getByRole("alert").getByText(/cite the source/).waitFor();
        await form.getByLabel("Responsible party").fill("TEST - Reviewer");
        await form.getByLabel("Evidence URL").fill("https://example.invalid/verified-sow");
        await form.getByRole("button", { name: "Save milestone" }).click();
        await page.getByText("1 of 2 milestones verified").waitFor();
        await page.screenshot({ path: "horizon-browser-artifacts/engagement-production-support.png" });
        engineeringHref = await page.getByRole("link", { name: "Open drawing production" }).getAttribute("href", { timeout: 1000 }).catch(() => null);
        productionHref = await page.getByRole("link", { name: "Manage professional service fees" }).getAttribute("href", { timeout: 1000 }).catch(() => null);
      }
    });
  }
  if (sourcingHref) {
    await check("RFP-only engagement confirms exact quotes and preserves both revisions", async () => {
      await page.goto(new URL(sourcingHref, app).href);
      await page.getByRole("link", { name: "Manage RFPs" }).click();
      await page.getByLabel("Round name").fill("TEST Advisory RFP 1");
      await page.getByLabel("State", { exact: true }).fill("VA");
      await page.getByRole("button", { name: "Start round" }).click();
      await page.waitForURL(/\/rfp\/[0-9a-f-]{36}$/);
      const roundUrl = page.url();
      const roundId = new URL(roundUrl).pathname.split("/").at(-1);
      const addBidder = page.locator("form").filter({ has: page.getByRole("button", { name: "Add bidder" }) });
      await addBidder.locator('[name="firm"]').fill("TEST Civil Bidder");
      await addBidder.locator('[name="package"]').selectOption("civil");
      await addBidder.locator('[name="status"]').selectOption("received");
      await addBidder.getByRole("button", { name: "Add bidder" }).click();
      await page.getByText("TEST Civil Bidder", { exact: true }).first().waitFor();
      const bidder = await db.from("rfp_bidders").select("id").eq("round_id", roundId).single();
      assert.ifError(bidder.error);
      const quoteUrl = roundUrl + "?lines=" + bidder.data.id;
      const fixtureAddress = new URL(process.env.RELAY_URL);
      assert.equal(fixtureAddress.hostname, "127.0.0.1");
      assert.equal(process.env.RELAY_SHARED_SECRET, "horizon-isolated-quote-fixture");
      const quoteFiles = new Map([
        ["TEST-civil-quote-R1.csv", 1900.27],
        ["TEST-civil-quote-R2.csv", 2000.31],
      ]);
      const extractionFixture = createServer(async (request, response) => {
        try {
          assert.equal(request.method, "POST");
          assert.equal(request.url, "/extract-bid");
          assert.equal(request.headers.authorization, "Bearer horizon-isolated-quote-fixture");
          const chunks = [];
          for await (const chunk of request) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          const amount = quoteFiles.get(body.file_name);
          assert(amount !== undefined);
          assert.equal(body.firm, "TEST Civil Bidder");
          assert(body.text.includes("Civil site preparation," + amount));
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end(JSON.stringify({
            printed_total: amount,
            lines: [{ package: "civil", description: "Civil site preparation", amount, source_ref: body.file_name + " row 2" }],
          }));
        } catch (error) {
          response.writeHead(400, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ error: String(error) }));
        }
      });
      await new Promise((resolve, reject) => {
        extractionFixture.once("error", reject);
        extractionFixture.listen(Number(fixtureAddress.port), fixtureAddress.hostname, resolve);
      });
      extractionFixture.unref();
      async function uploadQuote(filename, link) {
        await page.getByRole("link", { name: link, exact: true }).click();
        await page.locator('input[type="file"][name="file"]').setInputFiles({
          name: filename,
          mimeType: "text/csv",
          buffer: Buffer.from("Scope,Amount\nCivil site preparation," + quoteFiles.get(filename) + "\n"),
        });
        await page.getByRole("button", { name: "Read bid" }).click();
        await page.getByText(filename + " row 2", { exact: true }).waitFor();
      }
      async function confirm(amount) {
        await page.getByLabel("Actual quote total ($)").fill(amount);
        await page.getByRole("button", { name: "Confirm lines" }).click();
      }
      async function waitForConfirmedQuote() {
        await page.waitForURL(url => url.pathname === new URL(roundUrl).pathname && !url.search);
        await page.getByText("Confirmed", { exact: true }).waitFor();
      }
      try {
        await uploadQuote("TEST-civil-quote-R1.csv", "Upload bid");
        await confirm("1900.28");
        await page.getByRole("alert").getByText(/exactly \$0.00/).waitFor();
        await confirm("1900.27");
        await waitForConfirmedQuote();
        await uploadQuote("TEST-civil-quote-R2.csv", "Re-upload bid");
        await confirm("2000.31");
        await waitForConfirmedQuote();
      } finally {
        await new Promise(resolve => extractionFixture.close(resolve));
      }
      const versions = await db.from("rfp_bid_versions").select("snapshot").eq("bidder_id", bidder.data.id).order("confirmed_at");
      assert.ifError(versions.error);
      assert.deepEqual(versions.data.map(row => [
        row.snapshot.bidder.source_file_name, Number(row.snapshot.bidder.printed_total), row.snapshot.lines[0].source_ref,
      ]), [...quoteFiles].map(([filename, amount]) => [filename, amount, filename + " row 2"]));
      await page.goto(quoteUrl);
      await page.screenshot({ path: "horizon-browser-artifacts/rfp-advisory-quote-revision.png" });
      const opportunityId = sourcingHref.split("/").at(-2);
      const opportunityUrl = new URL(sourcingHref.replace(/\/sourcing$/, ""), app).href;
      await page.goto(opportunityUrl + "/bid-sheet");
      await page.getByRole("button", { name: "Start the bid sheet" }).click();
      await page.getByRole("heading", { name: "How the price builds", exact: true }).waitFor();
      const sheet = await db.from("bid_sheets").select("id").eq("opportunity_id", opportunityId).single();
      assert.ifError(sheet.error);
      const estimateLine = await db.from("bid_sheet_lines").select("id").eq("sheet_id", sheet.data.id).eq("code", "C-1").single();
      assert.ifError(estimateLine.error);
      const quoteImportUrl = opportunityUrl + "/quote-import";
      await page.goto(quoteImportUrl);
      await page.getByRole("link", { name: "Map prices" }).click();
      await page.locator('select[name^="map_"]').selectOption(estimateLine.data.id);
      await page.locator('[name="confirm_mapping"]').check();
      await page.getByRole("button", { name: "Import mapped pricing" }).click();
      await page.waitForURL(opportunityUrl + "/bid-sheet");
      await page.goto(quoteImportUrl);
      await page.getByText(/1 quote\(s\) already imported/).waitFor();
      const quotePrice = await db.from("bid_sheet_bids").select("amount").eq("line_id", estimateLine.data.id).single();
      assert.ifError(quotePrice.error);
      assert.equal(Number(quotePrice.data.amount), 2000.31);
      const parent = await db.from("bd_opportunities").select("project_id").eq("id", opportunityId).single();
      assert.ifError(parent.error);
      assert.equal(parent.data.project_id, null);
    });
  }

  if (productionHref) {
    await check("Review fixed professional fee, enforce commercial gates and record actual costs", async () => {
      await page.goto(new URL("/bd/engagements/catalog", app).href);
      const catalog = page.locator("form").filter({ has: page.getByRole("button", { name: "Save catalog version" }) });
      await catalog.getByLabel("Operating company").selectOption("AMH");
      await catalog.getByLabel("Service category").selectOption("production");
      for (const [label, value] of Object.entries({
        name: "TEST Drawing Set", revision: "CAT 1", scope: "TEST production drawings",
        inclusions: "One drawing set and one comment response", exclusions: "Engineering seal",
        deliverables: "One reviewed drawing package", evidence_url: "https://example.invalid/scope",
      })) await catalog.locator(`[name="${label}"]`).fill(value);
      await catalog.getByRole("button", { name: "Save catalog version" }).click();
      await page.getByText("TEST Drawing Set / CAT 1").waitFor();
      await page.goto(new URL(productionHref, app).href);
      const fee = page.locator("form").filter({ has: page.getByRole("button", { name: "Save draft fee" }) });
      await fee.getByLabel("Catalog version").selectOption({ label: "TEST Drawing Set / CAT 1" });
      for (const [label, value] of Object.entries({
        revision: "FIX 1", base_fee: "1234.56", jurisdiction: "0.33", complexity: "-0.21",
        hours: "12.35", labor_rate: "34.56", partner: "23.45", other_cost: "0.12",
        evidence_url: "https://example.invalid/pricing", basis: "TEST reviewed assumptions",
      })) await fee.locator(`[name="${label}"]`).fill(value);
      await fee.getByRole("button", { name: "Save draft fee" }).click();
      const revision = page.locator("details").filter({ has: page.locator("summary").filter({ hasText: /^FIX 1/ }) });
      await revision.locator("summary").first().click();
      const approve = revision.locator("form").filter({ has: page.getByRole("button", { name: "Approve fee internally" }) });
      await approve.getByLabel("Review note").fill("TEST internal fee review.");
      await approve.getByRole("button", { name: "Approve fee internally" }).click();
      const activate = revision.locator("form").filter({ has: page.getByRole("button", { name: "Record signed fee and deposit" }) });
      await activate.getByLabel("Review note").fill("TEST commercial acceptance.");
      await activate.getByLabel("Signed proposal URL").fill("https://example.invalid/signed");
      await activate.getByLabel("Deposit evidence URL").fill("https://example.invalid/deposit");
      assert.equal(await activate.evaluate(form => form.checkValidity()), false, "Amanda evidence is required");
      await activate.getByLabel("Amanda approval evidence URL").fill("https://example.invalid/amanda");
      await activate.getByRole("button", { name: "Record signed fee and deposit" }).click();
      const costs = page.locator("form").filter({ has: page.getByRole("button", { name: "Record actual cost" }) });
      for (const [label, value] of Object.entries({
        "Posted date": "2020-01-02", "Cost ($)": "123.45", Description: "TEST actual labor",
        "Cost source URL": "https://example.invalid/actual", "Source row or reference": "TEST-1",
      })) await costs.getByLabel(label).fill(value);
      await costs.getByRole("button", { name: "Record actual cost" }).click();
      await page.getByText("$1,111.23", { exact: true }).waitFor();
      await page.screenshot({ path: "horizon-browser-artifacts/engagement-fees.png" });
    });
  }

  if(engineeringHref) {
    await check("Engineering issue requires independent field review and final QA", async () => {
      const engagementId = engineeringHref.split("/").at(-2);
      const active = await db.from("service_fee_revisions").select("id").eq("engagement_id",engagementId).eq("status","active").single();
      assert.ifError(active.error);
      const team = await db.from("engineering_assignments").insert([
        { person:"TEST Drawing Author", reviewer_role:"lead" },
        { person:"TEST Field Reviewer", reviewer_role:"field" },
        { person:"TEST QA Reviewer", reviewer_role:"qa" },
      ].map(person=>({...person,engagement_id:engagementId,discipline:"production",
        assignment_url:"https://example.invalid/team",created_by:activeReviewerId}))).select("id,reviewer_role");
      assert.ifError(team.error);
      await page.goto(new URL(engineeringHref,app).href);
      await page.getByText("Register a deliverable revision",{exact:true}).click();
      const form = page.locator("form").filter({has:page.getByRole("button",{name:"Register drawing or document revision"})});
      for(const [key,entry] of Object.entries({document_code:"D-01",title:"TEST production drawing",revision:"1",source_url:"https://example.invalid/drawing"})){
        await form.locator(`[name="${key}"]`).fill(entry);
      }
      await form.locator('[name="discipline"]').selectOption("production");
      await form.locator('[name="stage"]').selectOption("production");
      await form.locator('[name="author_id"]').selectOption(team.data.find(row=>row.reviewer_role==="lead").id);
      await form.getByRole("button",{name:"Register drawing or document revision"}).click();
      const rev=page.locator("details").filter({has:page.locator("summary").filter({hasText:/^D-01/})});
      await rev.locator("summary").first().click();
      await rev.locator("summary").filter({hasText:"Reviewed engineering resource and partner basis"}).click();
      const basis=rev.locator("form").filter({has:page.getByRole("button",{name:"Retain reviewed engineering basis"})});
      await basis.locator('[name="assignment"]').selectOption(team.data.find(row=>row.reviewer_role==="lead").id);
      for(const [name,value] of Object.entries({revision:"1",hours:"24.5",workdays:"5",review_url:"https://example.invalid/basis",assumptions:"TEST reviewed production resource basis"}))await basis.locator(`[name="${name}"]`).fill(value);
      await basis.getByRole("button",{name:"Retain reviewed engineering basis"}).click();
      await rev.getByText(/Revision 1 · TEST Drawing Author · 24.5 hours/).waitFor();
      await rev.getByRole("button",{name:"Start deliverable work"}).click();
      await rev.getByRole("button",{name:"Open issue review"}).click();
      const issue=rev.locator("form").filter({has:page.getByRole("button",{name:"Record actual issuance"})});
      await issue.getByLabel("Issue date").fill("2020-01-05");
      await issue.getByLabel("Issue evidence URL").fill("https://example.invalid/issued");
      await issue.getByLabel("The revision was issued").check();
      await issue.getByRole("button",{name:"Record actual issuance"}).click();
      await issue.getByRole("alert").getByText(/Independent constructability review and final QA/).waitFor();
      for(const [role,kind,reviewName] of [
        ["field","constructability","Independent constructability review"],
        ["qa","qa","Final engineering QA"],
      ]){
        const review=rev.locator("form").filter({has:page.locator(`input[name="kind"][value="${kind}"]`)});
        await review.locator('[name="reviewer_id"]').selectOption(team.data.find(row=>row.reviewer_role===role).id);
        await review.getByLabel("Review date").fill("2020-01-04");
        await review.getByLabel("Review evidence URL").fill("https://example.invalid/check");
        await review.getByLabel("Review decision").fill("TEST completed review.");
        await review.getByRole("button",{name:"Record "+reviewName}).click();
        const evidence = rev.locator("p").filter({hasText:reviewName+" / "});
        const reviewError = review.getByRole("alert");
        await evidence.or(reviewError).first().waitFor();
        if(await reviewError.isVisible())throw new Error("Review rejected: "+await reviewError.innerText());
      }
      await page.reload();
      await rev.locator("summary").first().click();
      await issue.getByLabel("Issue date").fill("2020-01-05");
      await issue.getByLabel("Issue evidence URL").fill("https://example.invalid/issued");
      await issue.getByLabel("The revision was issued").check();
      const issued = rev.locator("summary").filter({hasText:/issued/});
      await issue.getByRole("button",{name:"Record actual issuance"}).click();
      const issueError=issue.getByRole("alert").filter({hasText:/\S/});
      await issued.or(issueError).first().waitFor();
      if(await issueError.isVisible())throw new Error("Issue rejected after both reviews: "+await issueError.innerText());
      const persisted=await db.from("engineering_deliverable_revisions").select("status,issued_on,issue_evidence").eq("engagement_id",engagementId).eq("document_code","D-01").single();
      assert.ifError(persisted.error);
      assert.deepEqual(persisted.data,{status:"issued",issued_on:"2020-01-05",issue_evidence:"https://example.invalid/issued"});
      await page.screenshot({ path:"horizon-browser-artifacts/engineering-issue.png" });
    });
  }

  if(permitsHref) {
    await check("Permit register projects time and blocks readiness without protocol", async ()=>{
      await page.goto(new URL(permitsHref,app).href);
      const register=page.locator("form").filter({has:page.getByRole("button",{name:"Save researched permit"})});
      for(const [label,value] of Object.entries({
        "Permit identifier":"TEST-PL1","Permit name":"TEST Land disturbance","Jurisdiction":"TEST County",
        "Verified jurisdiction source URL":"https://example.invalid/ahj","Research verification date":"2020-01-01",
        "Submission owner":"TEST Permit Lead","Planning start date":"2020-02-01","Required owner date":"2020-02-15",
        "Pricing review days":"10","Revision turnaround days":"2","Additional owner review cycles":"1","Requirements":"TEST drainage plans",
      })) await register.getByLabel(label,{exact:true}).fill(value);
      await register.getByRole("button",{name:"Save researched permit"}).click();
      await page.getByText(/Protocol evidence outstanding/).waitFor();
      await page.getByText(/Float -8 days/).waitFor();
      await page.locator("summary").filter({hasText:/^Record permit status evidence$/}).click();
      const status=page.locator("form").filter({has:page.getByRole("button",{name:"Save lifecycle status"})});
      await status.getByLabel("Actual date").fill("2020-01-04");
      await status.getByLabel("Source evidence URL").fill("https://example.invalid/test-status");
      await status.getByLabel("Status reference").fill("Ready 1");
      await status.getByLabel("Status evidence note").fill("TEST readiness should be blocked.");
      await status.getByLabel("I reviewed the actual lifecycle evidence.").check();
      await status.getByRole("button",{name:"Save lifecycle status"}).click();
      await status.getByRole("alert").getByText(/portal audit/).waitFor();
      await page.screenshot({path:"horizon-browser-artifacts/permit-readiness.png"});
    });
  }

  if(existsSync("db/migrations/0128_portfolio_delivery_reporting.sql")){
    await check("Internal portfolio reconciles multiple sites and client export omits pricing", async()=>{
      const portfolio=await db.from("bd_portfolios").insert({company_id:client.id,name:"TEST Multi-site Delivery"}).select("id").single();
      assert.ifError(portfolio.error);
      const attach=await db.from("bd_opportunities").update({portfolio_id:portfolio.data.id}).in("id",portfolioSites);
      assert.ifError(attach.error);
      const reportRoute="/bd/portfolios/"+portfolio.data.id+"/report";
      clientReportHref=reportRoute+"/client?company=AMH";
      await page.goto(new URL(reportRoute+"?company=AMH",app).href);
      await page.getByRole("heading",{name:"TEST Multi-site Delivery delivery report"}).waitFor();
      await page.getByText("TEST - Engineering production support",{exact:false}).first().waitFor();
      await page.getByText("TEST - Engineering and permitting",{exact:false}).first().waitFor();
      assert.equal(await page.getByText("TEST - EPC construction",{exact:false}).count(),0);
      const pending=page.waitForEvent("download");
      await page.getByRole("link",{name:"Download client progress CSV"}).click();
      const artifact=await pending;
      const path="horizon-browser-artifacts/portfolio-client-progress.csv";
      await artifact.saveAs(path);
      const content=await readFile(path,"utf8");
      assert.match(content,/TEST - Engineering production support/);
      assert.doesNotMatch(content,/EPC construction|1234\.68|actual costs|contractor|margin|buy-side/i);
      await page.screenshot({path:"horizon-browser-artifacts/portfolio-delivery.png"});
    });
  }

  if(oversightHref){
    await check("Owner oversight retains advisory evidence and freezes a clean owner report",async()=>{
      await page.goto(new URL(oversightHref,app).href);
      await page.locator("summary").filter({hasText:/^Add assignment$/}).click();
      const team=page.locator("form").filter({has:page.getByRole("button",{name:"Save representation assignment"})});
      await team.locator('[name="role"]').selectOption("representative");
      for(const [key,val] of Object.entries({name:"TEST Representative",source_url:"https://example.invalid/authority",
        starts_on:"2020-01-01",authority_scope:"TEST advisory authority. Owner retains approval."})){
        await team.locator(`[name="${key}"]`).fill(val);
      }
      await team.getByRole("button",{name:"Save representation assignment"}).click();
      await page.locator("strong").filter({hasText:/^TEST Representative \/ Owner's representative$/}).waitFor();
      await page.locator("summary").filter({hasText:/^Add sourced oversight record$/}).click();
      const rec=page.locator("form").filter({has:page.getByRole("button",{name:"Save oversight record"})});
      await rec.locator('[name="kind"]').selectOption("change_recommendation");
      await rec.locator('[name="responsibility"]').selectOption("owner");
      await rec.locator('[name="assignment_id"]').selectOption({label:"TEST Representative / Owner's representative"});
      for(const [key,val] of Object.entries({title:"TEST Advisory Change",observed_on:"2020-01-03",
        source_url:"https://example.invalid/private-record",internal_note:"INTERNAL MARGIN SENTINEL",
        owner_summary:"Review the proposed access change before directing the contractor.",budget:"7.19"})){
        await rec.locator(`[name="${key}"]`).fill(val);
      }
      await rec.getByRole("button",{name:"Save oversight record"}).click();
      await page.locator("summary").filter({hasText:/^TEST Advisory Change/}).click();
      const review=page.locator("form").filter({has:page.getByRole("button",{name:"Record oversight review"})});
      await review.locator('[name="review_source"]').fill("https://example.invalid/independent");
      await review.locator('[name="confirm"]').check();
      await review.getByRole("button",{name:"Record oversight review"}).click();
      await page.locator("summary").filter({hasText:/TEST Advisory Change.*reviewed/}).waitFor();
      await page.locator("summary").filter({hasText:/^Freeze reviewed owner report$/}).click();
      const report=page.locator("form").filter({has:page.getByRole("button",{name:"Save reviewed owner report"})});
      for(const [key,val] of Object.entries({title:"TEST Owner Advisory Report",period_start:"2020-01-01",
        period_end:"2020-01-05",review_note:"TEST approved wording."})){
        await report.locator(`[name="${key}"]`).fill(val);
      }
      await report.locator('[name="confirm"]').check();
      await report.getByRole("button",{name:"Save reviewed owner report"}).click();
      await page.getByRole("link",{name:/TEST Owner Advisory Report/}).click();
      await page.getByRole("heading",{name:"TEST Owner Advisory Report"}).waitFor();
      const reportText=await page.locator("#owner-report").innerText();
      assert.match(reportText,/Review the proposed access change/);
      assert.match(reportText,/Recommendations are advisory/);
      assert.doesNotMatch(reportText,/INTERNAL MARGIN SENTINEL|private-record|7\.19/i);
      await page.screenshot({path:"horizon-browser-artifacts/owner-advisory-report.png"});
    });
  }

  if(oversightHref){
    for(const [label,width,height,scheme,href,title] of [
      ["mobile",390,844,"dark",oversightHref,"Owner's representation"],
      ["tablet",768,1024,"light",engineeringHref,"Feasibility and engineering"],
      ["laptop",1280,800,"light",permitsHref,"Permit register"],
      ["desktop",1440,1000,"dark",productionHref,"Professional service fees"],
    ]){
      if(!href)continue;
      await check(label+" "+scheme+" service workspace stays within viewport",async()=>{
        await page.setViewportSize({width,height});
        await page.emulateMedia({colorScheme:scheme});
        await page.goto(new URL(href,app).href);
        if(scheme==="dark")await page.evaluate(()=>document.documentElement.classList.add("dark"));
        await page.getByRole("heading",{name:title,exact:true}).waitFor();
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1), "Unexpected page-level horizontal overflow");
        await page.screenshot({path:`horizon-browser-artifacts/${label}-${scheme}-service.png`});
      });
    }
    await page.setViewportSize({width:1440,height:1000});
    await page.emulateMedia({colorScheme:"light"});
  }
  return {oversightHref,clientReportHref};

}
