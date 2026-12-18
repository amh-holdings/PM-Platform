# Rapid Precon implementation checkpoint

Baseline: main f09ba6dbf72afe5a7acc2626fcce17296a6bd435 (PR 232). Verified remote main and Vercel READY production deployment dpl_8fZovZY3Cqh1GKaNAZ6Yck9YYWWg match. GitHub open PR search returned no results. Prior Phase 2–8 worktree was clean and left untouched. Integration branch: rapid-precon-integration. No production changes or production fixtures authorized.

| Workstream | Status | Evidence / remaining work |
|---|---|---|
| A Configuration and scope | Partial / migration and typecheck tested | 0130 supports immutable company-validated package versions, optional catalog modules, configurable Rapid Precon engagement and additive reviewed scope history. UI route, scope history, and approval-evidence recording implemented. Independent contractual scopes, structured dependencies, resource budgets, fee-free gate and full conversion/browser acceptance still outstanding. |
| B Feasibility | Partial / isolated DB and PDF page count tested | 0131 adds manual planning assessment revision, evidence snapshot, unknown utility gate and internal interim 3-page PDF. Drive folder lookup returned zero accessible files; approved format, public adapters, aerial/layout imagery, overflow/visual checks and downstream structured takeoff mapping remain outstanding. |
| C Pricing and quantities | Partial / migration and targeted tests | 0132 adds immutable company-use approvals, dated permissions, server-side opportunity benchmark filtering and exact source IDs in historical carry candidates. Existing import and quantity library retained. Mixed quarantine import, applicability as structured fields, vendor coverage, drawings and verified production counts remain outstanding. |
| D Crew estimating | Partial / isolated calculations and candidate publication tested | 0133 company-owned reviewed crew revisions, quantity/unit validation, self-perform/hybrid math, ideal workdays, labor/equipment/material/mobilization/GC, evidence and transactional reviewed candidate publication to the existing bid sheet. Structured role rates, calendar/CPM constraints, field actuals, complete owner breakout and visual acceptance remain outstanding. |
| E Permit and interconnection | Partial / isolated workflow tested | 0134 dedicated utility case plus studies, fees, queue forecasts, requirements and authorization gate on existing permit lifecycle. Documented forecast updates dependency duration. Reusable requirements templates, client-safe case export, revised application metadata and full browser acceptance outstanding. |
| F Engineering, procurement, finance, handoff | Partial / isolated financial and gate tests | 0135 extends drawing stages and preserves fee/EOR/QA gates; adds reviewed SOV/cash scenario with monthly lags and retainage, separate owner construction amount, frozen reviewed/blocked handoff and restricted owner-only JSON manifest. Automatic schedule/SOV synthesis, deposits/actuals, procurement comparison, partner effort, full NTP manifest, browser and export visual tests remain outstanding. |
| G Retainer economics and capacity | Partial / isolated test passed | 0136 extends service fees for AMH-only zero-fee draft, active retainer-based monthly allocations (hours/bids/projects), actual replacement, dated terms and overage approval, renewal and existing cost ledger access. Team availability capacity, more detailed task labor evidence, portfolio client-safe capacity export, amendment UX, browser and pilots remain outstanding. |
| H Integrated acceptance | In progress | Local isolated database fixtures, unit tests, lint and initial build passed. New browser test script covers eight representative partial scenarios and responsive captures; remote isolated workflow pending. Full integrated acceptance, real source data, access/storage tests and final visual review remain outstanding. |

Existing test entry points: scripts/bd/run-preconstruction-db-tests.ts (PGlite disposable fixture); .github/workflows/horizon-isolated-browser.yml (disposable Supabase, auth, Chromium). All new browser and database testing must point at isolated endpoints. Docker/Supabase executables unavailable locally at initial inspection. Never use production environment credentials for fixtures.

Commercial source-data requirements remain open. External-client access is blocked pending company/client-level isolation verification. No paid services or automatic external activity. Resume from this branch and this checklist; do not reset or duplicate prior commits.

Checkpoint A1: advanced the engagement from feasibility to sourcing/permitting using the same site record in PGlite; tested rejection of cross-company module selection, duplicate modules, unauthorized access and immutable reviewed scopes. Existing Phase 2–8 database regression passed. Commands: `npx tsc --noEmit`, `npx tsx scripts/bd/run-preconstruction-db-tests.ts`. No browser test or commercial readiness claim.

Checkpoint A1 implementation commit: 46cf93522f597cbc16a6ae38c85d2c97d17d5c4e.

Checkpoint B1: `npx tsc --noEmit` and `npx tsx scripts/bd/run-preconstruction-db-tests.ts`. The new fixture verified same-engagement source references, duplicate denial, unknown capacity, immutable report revision, unauthorized role denial and three-page PDF parsing. Reviewed report is explicitly interim internal material because approved kit access is unavailable.

Checkpoint B1 implementation commit: 05ddd3b.

Checkpoint C1: `npx tsc --noEmit` and `npx tsx scripts/bd/run-preconstruction-db-tests.ts` passed. AMH benchmark query denied unapproved historical rate, permitted explicit current approval, rejected contradictory ownership and denied unauthorized role. Company-use approval is internal only; full cross-company access audit remains required.

Checkpoint C1 implementation commit: 62d552c.

Checkpoint D1: typecheck, isolated database regression and exact scenario checks passed. Test fixture uses 8,000 modules, 400/crew shift, $4,300 labor and $600 equipment: $98,000 direct cost in 20 crew-days and 10 ideal workdays with two crews. Hybrid, productivity congestion, overtime, GC, quantity mismatch, company mismatch, reviewed publication and idempotent retry also checked.

Checkpoint D1 implementation commit: 455ed95.

Checkpoint E1: typecheck and isolated database tests passed. Standalone commercial/permitting engagement with no engineering or estimating, missing checklist blocked, queue milestone revised downstream date, deposit/study fee summed to cents, unresolved utility study denied authorization and permit approval, authorized completion passed; unauthorized role denied.

Checkpoint E1 implementation commit: 2752ae2.

Checkpoint F1: typecheck and database regression passed. Synthetic owner SOV $10,000, payouts $8,000, retained funds, payment lags, peak negative cash $4,750 and ending $2,000 reconcile exactly. Frozen blocked handoff excluded internal payout values and denied unauthorized access. New design stages inherit commercial and engineering review controls.

Checkpoint F1 implementation commit: 4f4af9b.

Checkpoint G1: typecheck and database regression passed. Two engagements allocate 100 monthly hours, actual replaces planned units, unapproved overage rejected, approved overage and next-period reset recorded, out-of-term and wrong-portfolio denied, renewed amendment retained one fee. Zero-fee AMH draft verified without activation.

Checkpoint G1 implementation commit: dff5943.

Checkpoint H1: fixed discovered crew-candidate default blend and self-perform pending behavior. 0137 makes direct carry explicit, preserves published candidate values and verifies stale quantity, scopes definer functions to private schema. Bid-sheet tests (36) and database tests passed. Added eight browser scenario exercises to isolated Horizon workflow. Browser evidence still pending.

Production baseline read-only Supabase query: reference rates, vendor revisions, assemblies, catalog versions, engagements, service fee revisions, permits and portfolios are all zero. Migration tracker confirms 0107–0129. Examined live constraint names for engagement type, engineering stage and fee purpose/amount to verify additive migration targets. No production data mutation, migration or deployment authorized.
