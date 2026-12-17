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
      }
    });
  }
}
