/**
 * Takeoff: parsing, classification, dedupe and measurement against the real
 * Sweet Springs RFP package. Moved from the estimating app 2026-12-10.
 *
 * Run: npx tsx scripts/takeoff/run-tests.ts
 */
import { run } from "./mini-test";

async function main() {
  await import("./classify.test");
  await import("./shapefile.test");
  await import("./sweet-springs.test");
  await import("./reimport.test");
  await import("./bid-sheet.test");
  await import("./dxf.test");
  await import("./size.test");
  await import("./printed.test");
  await import("./pdf-vector.test");
  process.exit((await run()) ? 0 : 1);
}

main();
