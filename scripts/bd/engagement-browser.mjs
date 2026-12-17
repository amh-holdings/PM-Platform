import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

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
  const portfolioSites=[];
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
      await page.getByLabel("Operating company").selectOption(kind === "epc" ? "AHC" : "AMH");
      await page.getByLabel("Delivery lead").fill("TEST - Delivery Lead");
      await page.getByRole("button", { name: "Create engagement workspace" }).click();
      await page.getByRole("heading", { name: title, exact: true }).waitFor();
      const displayed = await page.getByRole("navigation", { name: "Engagement services" }).getByRole("link").allTextContents();
      assert.deepEqual(displayed, ["Contracted scope", ...services]);
      assert.equal(await page.getByRole("progressbar", { name: "Verified milestones" }).getAttribute("max"), String(services.length + 1));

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
  if (productionHref) {
    await check("Review fixed professional fee, enforce commercial gates and record actual costs", async () => {
      await page.goto(new URL("/bd/engagements/catalog", app).href);
      const catalog = page.locator("form").filter({ has: page.getByRole("button", { name: "Save catalog version" }) });
      await catalog.getByLabel("Operating company").selectOption("AMH");
      await catalog.getByLabel("Service category").selectOption("production");
      for (const [label, value] of Object.entries({
        Name: "TEST Drawing Set", Revision: "CAT 1", Scope: "TEST production drawings",
        Inclusions: "One drawing set and one comment response", Exclusions: "Engineering seal",
        Deliverables: "One reviewed drawing package", "Scope evidence URL": "https://example.invalid/scope",
      })) await catalog.getByLabel(label, { exact: false }).fill(value);
      await catalog.getByRole("button", { name: "Save catalog version" }).click();
      await page.getByText("TEST Drawing Set / CAT 1").waitFor();
      await page.goto(new URL(productionHref, app).href);
      const fee = page.locator("form").filter({ has: page.getByRole("button", { name: "Save draft fee" }) });
      await fee.getByLabel("Catalog version").selectOption({ label: "TEST Drawing Set / CAT 1" });
      for (const [label, value] of Object.entries({
        "Fee revision": "FIX 1", "Fixed fee or monthly retainer ($)": "1234.56", "Jurisdiction adjustment ($)": "0.33",
        "Complexity adjustment ($)": "-0.21", "Estimated internal hours": "12.35", "Internal labor rate ($/hour)": "34.56",
        "Partner and subcontractor budget ($)": "23.45", "Other delivery budget ($)": "0.12",
        "Pricing evidence URL": "https://example.invalid/pricing", "Fee basis and adjustment rationale": "TEST reviewed assumptions",
      })) await fee.getByLabel(label, { exact: false }).fill(value);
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
      for(const [label,entry] of Object.entries({"Document code":"D-01","Deliverable title":"TEST production drawing","Revision":"1","Revision source URL":"https://example.invalid/drawing"})){
        await form.getByLabel(label).fill(entry);
      }
      await form.getByLabel("Discipline").selectOption("production");
      await form.getByLabel("Deliverable stage").selectOption("production");
      await form.getByLabel("Assigned author").selectOption(team.data.find(row=>row.reviewer_role==="lead").id);
      await form.getByRole("button",{name:"Register drawing or document revision"}).click();
      const rev=page.locator("details").filter({has:page.locator("summary").filter({hasText:/^D-01/})});
      await rev.locator("summary").click();
      await rev.getByRole("button",{name:"Start deliverable work"}).click();
      await rev.getByRole("button",{name:"Open issue review"}).click();
      const issue=rev.locator("form").filter({has:page.getByRole("button",{name:"Record actual issuance"})});
      await issue.getByLabel("Issue date").fill("2020-01-05");
      await issue.getByLabel("Issue evidence URL").fill("https://example.invalid/issued");
      await issue.getByLabel("The revision was issued").check();
      await issue.getByRole("button",{name:"Record actual issuance"}).click();
      await issue.getByRole("alert").getByText(/Independent constructability review and final QA/).waitFor();
      for(const [role,label] of [["field","Record Independent constructability review"],["qa","Record Final engineering QA"]]){
        const review=rev.locator("form").filter({has:page.getByRole("button",{name:label})});
        await review.getByLabel("Assigned reviewer").selectOption(team.data.find(row=>row.reviewer_role===role).id);
        await review.getByLabel("Review date").fill("2020-01-04");
        await review.getByLabel("Review evidence URL").fill("https://example.invalid/check");
        await review.getByLabel("Review decision").fill("TEST completed review.");
        await review.getByRole("button",{name:label}).click();
        await review.waitFor({state:"detached"});
      }
      await issue.getByRole("button",{name:"Record actual issuance"}).click();
      await rev.locator("summary").filter({hasText:/issued/}).waitFor();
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
      await page.goto(new URL("/bd/portfolios/"+portfolio.data.id+"/report?company=AMH",app).href);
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

}
