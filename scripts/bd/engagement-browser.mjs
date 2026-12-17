import assert from "node:assert/strict";

export async function exerciseEngagementBrowser({ page, db, app, client, check }) {
  const examples = [
    ["epc", "EPC construction", ["RFP and estimating", "Construction handoff", "Engineering", "Permitting", "Delivery reporting"]],
    ["preconstruction", "Complete preconstruction", ["RFP and estimating", "Feasibility", "Engineering", "Permitting", "Delivery reporting"]],
    ["engineering_permitting", "Engineering and permitting", ["Engineering", "Permitting"]],
    ["rfp_estimating", "RFP and estimating services", ["RFP and estimating"]],
    ["owner_representation", "Owner's representation", ["Owner oversight", "Delivery reporting"]],
    ["engineering_support", "Engineering production support", ["Drawing production"]],
  ];
  let productionHref;
  for (const [kind, label, services] of examples) {
    await check("Configured engagement uses only relevant services: " + label, async () => {
      const title = "TEST - " + label;
      const { data: parent, error } = await db.from("bd_opportunities")
        .insert({ name: title, company_id: client.id, stage: "lead",
          next_follow_up_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10) }).select("id").single();
      assert.ifError(error);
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

      if (kind === "engineering_support") {
        await page.locator("summary").filter({ hasText: "Verify scope and delivery authority" }).click();
        const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Save milestone" }) });
        await form.getByLabel("Status", { exact: true }).selectOption("verified");
        await form.getByRole("button", { name: "Save milestone" }).click();
        await form.getByRole("alert").getByText(/cite the source/).waitFor();
        await form.getByLabel("Responsible party").fill("TEST - Reviewer");
        await form.getByLabel("Evidence URL").fill("https://example.invalid/verified-sow");
        await form.getByRole("button", { name: "Save milestone" }).click();
        await page.getByText("1 of 2 milestones verified").waitFor();
        await page.screenshot({ path: "horizon-browser-artifacts/engagement-production-support.png" });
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

}
