import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";

const app = new URL("http://127.0.0.1:3000");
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
  .insert({ name: "TEST - Horizon Synthetic Owner" }).select("id").single();
assert.ifError(companyError);

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await context.route("**/*", async (route) => {
  const host = new URL(route.request().url()).hostname;
  if (["localhost", "127.0.0.1"].includes(host)) await route.continue();
  else await route.abort();
});
const page = await context.newPage();
const report = { passed: 0, failed: 0 };
async function check(name, test) {
  try {
    await test();
    report.passed++;
    console.log("PASS", name);
  } catch (error) {
    report.failed++;
    console.error("FAIL", name, error.message);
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
  await check("Create Horizon Solar 35 MWdc through the opportunity form", async () => {
    await page.getByRole("link", { name: "Opportunities", exact: true }).click();
    await page.getByRole("link", { name: "New opportunity", exact: true }).click();
    await page.getByLabel("Project name").fill(opportunity);
    await page.getByLabel("Client", { exact: true }).selectOption(client.id);
    await page.getByLabel("State", { exact: true }).fill("DE");
    await page.getByLabel("County", { exact: true }).fill("Kent");
    await page.getByLabel("Size (MW DC)").fill("35");
    await page.getByRole("button", { name: "Create opportunity", exact: true }).click();
    await page.getByRole("heading", { name: opportunity, exact: true }).waitFor();
    const { data, error } = await db.from("bd_opportunities")
      .select("name,size_mw_dc").eq("name", opportunity).single();
    assert.ifError(error);
    assert.equal(Number(data.size_mw_dc), 35);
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
    urls.set(link, new URL(await page.getByRole("link", { name: link, exact: true }).first().getAttribute("href"), app));
  }
  await mkdir("horizon-browser-artifacts", { recursive: true });
  for (const [label, width, height] of [
    ["desktop", 1440, 1000], ["laptop", 1280, 800], ["tablet", 768, 1024], ["mobile", 390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    for (const [name, heading] of workspaces) {
      await check(label + " workspace renders: " + name, async () => {
        const response = await page.goto(urls.get(name).href);
        assert(response && response.ok(), "Workspace response must succeed");
        await page.getByRole("heading", { name: heading, exact: true }).first().waitFor();
        if (name === "Command center" || name === "Estimating") {
          await page.screenshot({ path: `horizon-browser-artifacts/${label}-${name.toLowerCase().replaceAll(" ", "-")}.png` });
        }
      });
    }
  }
} finally {
  console.log("HORIZON BROWSER RESULTS", JSON.stringify(report));
  await browser.close();
}
if (report.failed) process.exitCode = 1;
