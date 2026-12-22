# Rapid Preconstruction development checkpoint, December 22, 2026

## Baseline and authorization

- Decision Log 108 authorizes phases 1–4. Phase 5 remains a separate Phil review and release decision.
- GitHub main and Vercel production both observed at `96eacb89c67d176d3dad1ece090cfab3ba5484c7`, production READY. No production writes, migrations, merges or releases performed.
- Read Operator Profile, Decision 108 (including feedback 1–10), Quick Feasibility Study and RFP Bid Leveling runbooks. Observed authenticated Sussex 6 and Tyre Bridge command center and estimating screens without changing records. Retrieved the actual six-file feasibility kit, read three Python scripts and the reference PDF text, and confirmed both AMH logo hashes match existing assets.

## Feedback-to-change matrix

| Feedback | Checkpoint result | Remaining acceptance work |
| --- | --- | --- |
| 1 Landing/history | Dedicated History route, current command center | Browser comparison and regression evidence |
| 2 Disconnected procurement, schedule, finance and handoff | Shared sidebar and identity across active workspaces | More focused internal commercial tabs and integrated data review |
| 3 Scroll-only navigation | Distinct lifecycle routes | Verify each active route and tablet experience |
| 4 Scope and service fees | Separate proposed scope, contract evidence, revision-based hours, costs, profit and margin | Complete contract and scope summary, unverified and scenario states |
| 5 RFP-first lifecycle | Intake before feasibility, scope, pricing, proposal and award | Reviewable immutable site basis implemented for engineering/feasibility packages; downstream automation remains partial. |
| 6 Automated feasibility | Existing public adapters reused; BFE lines plus cross-section fallback; AMH branding/contact and source traceability | Fully automated approved-intake-to-report workflow, complete site/geospatial analysis and visual reference match |
| 7 Feasibility/engineering | Dashboard cards, current scorecard, engineering status summaries and register table | Detailed interaction and responsive QA |
| 8 Permit/utility | Existing verified register and utility workflow retained, linked in workspace | Authority-specific automated identification and checklist preparation, hosting and schedule QA |
| 9 Drawing production | Discipline, drawing ID/title, stage, revision, status, due date and source surfaced | Technology-specific proposed register added for solar, battery and combined projects; source-specific deliverable review and acceptance remain |
| 10 Tyre Bridge reference | Live visual review; collapsible navigation and shared identity implemented | Actual full browser comparison, direct visual review and responsive acceptance |

## Functional matrix

- RFP documents: existing protected takeoff upload and viewer embedded in intake; deterministic review excerpts grouped by field with page/sheet and exact original text. Source review can populate a selectable project-basis field from a retained excerpt. A reviewer edits values, requires source references, and confirms an immutable site intake revision. Current reviewed basis supplies dashboard identity and capacity, highlights differences from opportunity data, and prefills feasibility site coordinates, parcels and capacity. Existing approved opportunity and estimate inputs retain their review controls. Wider downstream synchronization remains open.
- Scope, pricing, approvals: reuse existing milestone, scope, fee, quote and owner-proposal controls; prior approved data and immutable revisions retained. No schema change in this checkpoint.
- Feasibility: nine public-data adapters (BFE retry/fallback included), existing layout and report generation, explicit unknowns. The project-agnostic PDF includes AMH branding and contact. Full runbook-driven GIS and site research automation remain open. Latest authorized layout evidence is displayed via a short-lived private-bucket URL.
- Schedule: reviewed forecast Gantt with critical activities, same source-dependent CPM and approval controls.
- Procurement, permit, interconnection, finance, proposal and handoff: existing routes and backend approval controls preserved; current permit and utility readiness and interactive planned/effective cash-flow chart added. Further interaction and integration work remains.
- QA: TypeScript passed; first full Next.js build passed with non-production placeholders. BD 59, RFP 51 and bid sheet 36 tests passed. Preconstruction unit suite, isolated PGlite database, exact owner allocation, finance, role and security fixtures passed. Existing takeoff test cannot run without the external `TAKEOFF_CORPUS` client-document fixture. 55 of 56 package test commands passed.
- Synthetic BESS three-page report generated with deliberately unknown site/aerial, no actual project details, all three pages rendered and inspected. Five distinct synthetic opportunity/engagement fixtures and lifecycle navigation, viewport overflow and screenshot checks added to the isolated browser suite. Full five-project transactional lifecycle and final feature matrix remain open pending results; existing end-to-end commercial scenario retained with approved proposal PDF capture.

