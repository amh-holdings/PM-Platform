import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * The real Sweet Springs RFP package the takeoff is tested against. Run from
 * pm-platform/ it sits beside the repo in AMH Claude/Audit; TAKEOFF_CORPUS
 * overrides that for a checkout somewhere else.
 */
export const CORPUS =
  process.env.TAKEOFF_CORPUS ??
  join(process.cwd(), "..", "Audit/projects/Virginia/Orange/Sweet Springs/client_docs");

if (!existsSync(CORPUS)) {
  console.error(`Takeoff test corpus not found at ${CORPUS}. Set TAKEOFF_CORPUS.`);
  process.exit(1);
}
