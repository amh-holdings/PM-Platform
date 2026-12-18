# Rapid Precon implementation checkpoint

Baseline: main f09ba6dbf72afe5a7acc2626fcce17296a6bd435 (PR 232). Verified remote main and Vercel READY production deployment dpl_8fZovZY3Cqh1GKaNAZ6Yck9YYWWg match. GitHub open PR search returned no results. Prior Phase 2–8 worktree was clean and left untouched. Integration branch: rapid-precon-integration. No production changes or production fixtures authorized.

| Workstream | Status | Evidence / remaining work |
|---|---|---|
| A Configuration and scope | Implemented with remaining gaps / DB and initial browser tested | 0130/0140/0141 support immutable company-validated package versions, optional modules, module dependency graph and work budgets, configurable Rapid engagement, additive scope history and independent scoped base/amendment fees, scoped engineering delivery gate and actual costs. Legacy parent and links retained. Full scope-specific procurement/permit schedules and final acceptance still outstanding. |
| B Feasibility | Implemented with remaining gaps / DB, public adapter fixture, PDF and initial browser tested | 0131/0138 add reviewed manual/public observations, source snapshot, unknown utility, approved navy/gold scorecard format, private reviewed layout image and 3-page PDF. Direct Drive folder listing recovered full kit and Notion runbook; screenshots of all approved pages inspected. Generic automated parcel/layout overlay and downstream takeoff mapping remain outstanding; county sources other than Cook require manual input. |
| C Pricing and quantities | Partial / migration and targeted tests | 0132/0139 add immutable company-use approvals, dated permissions, benchmark filtering and exact source IDs, separate AMH/AHC quantity assembly definitions. Existing import validation and immutable reviewed quantity candidates retained. Production counts rechecked: zero eligible/reference mappings and 581 archived AHC rows. 0142 adds persistent mixed quarantine queue and atomic reviewed publication with company-use approval. Structured applicability, vendor coverage and drawing integration remain outstanding. |
| D Crew estimating | Partial / isolated calculations and candidate publication tested | 0133 company-owned reviewed crew revisions, quantity/unit validation, self-perform/hybrid math, ideal workdays, labor/equipment/material/mobilization/GC, evidence and transactional reviewed candidate publication to the existing bid sheet. Structured role rates, calendar/CPM constraints, field actuals, complete owner breakout and visual acceptance remain outstanding. |
| E Permit and interconnection | Partial / isolated workflow tested | 0134 dedicated utility case plus studies, fees, queue forecasts, requirements and authorization gate on existing permit lifecycle. Documented forecast updates dependency duration. Reusable requirements templates, client-safe case export, revised application metadata and full browser acceptance outstanding. |
| F Engineering, procurement, finance, handoff | Partial / isolated financial and gate tests | 0135 extends drawing stages and preserves fee/EOR/QA gates; adds reviewed SOV/cash scenario with monthly lags and retainage, separate owner construction amount, frozen reviewed/blocked handoff and restricted owner-only JSON manifest. Automatic schedule/SOV synthesis, deposits/actuals, procurement comparison, partner effort, full NTP manifest, browser and export visual tests remain outstanding. |
| G Retainer economics and capacity | Partial / isolated test passed | 0136 extends service fees for AMH-only zero-fee draft, active retainer-based monthly allocations (hours/bids/projects), actual replacement, dated terms and overage approval, renewal and existing cost ledger access. Team availability capacity, more detailed task labor evidence, portfolio client-safe capacity export, amendment UX, browser and pilots remain outstanding. |
| H Integrated acceptance | In progress | First isolated Supabase/auth/storage Chrome run passed 74 browser checks, including eight representative Rapid flows and four responsive checks (SHA 889df21, run 50322932383). Inspected screenshots. Final branch has additional kit-aligned report and storage/company checks requiring a fresh run; full specification gaps remain enumerated. |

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

Checkpoint H1 implementation commit: 889df211e89c29fe97231377d7d3fee64ab937dc. Draft PR #233. First isolated Chrome run 50322932383 passed 74/74; all three jobs passed. Downloaded browser evidence and inspected command center, crew carry, capacity, mobile feasibility, tablet utility and mobile handoff captures. Existing legacy tests in the same browser run passed.

Checkpoint B2/C2: direct Drive folder listing recovered all six kit files. Read Notion feasibility runbook and rendered/inspected three approved reference pages. Added public adapter screening using kit sources, reviewed scorecard/report styling and private layout evidence storage; 0138 migration and disposable storage allow/deny tests passed. Synthetic 40,-75 public smoke returned wetlands, roads, elevation, aerial and soil; FEMA initial outage resolved on retry; OpenStreetMap endpoint rejected request and remains manual/unknown if fallback unavailable. Offline adapter fixture covers eight sources and outage. Generated and visually reviewed synthetic three-page report without client data. 0139 prevents AMH from using AHC quantity assembly and passed exact 66 CY synthetic comparison. Production archived workbook count one with 581 bid rows.

Checkpoint B2/C2 implementation commit: abf75678dbda1194a271d3d7e9da5c5136d86545. Run 50325036311: 73 browser checks passed, all Rapid flows and four responsive checks passed; one restricted-route browser QA harness failure due to passing a URL object to Playwright APIRequestContext. Converted to href strings and retained the restricted PDF/handoff/storage access checks for the next run.

Checkpoint A2/C3: 0140/0141/0142 add dependency-checked package work, scope-specific base fees and amendments, scope review and engineering gates, and persistent mixed rate queue with quarantine and approved atomic publishing. Disposable DB tests passed for cycle rejection, prerequisite review, immutable verified work, two independent active scoped fees, amendment isolated to selected scope, invalid/duplicate row quarantine, exact approved rate amount, company permission and unauthorized role denial.
