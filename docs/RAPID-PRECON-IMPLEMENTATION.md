# Rapid Precon implementation checkpoint

Baseline: main f09ba6dbf72afe5a7acc2626fcce17296a6bd435 (PR 232). Verified remote main and Vercel READY production deployment dpl_8fZovZY3Cqh1GKaNAZ6Yck9YYWWg match. GitHub open PR search returned no results. Prior Phase 2–8 worktree was clean and left untouched. Integration branch: rapid-precon-integration. No production changes or production fixtures authorized.

| Workstream | Status | Evidence / remaining work |
|---|---|---|
| A Configuration and scope | Implemented with remaining gaps / DB and initial browser tested | 0130/0140/0141 support immutable company-validated package versions, optional modules, module dependency graph and work budgets, configurable Rapid engagement, additive scope history and independent scoped base/amendment fees, scoped engineering delivery gate and actual costs. Legacy parent and links retained. Full scope-specific procurement/permit schedules and final acceptance still outstanding. |
| B Feasibility | Implemented with remaining gaps / DB, public adapter fixture, PDF and initial browser tested | 0131/0138 add reviewed manual/public observations, source snapshot, unknown utility, approved navy/gold scorecard format, private reviewed layout image and 3-page PDF. Direct Drive folder listing recovered full kit and Notion runbook; screenshots of all approved pages inspected. Generic automated parcel/layout overlay and downstream takeoff mapping remain outstanding; county sources other than Cook require manual input. |
| C Pricing and quantities | Partial / migration and targeted tests | 0132/0139 add immutable company-use approvals, dated permissions, benchmark filtering and exact source IDs, separate AMH/AHC quantity assembly definitions. Existing import validation and immutable reviewed quantity candidates retained. Production counts rechecked: zero eligible/reference mappings and 581 archived AHC rows. 0142 adds persistent mixed quarantine queue and atomic reviewed publication with company-use approval. 0147 company vendor qualification, confirmed quote coverage and Rapid AMH import gate. Structured applicability filtering beyond existing benchmark dimensions and automated drawing mapping remain outstanding. |
| D Crew estimating | Implemented with remaining gaps / DB/browser tested | 0133/0137/0143 company-owned crew revisions, structured role counts and burdened hourly/overtime calculations, hourly/shift equipment, quantity/unit validation, hybrid math, calendar forecast, evidence and immutable published candidates with explicit line carry; reviewed field actuals. Multi-crew CPM dependencies, rental edge cases, automatic schedule-driven GC mapping and complete owner breakout visual validation remain outstanding. |
| E Permit and interconnection | Implemented with remaining gaps / DB/browser tested | 0134/0144 dedicated utility case, studies, fees, queue forecasts, requirement templates, authorization gate and client-safe CSV. Documented forecast updates dependency duration. Revised application parameters, detailed utility milestones tied to engineering/procurement and full acceptance outstanding. |
| F Engineering, procurement, finance, handoff | Implemented with remaining gaps / DB/browser tested | 0135/0145/0148 design stages and commercial/EOR/QA gates, reviewed owner SOV from approved proposal, monthly lag/retainage, deposit credits, partial actual receipts/payouts, frozen manifest JSON/CSV with owner-only fields and readiness. Existing procurement and developer comparison reused. Automatic schedule-to-SOV synthesis, integrated procurement schedule/partner effort, and fully populated construction-ready EPC pilot remain outstanding. |
| G Retainer economics and capacity | Implemented with remaining gaps / DB/browser tested | 0136/0146 zero-fee draft, monthly allocations, actual replacement and human hours, rework/completion, dated terms, overage, renewal, team availability and overhead/actual ledger. Client-safe capacity export, detailed role-level resource/cost allocation and measured pilot outcomes remain outstanding. |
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

Checkpoint A2/C3 implementation commit: cf4ca75dea8f1b288fd31c2b2d195f7d36a8f343; isolated browser run 50326711347 succeeded.

Checkpoint D2–G2/C4/security: 0143 structured crew role/equipment rates, calendar and retained field actuals; 0144 authority templates and utility CSV; 0145 actual cash/deposits and detailed safe manifest; 0146 company team availability, actual human time and overhead; 0147 company vendor/quote reviewed coverage gate; 0148 owner SOV linkage; 0149 restrictive Rapid AMH opportunity, project, estimate/RFP/takeoff child and storage policies. Latest typecheck, lint and disposable database checks passed. Browser flow expanded to cover actual uploads/downloads, vendor qualification, reviewed quote import, structured crew, templates, cash actuals, workload and BD direct access denial with legacy AHC allow. Remote rerun required at new head.

Checkpoint D2–G2/C4 implementation commit: 06135dd76e410e12445fa1bf3eba5a69206d1ec3. Local production build with dummy endpoints, lint, all nine standalone BD suites and 55 of 56 npm regression scripts passed. The currency control convention test identified a plain input on crew field actual cost; switched to the shared MoneyInput, adjusted browser interaction to use the visible label, and reran the currency control scan, all 36 MoneyInput checks, typecheck and whitespace check successfully. Isolated browser and PR build results must be rechecked at the corrected head. No production mutation.

Checkpoint C5: 0150 closes the frozen Rapid AMH proposal evidence gap with reviewer-only, immutable per-priced-line and commercial-basis evidence, blocking approval/submission on incomplete records. The trigger also prevents legacy BD from directly transitioning a restricted Rapid AMH proposal through the existing definer RPC. PGlite validated unauthorized transition, excluded line rejection, missing evidence, authorized review and approval, and frozen review immutability; all existing DB regression cases passed. Added isolated browser approval exercise; full rerun pending. This is documented reviewer verification, requiring real source evidence and reviewer judgment; it does not automatically certify commercial facts.

Checkpoint C5 implementation commit: 9f7da3e9a384f324ea0a4b3ce57f1b792d69a7ee. All 56 npm scripts, nine standalone BD suites, local production build (dummy endpoints) and lint passed at this code revision.

Checkpoint G3: client-safe monthly capacity CSV for the selected company/portfolio, with remaining capacity, outstanding planned units, actual units and per-site totals, no internal rates, names of assigned staff, task notes or evidence links. Verified two sites, actual replacement, 110 used versus 100 allowed, formula-injection protection, private export field exclusions and term boundaries in isolated PGlite. Browser export and cross-company test added; exact head rerun required.
