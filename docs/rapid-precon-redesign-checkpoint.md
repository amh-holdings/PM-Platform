# Rapid Preconstruction redesign checkpoint — December 21, 2026

## Development scope and current baseline

Decision Log 108 authorizes phases 1–4. Phase 5 remains the separate Phil review gate. Branch starts at main f6e2db4bfb4d78b4c140be8a3aba9c46a01cafb9, matching the READY production deployment dpl_8YGuHcwjJf7xZMCeHuDZgLdgtoCX. Tyre Bridge command center and actual bid-sheet screens were inspected through the signed-in production browser, read-only. No business record, production migration, production deployment, or external submission has been made by this work.

## December 21 feedback matrix

| Item | Work in this checkpoint | Outstanding |
| --- | --- | --- |
| 1 | Package scope history moved into dedicated History workspace | Browser validation |
| 2 | Shared Rapid project navigation and engagement workspace context | EPC entry points and finance/handoff remain existing workflows; consolidate remaining detail actions |
| 3 | Removed rapid dashboard scroll-to service navigation | Browser validation |
| 4 | Proposed scope, commercial fees and executed agreement views; working fee, delivery budget, profit and margin | Full proposal-package generation and multi-scope fee selection |
| 5 | RFP-first navigation, document intake, proposed scope before proposal and contract | Actual lifecycle transition gating needs review |
| 6 | Existing public screening, added BFE fallback and reviewable source passages from uploaded PDF/workbook | Source-backed automatic report population and structured approved fact mapping |
| 7 | Current assessment and color scorecards, private aerial preview; engineering table with filters | Rendered QA and source-based layout generation |
| 8 | Permit table, approved/open counts, template action, current utility readiness | Nationwide authority identification and reviewed permit/utility source integrations |
| 9 | Drawing register with discipline, revision, author, due date, actual status and proposed catalog deliverables | Automatic RFP-specific drawing generation and review/persistence |
| 10 | Tyre Bridge-style compact project sidebar, command center and finance strip | Rendered comparison across desktop/tablet/mobile; executive/technical view and comprehensive interaction QA |

The existing app remains the source of estimating, quote, risk, schedule, fee, financial, handoff and approval controls. No schema change in this checkpoint. Existing RLS and server actions remain in effect.

## Feasibility kit

Reviewed AMH Quick Feasibility runbook, RFP Bid Leveling runbook, Operator Profile, Decision Log 108, Drive kit folder metadata, original Python scripts and extracted Robbins report text. The existing TypeScript adapters and report generator already implement portions of the kit. This change adds nearby BFE layer 16 with layer 14 fallback, explicit datum verification, updated AMH contact and pro forma language. The original Robbins-specific configuration (parcels, offsets, adjacent parcels, rate and incentive assumptions) is intentionally not copied into project records.

Remaining: visually inspect original PDF and verify actual logo match; generalize battery and solar concept layouts; authority, incentive, utility and environmental source selection; exact site facts, report formatting and numeric-source completeness; automatic report drafting and review from approved project basis.

## Validation

- TypeScript check passed before final incremental improvements; rerun on exact final head.
- BD 59/59, RFP 51/51, bid sheet 36/36, preconstruction workflow and cent allocation tests passed.
- Isolated PGlite database regression passed migrations 0107–0162 and tested service fees, quote verification, schedule dependencies, SOV/cash-flow reconciliation, protected proposal and client-safe manifests, role isolation and legacy AHC access.
- Nine public-source adapter fixture tests passed, including FEMA BFE fallback, outage handling and unknown utility capacity.
- All npm test scripts except takeoff passed on the local machine. Takeoff could not begin because the external Sweet Springs test corpus was missing. No production test records were used.
- Existing browser fixture updated to navigate to the changed scope/history/delivery routes. Browser workflow was configured to run on this branch. Local Docker is unavailable. Actual isolated browser QA, responsive evidence, final PDF/proposal visual QA and mock-project review remain outstanding.
- Vercel project currently has production-only public Supabase URL/key and separately scoped old preview URL/key for preconstruction-workspace. Only the existing PM-Platform production Supabase instance is available for this app. Do not connect synthetic write testing to it. An isolated durable database for a functional hosted preview is pending; CI uses disposable Supabase services. No paid infrastructure authorized.

## Release decision

Implementation checkpoint only. Phases 1–4 are incomplete. Do not merge, apply production migrations, or promote. Continue development and verification before requesting Phase 5 acceptance.
