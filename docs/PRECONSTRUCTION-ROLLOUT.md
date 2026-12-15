# Preconstruction rollout
This branch expands the existing BD/RFP/estimate routes. It does not replace the commercial opportunity stages or existing historical bid records.

## Migration order
Apply migrations 0107 through 0113 in numeric order **in a staging database first**. Do not deploy the updated transfer action before 0108 is available. Verify the migration tracker and current schema first. No production credentials or data are required for code-level checks.

## Acceptance checks
- An unauthorized user cannot open the new routes or call the new write functions. BD users retain their existing rights; RFP intake/import and the project transfer retain the existing full-access restrictions.
- Create a portfolio, attach two same-client opportunities, confirm the open and weighted pipeline do not double-count. A different client's site must fail the database constraint.
- Assign work with a real owner and a due date, block/complete/reopen it, confirm commercial stage and client touch history do not change.
- Confirm a vendor quote in an existing round. Map each priced line or explicitly skip it. Verify imported amounts, source provenance, no carry override, and rejection of repeat imports, unrelated opportunities, and a duplicate manual bidder.
- Freeze a fully priced estimate. Change the live estimate and verify the frozen price and breakdown do not change. Request review, approve with the authorized role, and record a real submission date and link. Verify the recorded bid, cost breakdown, activity and follow-up update commit together. Retry submission and verify no duplicate.
- Attempt to transfer an open opportunity (must fail). Transfer a won opportunity, retry and confirm the same project ID returns. Test in staging only.
- Verify existing project schedule, cost, billing and document routes remain unchanged.

## Remaining scope
Document/RFI/risk/milestone registers, a verified pricing library, an award forecast, a printable client proposal summary, quote revision archives and reviewed handoff imports are now implemented in code. The original Master Bid Sheet data and exact approved reference-rate rules, full owner breakout/presentation template, auto-risk inputs, detailed logic-linked construction schedule, line-level chart-of-accounts mapping, signed subcontracts/PO release, workflow automation and commercialization still require source validation and implementation. The legacy manual submission path is retained for already-sent proposals. No existing production records are automatically overwritten.

## New checks
- Verify the document revision guard, RFI answer validation, risk evidence and milestone completion rules.
- Verify frozen proposal summaries contain only client-facing fields, and check the required owner form separately.
- Record verified reference rates; match state, template code, scale and wage basis, and exclude out-of-window records.
- Test confirmed quote revisions and transactional replacement failure; ensure the previous confirmed price is preserved.
- Inspect the handoff, map cost codes explicitly, verify the imported buy-side budget excludes profit, import selected planned milestones and validate schedule dependencies before baselining. The import refuses existing cost/schedule records.
- Run the isolated PGlite integration test in addition to the TypeScript and unit checks; it uses a minimal fixture, not the live schema. Staging Supabase integration tests remain mandatory.
