import "server-only";

import {
  FIRST_FOLLOW_UP_AFTER_BID_DAYS,
  REVISION_LABEL,
  accountStageAfterBid,
  addDays,
  isOpenStage,
  type BdStage,
} from "@/lib/bd";
import type { BdClient } from "@/lib/bd-db";
import { formatCurrency } from "@/lib/format";

/**
 * What happens in BD when a price goes to the client, from Add bid or from the bid
 * sheet's Save as bid revision: the job moves forward, the follow-up clock starts (first
 * touch 7 days after), the client's account stage and next touch move, and the send is
 * logged as a touch. One definition so both paths behave the same.
 */
export async function afterBidSubmitted(
  db: BdClient,
  args: {
    oppId: string;
    opp: { company_id: string; stage: string };
    submittedOn: string;
    revision: string;
    decision: string | null;
    price: number;
    loggedBy: string | null;
  },
) {
  const { oppId, opp, submittedOn, revision, decision, price, loggedBy } = args;
  if (isOpenStage(opp.stage)) {
    const stage: BdStage =
      revision === "bafo" ? "shortlist" : opp.stage === "shortlist" ? "shortlist" : "submitted";
    await db
      .from("bd_opportunities")
      .update({
        stage,
        next_follow_up_date: addDays(submittedOn, FIRST_FOLLOW_UP_AFTER_BID_DAYS),
        ...(decision ? { expected_decision_date: decision } : {}),
      })
      .eq("id", oppId);

    const { data: company } = await db
      .from("bd_companies")
      .select("relationship_stage, next_touch_date")
      .eq("id", opp.company_id)
      .single();
    if (company) {
      const followUp = addDays(submittedOn, FIRST_FOLLOW_UP_AFTER_BID_DAYS);
      await db
        .from("bd_companies")
        .update({
          relationship_stage: accountStageAfterBid(company.relationship_stage),
          next_touch_date: (company.next_touch_date ?? "") < followUp ? followUp : company.next_touch_date,
        })
        .eq("id", opp.company_id);
    }
  }
  // Sending a price is a touch with the client.
  await db.from("bd_activities").insert({
    company_id: opp.company_id,
    opportunity_id: oppId,
    activity_type: "email",
    occurred_on: submittedOn,
    notes: `${REVISION_LABEL[revision as keyof typeof REVISION_LABEL] ?? revision} bid submitted: ${formatCurrency(price)}`,
    logged_by: loggedBy,
  });
}