## Isolation and review gate

The existing GitHub isolated-browser workflow is configured for this branch and runs local Supabase on the CI runner. It is not a persistent hosted test database. Supabase inventory shows the production PM-Platform database and two unrelated application projects. No existing isolated hosted PM-Platform database identified; do not point mock writes at production. No additional paid infrastructure authorized. Phil subsequently directed use of the existing PM Platform database for visual preview. Branch-only public URL and anon client settings have been configured, with a fresh preview requested. Synthetic writes continue exclusively in temporary isolated fixtures. A persistent hosted synthetic data set is unavailable under these controls.

**Status: development checkpoint only. Phases 1–4 remain open; production release is not recommended.**

## Authenticated visual QA, December 22

- The preview login returned to the production domain because Supabase lacked a redirect entry. Added the narrow branch callback path `/auth/callback**` on the exact preview host. Existing production site URL and redirect entries retained. Phil authenticated successfully in Chrome.
- Opened and captured all 16 Rapid workspace screens on the authenticated preview of commit 6dadafe. Command center, intake, feasibility, scope, fees, permitting, utility, engineering, procurement/EPC, schedule, finance, proposal, contracted scope, delivery, history and settings rendered. Verified sidebar collapse and no page-wide overflow at 1440, 1024 and 768 px. Confirmed Gantt on retained Sussex pilot schedule. No production records changed.
- Visual findings: project-linked intake previously omitted associated opportunities and showed empty project details; added direct/unique project-linked relationship resolution, project name/capacity fallback and existing project document link. Tablet navigation used excessive space; added default compact disclosure. Corrected proposed service label that implied contracted scope. Retest the changed screens after deployment.
- GitHub head 6dadafe: preconstruction checks run 51051557381 succeeded, isolated QA run 51051548936 commercial fixture and preconstruction regression jobs succeeded. Isolated browser failed during Docker image acquisition from public.ecr.aws with `toomanyrequests: Data limit exceeded`; no synthetic application transactions were reached by that job. A superseding workflow will retry. All five mock lifecycle transactional acceptance remains outstanding.

## End-to-end browser rerun, December 22

- Head a99c872 completed deployment and full preconstruction checks. Authenticated Chrome retest restored Sussex 6 linked opportunity, 4.344 MWdc, DE location and Lead stage; source viewer and proposal approval route work. At 768 px compact navigation disclosure opened and closed. No production write performed.
- Isolated browser run 51053923280 successfully started disposable Supabase and application, then reported 76 pass / 3 fail. All five synthetic project type workspace traversal/screenshots and responsive tests passed. The scoped EPC approval through reviewed schedule and owner handoff passed and generated the proposal PDF. Two test callbacks referenced a proposal variable scoped to a different callback (introduced by the PDF capture change); the downstream cross-client export test failed after one of those callbacks could not create its fixture. Removed the duplicate invalid capture code and retained PDF capture only after successful approved proposal submission. Rerun isolated browser suite on corrected commit. Artifact 17545173750 contains 114 files from the completed run.

## Follow-on implementation and passing regression

- Corrected e350654 isolated browser run 51055690656 passed 79 checks with zero failures; preconstruction and commercial fixture jobs succeeded. Pull-request checks 51055695944 and Vercel e350654 passed. Retrieved artifact 17546421909 and inspected the three-page feasibility report with the generated mapped boundary and the approved one-page EPC proposal ($116,784.76); also rendered and inspected the synthetic owner proposal DOCX ($23,073,849.92).
- Added a source-aware preliminary feasibility draft: current reviewed intake sets technology, capacity, coordinates and sourced facts; only the latest public screening batch matching those coordinates can be selected. Unknown ratings remain explicit. It offers an internal three-page draft PDF and pre-populates review fields without freezing a decision. Explicit review remains required. New browser test captures draft reports for each of the five synthetic technology/engagement types.
- Added live EPC estimate value, gross profit, margin, and incomplete-price indicators from the existing bid sheet pricing and rollup engine, separate from professional fee metrics. Empty readiness counts now identify the applicable preparation step. TypeScript and direct preparation/report generation checks pass. Full new branch regression pending.
- Current, company-specific requirement templates are now matched by the recorded jurisdiction or utility directly in each research-stage application. Users review applicability and populate the existing project checklist or utility requirement register with a single approved action. Expired or mismatched templates are excluded; existing database eligibility and idempotence rules apply. Project-basis jurisdiction and AC/DC values prefill appropriate registration fields, while utility, export and charging authority evidence remains subject to explicit verification. Updated the isolated utility test to exercise the contextual template workflow.

