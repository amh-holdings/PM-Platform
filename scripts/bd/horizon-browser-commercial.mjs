import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import XLSX from "xlsx";

const cents = (n) => Math.round(Number(n) * 100);
const day = (days = 0) => new Date(Date.now() + days * 86400000)
  .toLocaleDateString("en-CA", { timeZone: "America/New_York" });

export async function exerciseCommercialBrowser({ page, db, urls, opportunity, check }) {
  const id = urls.get("Command center").pathname.split("/").pop();
  const proposals = urls.get("Proposals");
  let draft;
  let awardedProjectId;
  let reviewedMargin;
  const quoteUrl = "https://example.invalid/horizon-buy-side-quote";
  const vendorName = "TEST Horizon Civil Partner";
  async function registerTemplate(label, name) {
    await page.locator("summary").filter({ hasText: /^Register a reviewed template revision$/ }).click();
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Save template revision" }) });
    await form.getByLabel("Template name").fill(name);
    await form.getByLabel("Revision", { exact: true }).fill("TEST 1");
    await form.getByLabel("Source file URL").fill("https://example.invalid/" + label);
    await form.getByLabel("Review basis").fill("TEST - reviewed source and fields.");
    await form.getByRole("button", { name: "Save template revision" }).click();
    const result = form.getByRole("status");
    await result.waitFor();
    assert.equal(await result.innerText(), "Reviewed template revision saved.");
    await page.getByLabel("Reviewed template revision").selectOption({label:name+" / TEST 1"});
  }
  await check("Start estimate in the app and approve a priced synthetic proposal", async () => {
    // Register the fictional official response before testing normal approval.
    const question = "TEST RFI HZN-001 - Confirm width of fire access road";
    await page.goto(urls.get("Documents & RFIs").href);
    await page.getByRole("navigation", { name: "Preconstruction registers" })
      .getByRole("link", { name: "RFIs" }).click();
    const summary = page.locator("summary").filter({ hasText: question });
    await summary.click();
    const record = page.locator("details").filter({ has: summary }).locator("form");
    await record.getByLabel("Status", { exact: true }).selectOption("closed");
    await record.getByLabel("Answer / addendum").fill("TEST addendum 01 confirms a 20 ft fire access road.");
    await record.getByRole("button", { name: "Save record" }).click();
    await summary.getByText("closed", { exact: true }).waitFor();

    await page.goto(urls.get("Estimating").href);
    await page.getByRole("button", { name: "Start the bid sheet" }).click();
    await page.getByRole("heading", { name: "How the price builds", exact: true }).waitFor();
    const milestone = await db.from("bd_precon_records").insert({
      opportunity_id: id, kind: "milestone", title: "TEST - Mobilization",
      status: "planned", due_date: day(75),
    });
    assert.ifError(milestone.error);
    const sheet = await db.from("bid_sheets").select("id").eq("opportunity_id", id).single();
    assert.ifError(sheet.error);
    const lines = await db.from("bid_sheet_lines").select("id,section,code").eq("sheet_id", sheet.data.id);
    assert.ifError(lines.error);
    assert(lines.data.length > 50, "Expected a populated AHC estimate template");
    const sectionBudgets = { B: 620000, C: 4120000, D: 8300000, E: 2600000, F: 2800000, G: 850000 };
    for (const [section, budget] of Object.entries(sectionBudgets)) {
      const rows = lines.data.filter((line) => line.section === section);
      assert(rows.length, "Missing estimate section " + section);
      // The estimate's line rates are synthetic test data. The application owns the rollup.
      const perLine = Math.floor(budget * 100 / rows.length);
      for (const [index, line] of rows.entries()) {
        const estimate = (perLine + (index === rows.length - 1 ? budget * 100 - perLine * rows.length : 0)) / 100;
        const result = await db.from("bid_sheet_lines").update({ ahc_estimate: estimate }).eq("id", line.id);
        assert.ifError(result.error);
      }
    }
    const civilLine = lines.data.find(line => line.code === "C-1");
    assert(civilLine, "The civil scope fixture requires a mobilization line");
    const vendor = await db.from("bid_sheet_bidders").insert({
      sheet_id: sheet.data.id, section: "C", name: vendorName, proposal_url: quoteUrl,
    }).select("id").single();
    assert.ifError(vendor.error);
    const quote = await db.from("bid_sheet_bids").insert({
      line_id: civilLine.id, bidder_id: vendor.data.id, amount: 77932.17, scope: "included",
    });
    assert.ifError(quote.error);
    const carry = await db.from("bid_sheet_lines").update({ carry_bidder_id: vendor.data.id }).eq("id", civilLine.id);
    assert.ifError(carry.error);
    assert(await check("Decider reviews and applies a pricing scenario to the working estimate", async () => {
      await page.goto(urls.get("Command center").href);
      const scenario = page.locator("details").filter({ has: page.getByRole("heading", { name: "Scenario analysis" }) });
      await scenario.locator("summary").click();
      const submit = scenario.getByRole("button", { name: "Approve and apply scenario" });
      assert(await submit.isDisabled(), "Unchanged assumptions must not be applied");
      const margin = scenario.getByRole("slider", { name: "Margin %" });
      const original = Number(await margin.inputValue());
      const next = original + 0.5;
      await margin.press("ArrowRight");
      assert.equal(Number(await margin.inputValue()), next);
      await scenario.getByLabel("Review basis").fill("TEST - approve a changed working margin.");
      await scenario.getByLabel("I reviewed the pricing basis, assumptions and resulting price.").check();
      await submit.click();
      await page.waitForFunction(() => document.body.textContent.includes("Recent scenario applications"));
      const result = await db.from("bd_scenario_applications").select("applied_inputs")
        .eq("opportunity_id", id).single();
      assert.ifError(result.error);
      assert.equal(Number(result.data.applied_inputs.profit_pct), next);
      reviewedMargin = next;
    }), "A reviewed working scenario is required for this fixture");
    await page.goto(proposals.href);
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Create frozen draft" }) });
    await form.getByLabel("Revision", { exact: true }).selectOption("final");
    await form.getByLabel("Equipment basis", { exact: true }).selectOption("epc_furnished");
    await form.getByLabel("Expected decision").fill(day(14));
    await form.getByLabel("Client-facing scope").fill("TEST - EPC of a 35 MWdc photovoltaic facility in Kent County, Delaware.");
    await form.getByLabel("Price valid until").fill(day(30));
    await form.getByLabel("Client-facing schedule basis").fill("TEST - Proposed construction following receipt of permits.");
    await form.getByRole("button", { name: "Create frozen draft" }).click();
    await page.getByRole("button", { name: "Request review" }).click();
    await page.getByRole("button", { name: "Approve price" }).click();
    await page.getByRole("button", { name: "Record actual submission" }).waitFor();
    const result = await db.from("bd_proposal_drafts").select("id,status,price,snapshot")
      .eq("opportunity_id", id).eq("status", "approved").single();
    assert.ifError(result.error);
    draft = result.data;
    assert(cents(draft.price) > 0);
    assert.equal(Number(draft.snapshot.sheet.profit_pct), reviewedMargin);
    console.log("HORIZON APP PRICE", JSON.stringify({
      sell: Number(draft.price), profit: Number(draft.snapshot.rollup.profit),
      cost: (cents(draft.price) - cents(draft.snapshot.rollup.profit)) / 100,
    }));
  });
  if (!draft) return;
  await check("Populate and independently read back the approved owner XLSX", async () => {
    await page.getByRole("link", { name: "Map owner bid sheet" }).click();
    await page.getByRole("heading", { name: "Owner bid form mapping" }).waitFor();
    const sheetName = "Owner Pricing";
    const labels = { A: "General conditions", B: "Engineering", C: "Civil", D: "Equipment", E: "Mechanical", F: "Electrical", G: "Commissioning", H: "Other commercial" };
    const workbook = XLSX.utils.book_new();
    const tab = XLSX.utils.aoa_to_sheet([
      ["Horizon Solar 35 MWdc - TEST", "USD"],
      ...Object.values(labels).map((label) => [label, 0]),
      ["Alternate civil scope", 0],
    ]);
    XLSX.utils.book_append_sheet(workbook, tab, sheetName);
    const bytes = XLSX.write(workbook, { bookType: "xlsx", type: "buffer" });
    await page.locator('input[accept=".xlsx"]').setInputFiles({
      name: "Horizon_Owner_Pricing_TEST.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: bytes,
    });
    const scopeCodes = await page.locator("[data-scope-code]").evaluateAll(
      (rows) => rows.map(row => row.dataset.scopeCode),
    );
    assert(scopeCodes.length, "No owner allocation rows");
    const buckets = Object.keys(labels);
    const mapping = Object.fromEntries(scopeCodes.map((code) => [code, [{
      sheet: sheetName, cell: "B" + (2 + buckets.indexOf(code[0])), basisPoints: 10_000,
    }]]));
    const splitCode = scopeCodes.find(code => code.startsWith("C-"));
    assert(splitCode, "A civil line is required for a split");
    mapping[splitCode][0].basisPoints = 7500;
    mapping[splitCode].push({ sheet: sheetName, cell: "B10", basisPoints: 2500 });
    const mappingFile = { version: 1, workbookSha256: createHash("sha256").update(bytes).digest("hex"), mapping };
    const loadMapping = (data) => page.locator('input[accept=".json"]').setInputFiles({
      name: "horizon-mapping.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)),
    });
    await loadMapping({ ...mappingFile, workbookSha256: "0".repeat(64) });
    await page.getByRole("alert").getByText("This mapping version belongs to a different workbook.").waitFor();
    await loadMapping(mappingFile);
    await page.getByText("0 scope allocations need review.", { exact: false }).waitFor();
    await page.getByLabel("I reviewed the allocations, target cells and original owner workbook.").check();
    const pendingMapping = page.waitForEvent("download");
    await page.getByRole("button", { name: "Save reviewed mapping" }).click();
    const savedMapping = await pendingMapping;
    assert.deepEqual(JSON.parse(await readFile(await savedMapping.path(), "utf8")), mappingFile);
    await registerTemplate("owner-workbook", "TEST Horizon Owner Workbook");
    await page.getByLabel("I reviewed the allocations, target cells and original owner workbook.").check();
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export populated owner XLSX" }).click();
    const download = await pending;
    const path = "horizon-browser-artifacts/Horizon_Owner_Pricing_TEST.xlsx";
    await download.saveAs(path);
    const exported = XLSX.read(await readFile(path), { type: "buffer" }).Sheets[sheetName];
    assert.equal(exported.A1.v, "Horizon Solar 35 MWdc - TEST");
    const total = buckets.reduce((sum, _, index) => sum + cents(exported["B" + (index + 2)].v), 0);
    assert(cents(exported.B10.v) > 0, "The alternately mapped cell must contain its split share");
    assert.equal(total + cents(exported.B10.v), cents(draft.price));
  });
  await check("Populate and inspect the approved proposal DOCX", async () => {
    await page.goto(proposals.href);
    await page.getByRole("link", { name: "Open printable proposal summary" }).click();
    await page.getByText("Use existing company proposal template", { exact: true }).click();
    const contentTypes = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
    const rels = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
    const template = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>AHC TEST PROPOSAL</w:t></w:r></w:p><w:p><w:r><w:t>{{PROJECT}}</w:t></w:r></w:p><w:p><w:r><w:t>{{PRICE}}</w:t></w:r></w:p><w:p><w:r><w:t>{{SCOPE}}</w:t></w:r></w:p></w:body></w:document>';
    const input = zipSync({ "[Content_Types].xml": strToU8(contentTypes), "_rels/.rels": strToU8(rels), "word/document.xml": strToU8(template) });
    await page.locator('input[accept=".docx"]').setInputFiles({
      name: "Horizon_Proposal_Template_TEST.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from(input),
    });
    await page.getByLabel("Template contains no internal pricing or stale project information.").check();
    await registerTemplate("company-docx", "TEST Horizon Company Proposal");
    await page.getByLabel("Template contains no internal pricing or stale project information.").check();
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: "Populate approved proposal" }).click();
    const download = await pending;
    const path = "horizon-browser-artifacts/Horizon_Proposal_TEST.docx";
    await download.saveAs(path);
    const output = strFromU8(unzipSync(await readFile(path))["word/document.xml"]);
    assert(output.includes(opportunity));
    assert(output.includes("AHC TEST PROPOSAL"));
    assert(/<w:b\s*\/>/.test(output));
    assert(output.includes(new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(draft.price))));
    assert(!output.includes("{{"));
  });
  await check("Record synthetic submission and award, then import buy-side budget and milestone", async () => {
    await page.goto(proposals.href);
    const submission = page.locator("form").filter({ has: page.getByRole("button", { name: "Record actual submission" }) });
    await submission.getByLabel("Submitted date").fill(day());
    await submission.getByLabel("Sent proposal link").fill("https://example.invalid/horizon-test-proposal");
    await submission.locator('input[name="confirm_submitted"]').check();
    assert(await submission.evaluate(form => form.checkValidity()), "Submission inputs must use the application's Eastern business date");
    await submission.getByRole("button", { name: "Record actual submission" }).click();
    const submittedHeading = page.getByText(/^final \/ submitted \/ /i);
    const submissionError = submission.locator('[role=alert]').filter({ hasText: /\S/ });
    await submittedHeading.or(submissionError).first().waitFor();
    if (await submissionError.isVisible()) throw new Error("Proposal submission rejected: " + await submissionError.innerText());
    await submittedHeading.waitFor();
    await page.goto(urls.get("Command center").href);
    const trend = page.getByRole("img", { name: "Submitted and current working price trend" });
    const dots = await trend.locator("circle").all();
    if (dots.length === 2) assert.equal(await dots[0].getAttribute("cy"), await dots[1].getAttribute("cy"), "Equal-cent submitted and working prices must plot at equal height");

    await page.goto(urls.get("Command center").href);
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Record outcome", exact: true }).click();
    const award = page.locator("form").filter({ has: page.locator('select[name="outcome"]') });
    await award.locator('select[name="outcome"]').selectOption("won");
    await award.getByRole("button", { name: "Record outcome", exact: true }).click();
    await page.getByRole("heading", { name: "Won: set up the project?" }).waitFor();
    const submitted = await db.from("bd_proposal_drafts").select("submitted_bid_id").eq("id", draft.id).single();
    assert.ifError(submitted.error);
    assert(submitted.data.submitted_bid_id, "Submission has no recorded bid ID");
    await page.locator('select[name="awarded_bid_id"]').selectOption(submitted.data.submitted_bid_id);
    await page.getByLabel("Contract value", { exact: true }).fill(String(draft.price));

    await page.getByLabel("NTP date", { exact: true }).fill(day(50));
    await page.getByLabel("COD date", { exact: true }).fill(day(365));
    await page.locator('input[name="confirm_award"]').check();
    await page.getByRole("button", { name: "Create project", exact: true }).click();
    const handoff = page.getByRole("heading", { name: "Preconstruction handoff", exact: true });
    const transferError = page.locator("form").filter({ has: page.getByRole("button", { name: "Create project", exact: true }) }).getByRole("alert");
    await handoff.or(transferError).first().waitFor({ timeout: 20000 });
    if (await transferError.isVisible()) throw new Error("Project transfer rejected: " + await transferError.innerText());
    await handoff.waitFor();
    const projectId = new URL(page.url()).pathname.split("/")[2];
    const budget = page.locator("form").filter({ has: page.getByRole("button", { name: "Import reviewed cost baseline" }) });
    const codes = await budget.locator('input[name^="map_"]').all();
    assert(codes.length > 0, "Frozen package has no mapped budget rows");
    for (const [index, code] of codes.entries()) await code.fill("HZN-" + (index + 1));
    await budget.locator('input[name="confirm"]').check();
    await budget.getByRole("button", { name: "Import reviewed cost baseline" }).click();
    await page.getByText(/Budget imported/).waitFor();

    const schedule = page.locator("form").filter({ has: page.getByRole("button", { name: "Import selected milestones" }) });
    await schedule.getByLabel("WBS code").fill("1");
    await schedule.locator('input[name="confirm"]').check();
    await schedule.getByRole("button", { name: "Import selected milestones" }).click();
    await page.getByText(/Selected milestones imported/).waitFor();
    const [project, costs, tasks] = await Promise.all([
      db.from("projects").select("contract_value,dc_capacity_mw").eq("id", projectId).single(),
      db.from("cost_codes").select("estimated_cost").eq("project_id", projectId),
      db.from("schedule_tasks").select("task_name,end_date").eq("project_id", projectId),
    ]);
    assert.ifError(project.error);
    assert.ifError(costs.error);
    assert.ifError(tasks.error);
    assert.equal(cents(project.data.contract_value), cents(draft.price));
    assert.equal(Number(project.data.dc_capacity_mw), 35);
    const totalCost = costs.data.reduce((sum, row) => sum + cents(row.estimated_cost), 0);
    assert.equal(totalCost, cents(Number(draft.snapshot.rollup.sell) - Number(draft.snapshot.rollup.profit)));
    assert(tasks.data.some((task) => task.task_name === "TEST - Mobilization"));
    console.log("HORIZON APP HANDOFF", JSON.stringify({ contract: Number(draft.price), buySide: totalCost / 100, costCodes: costs.data.length, milestones: tasks.data.length }));
    const quoteCard = page.locator("details").filter({ has: page.locator("summary").filter({ hasText: vendorName }) });
    await quoteCard.locator("summary").click();
    const purchaseDraft = quoteCard.locator("form");
    assert.equal(await purchaseDraft.getByLabel("Verified buy-side quote URL").inputValue(), quoteUrl);
    await purchaseDraft.getByLabel("Reviewed scope basis").fill("TEST - verified included civil mobilization.");
    await purchaseDraft.getByLabel("I reviewed the vendor, quoted scope and quoted amounts.").check();
    await purchaseDraft.getByRole("button", { name: "Create procurement draft" }).click();
    const procurementLink = page.getByRole("link", { name: "Open imported procurement draft" });
    await procurementLink.waitFor();
    const purchaseOrder = await db.from("procurement_orders").select("status,signed_at,total_value")
      .eq("project_id",projectId).eq("vendor_name",vendorName).single();
    assert.ifError(purchaseOrder.error);
    assert.equal(purchaseOrder.data.status,"draft");
    assert.equal(purchaseOrder.data.signed_at,null);
    assert.equal(cents(purchaseOrder.data.total_value),7793217);
    await page.screenshot({ path: "horizon-browser-artifacts/construction-handoff.png" });
    awardedProjectId = projectId;
  });
  await check("Save and reopen a field report on the handed-off EPC project", async () => {
    assert(awardedProjectId, "The isolated EPC project was not handed off");
    const subcontractor = await db.from("subcontractors").insert({
      project_id: awardedProjectId, company_name: vendorName, trade: "Civil",
    }).select("id").single();
    assert.ifError(subcontractor.error);
    const fieldReportsUrl = new URL("/projects/" + awardedProjectId + "/field-reports", proposals);
    await page.goto(fieldReportsUrl.href);
    await page.getByRole("link", { name: "New Field Report" }).click();
    await page.getByLabel("Subcontractor filing this report").selectOption(subcontractor.data.id);
    const narrative = "TEST - first field observation after the EPC handoff.";
    await page.getByLabel("Work narrative").fill(narrative);
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.getByText(/Draft saved/).waitFor();
    const report = await db.from("dprs").select("id,status,work_narrative")
      .eq("project_id", awardedProjectId).eq("subcontractor_id", subcontractor.data.id).single();
    assert.ifError(report.error);
    assert.equal(report.data.status, "draft");
    assert.equal(report.data.work_narrative, narrative);
    await page.goto(fieldReportsUrl.href + "/" + report.data.id);
    await page.getByText(narrative, { exact: true }).waitFor();
    await page.screenshot({ path: "horizon-browser-artifacts/construction-field-report.png" });
  });
}
