import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";
import { exerciseCommercialBrowser } from "./horizon-browser-commercial.mjs";

const app = new URL("http://localhost:3000");
const backend = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
assert(["127.0.0.1", "localhost"].includes(backend.hostname), "Use local Supabase only");
const db = createClient(backend.href, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const email = "horizon-approver@example.invalid";
const password = randomUUID() + "!aB1";
const { data: auth, error: authError } = await db.auth.admin.createUser({
  email, password, email_confirm: true,
});
assert.ifError(authError);
const { error: roleError } = await db.from("profiles").upsert({
  id: auth.user.id, email, role: "phil",
});
assert.ifError(roleError);
const { data: client, error: companyError } = await db.from("bd_companies")
  .insert({
    name: "TEST - Horizon Synthetic Owner",
    relationship_stage: "not_contacted",
    next_touch_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  }).select("id").single();
assert.ifError(companyError);

const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await context.route("**/*", async (route) => {
  const host = new URL(route.request().url()).hostname;
  if (["localhost", "127.0.0.1"].includes(host)) await route.continue();
  else await route.abort();
});
const page = await context.newPage();
page.setDefaultTimeout(9000);
page.setDefaultNavigationTimeout(25000);
const report = { passed: 0, failed: 0 };
await mkdir("horizon-browser-artifacts", { recursive: true });
async function check(name, test) {
  try {
    await test();
    report.passed++;
    console.log("PASS", name);
    return true;
  } catch (error) {
    report.failed++;
    console.error("FAIL", name, error.message);
    console.error("PAGE", page.url(), (await page.locator("h1").allTextContents()).join(" | "));
    console.error("VISIBLE SUMMARY", (await page.locator("body").innerText()).slice(0, 3000));
    console.error("FORM ALERTS", await page.getByRole("alert").allTextContents());
    await page.screenshot({ path: "horizon-browser-artifacts/failure-" + report.failed + ".png" }).catch(() => {});
    return false;
  }
}

try {
  await check("Password login with the synthetic approver", async () => {
    await page.goto(new URL("/bd/dashboard", app).href);
    await page.getByRole("button", { name: "Sign in with a password instead" }).click();
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("heading", { name: "Preconstruction command center", exact: true }).waitFor();
  });
  assert.equal(report.failed, 0, "Login is required");
  const opportunity = "TEST - Horizon Solar Energy";
  await check("Create Horizon Solar 35 MWdc and 20 MWh BESS through the opportunity form", async () => {
    await page.getByRole("link", { name: "Opportunities", exact: true }).click();
    await page.getByRole("link", { name: "New opportunity", exact: true }).click();
    await page.getByLabel("Project name").fill(opportunity);
    await page.getByLabel(/^Client\b/).selectOption(client.id);
    await page.getByLabel("State", { exact: true }).fill("DE");
    await page.getByLabel("County", { exact: true }).fill("Kent");
    await page.getByLabel("Size (MW DC)").fill("35");
    await page.getByLabel("Storage (MWh)").fill("20");
    await page.getByRole("button", { name: "Create opportunity", exact: true }).click();
    await page.getByRole("heading", { name: opportunity, exact: true }).waitFor();
    const { data, error } = await db.from("bd_opportunities")
      .select("name,size_mw_dc,size_mwh").eq("name", opportunity).single();
    assert.ifError(error);
    assert.equal(Number(data.size_mw_dc), 35);
    assert.equal(Number(data.size_mwh), 20);
  });
  assert.equal(report.failed, 0, "Horizon opportunity is required");
  const workspaces = [
    ["Command center", opportunity],
    ["Documents & RFIs", "Documents & RFIs"],
    ["Takeoff", "Takeoff workspace"],
    ["Sourcing", "Sourcing workspace"],
    ["Schedule", "Schedule"],
    ["Risk & scope", "Risk & Scope"],
    ["Estimating", "Estimating"],
    ["Proposals", "Proposal workspace"],
  ];
  const urls = new Map();
  for (const [link] of workspaces) {
    const relative = await page.getByRole("link", { name: link, exact: true }).first().getAttribute("href");
    assert(relative && relative.startsWith("/bd/opportunities/"), "Unexpected " + link + " route: " + relative);
    urls.set(link, new URL(relative, page.url()));
  }
  console.log("HORIZON ROUTES", [...urls].map(([name, url]) => [name, url.pathname + url.search]));
  await check("An RFI can be saved and cannot be closed without an answer", async () => {
    await page.goto(urls.get("Documents & RFIs").href);
    await page.getByRole("navigation", { name: "Preconstruction registers" })
      .getByRole("link", { name: "RFIs" }).click();
    const question = "TEST RFI HZN-001 - Confirm width of fire access road";
    const add = page.locator("form").filter({ has: page.getByRole("button", { name: "Add record" }) });
    await add.getByLabel("Question").fill(question);
    await add.getByLabel("Status", { exact: true }).selectOption("open");
    await add.getByRole("button", { name: "Add record" }).click();
    const summary = page.locator("summary").filter({ hasText: question });
    await summary.click();
    const edit = page.locator("details").filter({ has: summary }).locator("form");
    await edit.getByLabel("Status", { exact: true }).selectOption("closed");
    const responsePromise = page.waitForResponse((response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/registers"));
    await edit.getByRole("button", { name: "Save record" }).click();
    const response = await responsePromise;
    assert.match(await response.text(), /Record the answer before closing\./);

    const result = await db.from("bd_precon_records").select("status").eq("title", question).single();
    assert.ifError(result.error);
    assert.equal(result.data.status, "open");
  });
  await check("Incomplete Horizon estimate cannot freeze a final proposal", async () => {
    await page.goto(urls.get("Proposals").href);
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Create frozen draft" }) });
    await form.getByLabel("Revision", { exact: true }).selectOption("final");
    await form.getByLabel("Equipment basis", { exact: true }).selectOption("epc_furnished");
    const tomorrow = new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 10);
    await form.getByLabel("Expected decision").fill(tomorrow);
    await form.getByLabel("Client-facing scope").fill("TEST - 35 MWdc solar EPC package.");
    await form.getByLabel("Price valid until").fill(tomorrow);
    await form.getByRole("button", { name: "Create frozen draft" }).click();
    await form.getByRole("alert").getByText(/Start the bid sheet first|estimate is incomplete|Resolve missing prices/).waitFor();
  });
  await check("Save a reviewed permit schedule while incomplete protocol blocks readiness", async () => {
    await page.goto(urls.get("Schedule").href);
    const plan = page.locator("section").filter({ has: page.getByRole("heading", { name: "Reviewed permit dependency plan" }) });
    const eastDay = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    await plan.getByLabel("Jurisdiction", { exact: true }).fill("TEST - Kent County");
    await plan.getByLabel("Jurisdiction source URL").fill("https://example.invalid/jurisdiction");
    await plan.getByLabel("Research reviewed on").fill(eastDay);
    await plan.getByLabel("Planning start").fill("2027-02-01");
    await plan.getByLabel("Required owner date").fill("2027-03-01");
    await plan.getByLabel("Activity title").fill("TEST - County application review");
    await plan.getByLabel("Responsible party").fill("TEST - Permit lead");
    await plan.getByLabel("Requirements / submission contents").fill("TEST - site plans and drainage report");
    await plan.getByLabel("Source URL", { exact: true }).fill("https://example.invalid/review");
    await plan.getByLabel("Verified on").fill(eastDay);
    await plan.getByLabel("Duration basis").selectOption("published");
    await plan.getByLabel("Preparation days").fill("3");
    await plan.getByLabel("Review days per cycle").fill("7");
    await plan.getByLabel("Revision days between cycles").fill("2");
    await plan.getByLabel("Additional owner-case cycles").fill("1");
    await plan.getByText("10 days / 2027-02-11").waitFor();
    await plan.getByText("19 days / 2027-02-20").waitFor();
    await plan.getByText(/Protocol incomplete.*Not ready for submission/).waitFor();
    await plan.getByLabel("Review note").fill("TEST - retained published timelines with protocol incomplete.");
    await plan.getByLabel("Confirm reviewed planning basis").check();
    await plan.getByRole("button", { name: "Save reviewed permit plan" }).click();
    await plan.getByText("Reviewed permit plan saved.").waitFor();
    const record = await db.from("bd_permit_plan_revisions").select("review_note")
      .eq("opportunity_id", urls.get("Command center").pathname.split("/").pop()).single();
    assert.ifError(record.error);
    assert.match(record.data.review_note, /protocol incomplete/);
  });
  let consecutiveWorkspaceFailures = 0;
  workspaceLoop: for (const [label, width, height] of [
    ["desktop", 1440, 1000], ["laptop", 1280, 800], ["tablet", 768, 1024], ["mobile", 390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    for (const [name, heading] of workspaces) {
      const before = report.failed;
      await check(label + " workspace renders: " + name, async () => {
        const response = await page.goto(urls.get(name).href, { waitUntil: "domcontentloaded" });
        if (new URL(page.url()).pathname === "/login") {
          throw new Error("Isolated session redirected to login during workspace navigation");
        }
        assert(response && response.ok(), "Workspace response must succeed");
        await page.getByRole("heading", { name: heading, exact: true }).first().waitFor();
        if (label === "mobile" || label === "tablet") {
          const nav = page.getByRole("navigation", { name: "Bid workspaces" });
          const overflow = await nav.evaluate(el => el.scrollWidth > el.clientWidth + 1);
          assert(!overflow, "Workspace navigation must not hide tabs horizontally");
        }
        if (name === "Command center" || name === "Estimating") {
          await page.screenshot({ path: `horizon-browser-artifacts/${label}-${name.toLowerCase().replaceAll(" ", "-")}.png` });
        }
      });
      consecutiveWorkspaceFailures = report.failed > before ? consecutiveWorkspaceFailures + 1 : 0;
      if (consecutiveWorkspaceFailures >= 3) {
        console.log("BLOCKED remaining workspace checks after three consecutive page failures");
        break workspaceLoop;
      }
    }
  }
  for (const [label, width, height] of [["desktop", 1440, 1000], ["mobile", 390, 844]]) {
    await check(label + " dark-mode estimating screen", async () => {
      await page.emulateMedia({ colorScheme: "dark" });
      await page.setViewportSize({ width, height });
      await page.goto(urls.get("Estimating").href);
      await page.evaluate(() => document.documentElement.classList.add("dark"));
      await page.getByRole("button", { name: "Sign out" }).evaluate(async button => {
        // Reading computed styles starts the color transition after the theme change.
        getComputedStyle(button).color;
        await Promise.all(button.getAnimations().map(animation => animation.finished));
      });
      const signOutColor = await page.getByRole("button", { name: "Sign out" })
        .evaluate(button => getComputedStyle(button).color);
      const headerColor = await page.getByRole("link", { name: "AHC PM" })
        .evaluate(link => getComputedStyle(link).color);
      assert.equal(signOutColor, headerColor, "Sign out follows readable dark-mode foreground text");
      await page.getByRole("heading", { name: "Estimating", exact: true }).first().waitFor();
      await page.screenshot({ path: `horizon-browser-artifacts/${label}-dark-estimating.png` });
    });
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await exerciseCommercialBrowser({ page, db, urls, opportunity, check });
  if (existsSync("db/migrations/0124_internal_engagement_workspaces.sql")) {
    const { exerciseEngagementBrowser } = await import("./engagement-browser.mjs");
    const internal = await exerciseEngagementBrowser({ page, db, app, client, check, activeReviewerId: auth.user.id });
    let rapidResults;
    if (existsSync("db/migrations/0137_reviewed_crew_carry.sql")) {
      const {exerciseRapidPreconBrowser}=await import("./rapid-precon-browser.mjs");
      rapidResults=await exerciseRapidPreconBrowser({page,db,app,client,check,activeReviewerId:auth.user.id});
    }
    if(internal.oversightHref && internal.clientReportHref) {
      await check("BD-role direct URLs cannot reach owner oversight or client report export", async () => {
        const viewerEmail = "horizon-bd-viewer@example.invalid";
        const viewerPassword = randomUUID() + "!aB1";
        const viewer = await db.auth.admin.createUser({email:viewerEmail,password:viewerPassword,email_confirm:true});
        assert.ifError(viewer.error);
        const profile = await db.from("profiles").upsert({id:viewer.data.user.id,email:viewerEmail,role:"bd"});
        assert.ifError(profile.error);
        const restricted = await browser.newContext();
        try {
          await restricted.route("**/*", async r=>{
            if(["localhost","127.0.0.1"].includes(new URL(r.request().url()).hostname))await r.continue();
            else await r.abort();
          });
          const signed=await restricted.newPage();
          await signed.goto(new URL("/bd/dashboard",app).href);
          await signed.getByRole("button",{name:"Sign in with a password instead"}).click();
          await signed.getByLabel("Email",{exact:true}).fill(viewerEmail);
          await signed.getByLabel("Password",{exact:true}).fill(viewerPassword);
          await signed.getByRole("button",{name:"Sign in",exact:true}).click();
          await signed.getByRole("heading",{name:"Preconstruction command center",exact:true}).waitFor();
          await signed.goto(new URL(internal.oversightHref,app).href);
          assert.equal(await signed.getByRole("heading",{name:"Owner's representation",exact:true}).count(),0);
          const exportResponse=await restricted.request.get(new URL(internal.clientReportHref,app).href);
          assert.equal(exportResponse.status(),404);
          if(rapidResults?.reviewPdfHref)assert.equal((await restricted.request.get(new URL(rapidResults.reviewPdfHref,app).href)).status(),403);
          if(rapidResults?.handoffHref)assert.equal((await restricted.request.get(new URL(rapidResults.handoffHref,app).href)).status(),403);
          if(rapidResults?.developerExportHref)assert.equal((await restricted.request.get(new URL(rapidResults.developerExportHref,app).href)).status(),403);
          if(rapidResults?.layoutStoragePath){
            const viewerBackend=createClient(backend.href,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
            const viewerLogin=await viewerBackend.auth.signInWithPassword({email:viewerEmail,password:viewerPassword});
            assert.ifError(viewerLogin.error);
            if(rapidResults.approvedProposalId){const direct=await viewerBackend.rpc("transition_bd_proposal",{p_draft_id:rapidResults.approvedProposalId,p_action:"supersede"});assert(direct.error,"BD may not transition a protected Rapid proposal");}
            if(rapidResults.engagementId){for(const table of ["precon_schedule_versions","precon_procurement_drafts","precon_developer_bid_reviews","preaward_handoff_versions"]){const data=await viewerBackend.from(table).select("id").eq("engagement_id",rapidResults.engagementId);assert(data.error||data.data?.length===0,"BD Data API denies "+table);}}
            const object=await viewerBackend.storage.from("rapid-feasibility-layouts").download(rapidResults.layoutStoragePath);
            assert(object.error,"BD viewer must not access private feasibility layout");
            if(rapidResults.opportunityId){
              for(const [table,id] of [["bd_opportunities",rapidResults.opportunityId],["bid_sheet_lines",rapidResults.lineId],["rfp_bidders",rapidResults.qualifiedBidderId]]){
                if(!id)continue;
                const result=await viewerBackend.from(table).select("id").eq("id",id);
                assert(result.error||result.data?.length===0,"BD Data API must deny Rapid AMH "+table);
              }
              await signed.goto(new URL("/bd/opportunities/"+rapidResults.opportunityId,app).href);
              assert.equal(await signed.getByRole("heading",{name:"TEST Rapid feasibility to precon",exact:true}).count(),0);
              const takeoff=await viewerBackend.storage.from("takeoff-files").download(rapidResults.takeoffPath);
              assert(takeoff.error,"BD viewer must not access Rapid AMH takeoff source");
              const legacyId=urls.get("Command center").pathname.split("/").pop();
              const legacyPath=legacyId+"/TEST-legacy-takeoff.geojson";
              const legacyUpload=await db.storage.from("takeoff-files").upload(legacyPath,Buffer.from('{"type":"FeatureCollection","features":[]}'),{contentType:"application/geo+json"});
              assert.ifError(legacyUpload.error);
              const legacy=await viewerBackend.storage.from("takeoff-files").download(legacyPath);
              assert.ifError(legacy.error);
            }
          }
        } finally {await restricted.close();}
      });
    }
  }
} catch (error) {
  await page.screenshot({ path: "horizon-browser-artifacts/setup-state.png" }).catch(() => {});
  throw error;
} finally {
  console.log("HORIZON BROWSER RESULTS", JSON.stringify(report));
  await browser.close();
}
if (report.failed) process.exitCode = 1;