## Professional proposal and authority review

- Professional proposals offer an internal PDF draft from the explicitly approved or active fee revision and its immutable company-specific catalog. The document includes the customer fee, service scope, inclusions, exclusions and deliverables. Project-specific schedule and terms require review; internal labor rates and commercial evidence are excluded. The PDF neither activates the fee nor transmits it. An isolated test prepares and captures the approved retainer proposal.
- Latest authority-template branch checks reached full compilation but failed the React lint rule on an unescaped apostrophe in the confirmation label. Corrected the label and initiated a fresh full build and regression run.

## Successful expanded acceptance, December 22

- Head `1b7378524cee8832169d8fc71d5109490cbd89c9`: preconstruction checks 51126575329 passed; isolated browser QA 51126562620 passed all 79 checks, with successful commercial and database regressions. Vercel preview READY. Local full Next.js production-mode build with non-production settings also passed.
- Chrome verified current dashboard EPC completeness, professional proposal empty state, reviewed authority-template empty state, interconnection and feasibility routes against existing Sussex records. Updated screenshots captured. No production records changed.
- Downloaded browser artifact 17574514937 (120 files), opened and rendered all five three-page preliminary feasibility drafts and the $6,000.00 approved professional service retainer proposal. Reports identify missing sources and do not substitute fabricated coordinates, layout or authority findings. Visual review identified a mid-word line break on the proposal and generic technology label in hybrid reports. Corrected proposal wrapping and made draft technology label reflect the reviewed RFP fact, retaining the existing approved feasibility enum and avoiding an assumed ground-mount configuration. Targeted TypeScript and lint passed. Fresh isolated rerun required.

## Five-project transactional intake and professional commitments

- Head `2d3ced57ba06298d6e8a6c669a641db7e213b3e7` passed preconstruction checks 51129842726 and isolated browser QA 51129830432 with 79 passed, zero failed; commercial fixture, database regression, local build and Vercel preview also succeeded. Production remains on `96eacb89c67d176d3dad1ece090cfab3ba5484c7`.
- Each of the five synthetic projects now uploads a real synthetic RFP spreadsheet through the application, extracts a source excerpt with sheet reference, confirms its reviewed basis, generates a preliminary report, records a feasibility hold decision, freezes a proposed scope and approves a priced professional fee. The professional service mock also creates a fixed-fee proposal and activates a synthetic signed commitment; other cases remain pre-award. The existing separate EPC workflow retains its positive comparison, schedule, approval, and handoff checks.
- The contracted-scope workspace shows active professional fee totals, immutable catalog scope/deliverables/exclusions, linked scope review and commencement date, and signed proposal and deposit evidence from activation events. The prior general scope source is represented separately. Actual authenticated Chrome retest confirmed appropriate empty-state wording for Sussex; the synthetic signed commitment test verified the active evidence link.
- Browser artifact 17577438260 contains 121 files. Visual inspection of all 15 preliminary report pages and both professional proposal PDFs confirms corrected source-based technology labels and line wrapping. Fixed-fee example $1,000.00, retainer example $6,000.00. Synthetic site details remain marked unknown. No production record writes.
- Follow-on proposal coordination reads the current reviewed preconstruction forecast and linked scope delivery start. The PDF identifies the source revision, omits a stale or unavailable forecast, and requires final service-specific date/terms approval. Added isolated five-project linked planning forecast with prerequisite and date checks. Targeted compile and lint pass; complete browser and report QA pending.
