# Preconstruction rollout
This branch expands the existing BD/RFP/estimate routes. It does not replace the commercial opportunity stages or existing historical bid records.

## Migration order
Apply migrations 0107_bd_preconstruction_work.sql, 0108_bd_proposal_approval_and_transfer.sql and 0109_bd_quote_estimate_import.sql in sequence **in a staging database first**. Do not deploy the updated transfer action before 0108 is available. Verify the migration tracker and current schema first. No production credentials or data are required for code-level checks.

## Acceptance checks
- An unauthorized user cannot open the new routes or call the new write functions. BD users retain their existing rights; RFP intake/import and the project transfer retain the existing full-access restrictions.
- Create a portfolio, attach two same-client opportunities, confirm the open and weighted pipeline do not double-count. A different client's site must fail the database constraint.
- Assign work with a real owner and a due date, block/complete/reopen it, confirm commercial stage and client touch history do not change.
- Confirm a vendor quote in an existing round. Map each priced line or explicitly skip it. Verify imported amounts, source provenance, no carry override, and rejection of repeat imports, unrelated opportunities, and a duplicate manual bidder.
- Freeze a fully priced estimate. Change the live estimate and verify the frozen price and breakdown do not change. Request review, approve with the authorized role, and record a real submission date and link. Verify the recorded bid, cost breakdown, activity and follow-up update commit together. Retry submission and verify no duplicate.
- Attempt to transfer an open opportunity (must fail). Transfer a won opportunity, retry and confirm the same project ID returns. Test in staging only.
- Verify existing project schedule, cost, billing and document routes remain unchanged.

## Remaining scope
Dedicated document revision, RFI, risk and milestone registers; full construction cost-code and schedule baseline import; master historical rate library and benchmark rules; proposal document generation; automated recurring updates; external product readiness. Historical pricing currently reads confirmed RFP lines, not the entire historic Master Bid Sheet. The legacy manual submission path is retained for already-sent proposals.
