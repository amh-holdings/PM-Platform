import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { createClient } from "@/lib/supabase/server";
import {
  ACTIVITY_LABEL,
  COST_CATEGORIES,
  COST_CATEGORY_LABEL,
  EQUIPMENT_LABEL,
  FOLLOW_UP_DAYS,
  LOSS_REASONS,
  LOSS_REASON_LABEL,
  REVISION_LABEL,
  STAGE_LABEL,
  addDays,
  dollarsPerWatt,
  dueText,
  formatCompactUsd,
  formatPerWatt,
  isOpenStage,
  latestBidByOpp,
  opportunityValue,
  pipeline,
  probabilityOf,
  rollUpCostLines,
  todayIso,
  type BdStage,
  type DueTone,
  type LossReason,
} from "@/lib/bd";
import { bdClient, loadBdOwners, loadBdPeople, ownerLabel } from "@/lib/bd-db";
import { oppLite } from "@/lib/bd-load";
import { priceLines, perWatt, rollup, type Carry } from "@/lib/bid-sheet";
import { bidSheetClient, loadBidSheet } from "@/lib/bid-sheet-db";
import { takeoffClient } from "@/lib/takeoff-db";
import { formatCurrency, formatDate } from "@/lib/format";
import { can, canWith } from "@/lib/roles";
import { rfpClient } from "@/lib/rfp-db";
import { getEffectiveRole } from "@/lib/roles-server";
import { cn } from "@/lib/utils";
import {
  addBid,
  deleteBid,
  deleteOpportunity,
  logActivity,
  recordOutcome,
  updateBid,
  updateBreakdown,
  updateLossDetails,
  updateOpportunity,
} from "../../actions";
import { ActionForm } from "../../_components/action-form";
import { BidFields } from "../../_components/bid-fields";
import { Card, Empty, Field, Select, StagePill, TextArea, TextLink, tdClass, thClass } from "../../_components/fields";
import { LogTouchFields } from "../../_components/log-touch-fields";
import { OpportunityFields } from "../../_components/opportunity-fields";
import {
  DeleteConfirm,
  MoreMenu,
  OutcomeFields,
  PanelButton,
  PanelProvider,
  type PanelKey,
} from "../../_components/opportunity-panels";
import { PriceBreakdown } from "../../_components/price-breakdown";

// Read first, act second (2026-12-15). Header with the actions, where the job
// is in the process, what happens next, the four numbers, then the work: bid
// prep, price, activity. Every form opens in a side panel when asked for.

const TRACK: { key: string; label: string }[] = [
  { key: "lead", label: STAGE_LABEL.lead },
  { key: "bidding", label: STAGE_LABEL.bidding },
  { key: "submitted", label: STAGE_LABEL.submitted },
  { key: "shortlist", label: STAGE_LABEL.shortlist },
  { key: "decision", label: "Decision" },
];

export default async function OpportunityPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { editBid?: string; editBreakdown?: string };
}) {
  const supabase = createClient();
  const db = bdClient(supabase);
  const { data: opp } = await db.from("bd_opportunities").select("*").eq("id", params.id).maybeSingle();
  if (!opp) notFound();

  const [companies, contacts, bids, activities, people, owners, { effective, grants }] = await Promise.all([
    db.from("bd_companies").select("*").order("name"),
    db.from("bd_contacts").select("*").order("name"),
    db.from("bd_bids").select("*").eq("opportunity_id", opp.id).order("submitted_on", { ascending: false }),
    db
      .from("bd_activities")
      .select("*")
      .eq("opportunity_id", opp.id)
      .order("occurred_on", { ascending: false })
      .order("created_at", { ascending: false }),
    loadBdPeople(supabase),
    loadBdOwners(supabase),
    getEffectiveRole(),
  ]);
  // Errors (e.g. 0096 not applied yet) leave the row showing its empty state.
  const takeoff = await takeoffClient(supabase)
    .from("takeoff_items")
    .select("id")
    .eq("opportunity_id", opp.id)
    .eq("is_pay_item", true);
  const takeoffCount = takeoff.data?.length ?? 0;
  // Bid sheet summary (0099). Missing table or no sheet: the row offers to start one.
  const bs = await loadBidSheet(bidSheetClient(supabase), opp.id);
  let bidSheet: { sell: number; perW: number | null; missing: number } | null = null;
  if (bs.sheet) {
    const entries = new Map(bs.bids.map((b) => [`${b.line_id}:${b.bidder_id}`, b]));
    const priced = priceLines(bs.lines, bs.bidders, (lineId, bidderId) => entries.get(`${lineId}:${bidderId}`), bs.sheet.default_carry as Carry);
    const r = rollup(bs.sheet, bs.gc, bs.lines.map((l) => ({ section: l.section, price: priced.get(l.id)! })));
    bidSheet = { sell: r.sell, perW: perWatt(r.sell, opp.size_mw_dc == null ? null : Number(opp.size_mw_dc)), missing: r.missing };
  }

  const company = (companies.data ?? []).find((c) => c.id === opp.company_id);
  const companyContacts = (contacts.data ?? []).filter((c) => c.company_id === opp.company_id);
  const contact = (contacts.data ?? []).find((c) => c.id === opp.contact_id) ?? null;
  const contactName = new Map((contacts.data ?? []).map((c) => [c.id, c.name]));
  const personName = new Map(people.map((p) => [p.id, p.name]));
  const ownerName = new Map(owners.map((o) => [o.id, o.name]));
  const bidRows = (bids.data ?? []).map((b) => ({ ...b, price: Number(b.price) }));
  const latestMap = latestBidByOpp(bidRows);
  const latest = latestMap.get(opp.id);
  const lite = oppLite(opp);
  const open = isOpenStage(opp.stage);
  const stageLabel = STAGE_LABEL[opp.stage as BdStage] ?? opp.stage;
  const lastTouch = activities.data?.[0]?.occurred_on ?? null;
  const { data: costLines } = latest
    ? await db.from("bd_bid_cost_lines").select("*").eq("bid_id", latest.id).order("source_row")
    : { data: null };
  const today = todayIso();
  const canTransfer = can(effective, "transferBdToProject");
  const canRunRfp = canWith(effective, grants, "runRfp");
  const roundResult = canRunRfp ? await rfpClient(supabase).from("rfp_rounds").select("id, label, due_date, status").eq("opportunity_id", opp.id).order("due_date") : null;
  const rounds = roundResult?.data ?? [];
  const breakdown = rollUpCostLines(costLines ?? []);
  const breakdownMatchesPrice = !!latest && Math.round(breakdown.total) === Math.round(latest.price);
  // Before 0104 the column is absent; read it as blank.
  const nextStep = opp.next_step ?? null;
  const mwh = opp.size_mwh == null ? null : Number(opp.size_mwh);
  const value = opportunityValue(lite, latest);
  // Same math as the Pipeline page's weighted total, for this one job.
  const weighted = pipeline([lite], latestMap).weighted;

  // ---- the panels: nothing is open when the page loads ----
  const panels: Partial<Record<PanelKey, { title: string; body: React.ReactNode }>> = {
    edit: {
      title: open ? "Edit details" : "Edit details / reopen",
      body: (
        <>
          {!open && (
            <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
              Saving here reopens the job and clears the recorded outcome.
            </p>
          )}
          <ActionForm action={updateOpportunity.bind(null, opp.id)} submitLabel="Save">
            <OpportunityFields
              companies={companies.data ?? []}
              contacts={contacts.data ?? []}
              owners={owners}
              opp={opp}
              panel
            />
          </ActionForm>
        </>
      ),
    },
    delete: {
      title: "Delete job",
      body: <DeleteConfirm action={deleteOpportunity.bind(null, opp.id)} name={opp.name} bidCount={bidRows.length} />,
    },
  };
  if (open) {
    if (company) {
      panels.log = {
        title: "Log touch",
        body: (
          <ActionForm action={logActivity} submitLabel="Log touch">
            <LogTouchFields
              companyId={company.id}
              opportunityId={opp.id}
              contacts={companyContacts}
              suggestedNext={addDays(today, FOLLOW_UP_DAYS[opp.stage as BdStage] || 7)}
              jobNextStep={nextStep}
              panel
            />
          </ActionForm>
        ),
      };
    }
    panels.bid = {
      title: "Record submitted proposal",
      body: (
        <>
          <p className="mb-4 text-sm text-muted-foreground">
            Only record a proposal after it has actually been sent. This moves the job to Submitted (Shortlist for a BAFO) and sets the next follow-up 7 days after the
            submit date.
          </p>
          <ActionForm action={addBid.bind(null, opp.id)} submitLabel="Record submission">
            <BidFields
              idPrefix="add"
              revisionType={bidRows.length ? "bafo" : "final"}
              submittedOn={today}
              equipmentBasis={latest?.equipment_basis ?? "epc_furnished"}
              panel
            >
              <Field label="Expected decision" htmlFor="bid_expected_decision" hint="Best guess is fine. Optional on an indicative.">
                <Input
                  id="bid_expected_decision"
                  name="expected_decision_date"
                  type="date"
                  defaultValue={opp.expected_decision_date ?? ""}
                />
              </Field>
            </BidFields>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm_submitted" required className="mt-1"/> I confirm this proposal was actually sent to the client.</label>
          </ActionForm>
        </>
      ),
    };
    panels.outcome = {
      title: "Record outcome",
      body: (
        <ActionForm action={recordOutcome.bind(null, opp.id)} submitLabel="Record outcome">
          <OutcomeFields />
        </ActionForm>
      ),
    };
  }

  // ---- the four numbers ----
  const sizeBox = (
    <NumberBox
      label="Size"
      value={lite.size_mw_dc ? `${fmtNum(lite.size_mw_dc)} MW DC` : "Not set"}
      sub={mwh ? `${fmtNum(mwh)} MWh storage` : undefined}
    />
  );
  const dateIsDecision = opp.stage === "submitted" || opp.stage === "shortlist";
  const keyDate = dateIsDecision ? opp.expected_decision_date : opp.bid_due_date;
  const keyDue = keyDate ? dueText(keyDate, today, "in") : null;
  const valueSub = (price: number) => {
    const w = dollarsPerWatt(price, lite.size_mw_dc);
    return w === null ? "$/W needs a size" : `${formatPerWatt(w)} DC`;
  };

  return (
    <PanelProvider panels={panels}>
      <div className="space-y-5">
        {/* ---- 1. header ---- */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold">{opp.name}</h1>
              <StagePill stage={opp.stage} label={stageLabel} />
            </div>
            <p className="text-sm text-muted-foreground">
              {company ? <TextLink href={`/bd/clients/${company.id}`}>{company.name}</TextLink> : "No client"}
              {[opp.county, opp.state].filter(Boolean).length > 0 && (
                <span className="ml-2">{[opp.county, opp.state].filter(Boolean).join(", ")}</span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {open && (
              <>
                <PanelButton panel="log">Log touch</PanelButton>
                <PanelButton panel="bid" variant="outline">
                  Add bid
                </PanelButton>
              </>
            )}
            {opp.stage === "won" &&
              (opp.project_id ? (
                canTransfer ? (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/projects/${opp.project_id}`}>Open project</Link>
                  </Button>
                ) : (
                  <span className="text-sm text-muted-foreground">Transferred to a project</span>
                )
              ) : canTransfer ? (
                <Button asChild size="sm">
                  <Link href={`/bd/opportunities/${opp.id}/transfer`}>Transfer to project</Link>
                </Button>
              ) : (
                <span className="text-sm text-muted-foreground">Waiting on Phil to set up the project</span>
              ))}
            <MoreMenu
              items={
                open
                  ? [
                      { panel: "edit", label: "Edit details" },
                      { panel: "outcome", label: "Record outcome" },
                      { panel: "delete", label: "Delete", destructive: true },
                    ]
                  : [
                      { panel: "edit", label: "Edit details / reopen" },
                      { panel: "delete", label: "Delete", destructive: true },
                    ]
              }
            />
          </div>
        </div>

        {open && (
          <>
            {/* ---- 2. stage tracker ---- */}
            <StageTracker stage={opp.stage} />

            {/* ---- 3. next step ---- */}
            <NextStepBar step={nextStep} followUp={opp.next_follow_up_date} today={today} />
          </>
        )}

        {/* ---- 4. the numbers ---- */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {open ? (
            <>
              {latest ? (
                <NumberBox label="Latest bid" value={formatCompactUsd(latest.price)} sub={valueSub(latest.price)} />
              ) : lite.est_value !== null ? (
                <NumberBox label="Estimated value" value={formatCompactUsd(lite.est_value)} sub="No bid yet" />
              ) : (
                <NumberBox label="Value" value="Not set" sub="No bid yet" muted />
              )}
              {sizeBox}
              <NumberBox
                label={dateIsDecision ? "Expected decision" : "Bid due"}
                value={keyDate ? formatDate(keyDate) : "Not set"}
                sub={keyDue?.text}
                tone={keyDue?.tone}
                muted={!keyDate}
              />
              <NumberBox
                label="Win probability"
                value={`${probabilityOf(lite)}%`}
                sub={value === null ? "No value to weight" : `${formatCompactUsd(weighted)} weighted`}
              />
            </>
          ) : (
            <>
              {latest ? (
                <NumberBox label="Final bid" value={formatCompactUsd(latest.price)} sub={valueSub(latest.price)} />
              ) : (
                <NumberBox label="Final bid" value="None" sub="No bid on file" muted />
              )}
              {sizeBox}
              <NumberBox label="Decided" value={opp.outcome_date ? formatDate(opp.outcome_date) : "Not set"} muted={!opp.outcome_date} />
              <NumberBox label="Last touch" value={lastTouch ? formatDate(lastTouch) : "None"} muted={!lastTouch} />
            </>
          )}
        </div>

        <nav aria-label="Opportunity workspace" className="flex flex-wrap gap-2 rounded-lg border bg-card p-3 text-sm">
          <TextLink href={`/bd/opportunities/${opp.id}/work`}>Work plan &amp; portfolio</TextLink>
          {(["document","rfi","risk","milestone","assumption","exclusion"] as const).map((kind,i)=><Fragment key={kind}><span aria-hidden="true" className="text-muted-foreground">/</span><TextLink href={`/bd/opportunities/${opp.id}/registers?kind=${kind}`}>{["Documents","RFIs","Risks","Schedule","Assumptions","Exclusions"][i]}</TextLink></Fragment>)}
          <span aria-hidden="true" className="text-muted-foreground">/</span>
          <TextLink href={`/bd/opportunities/${opp.id}/proposals`}>Proposal approvals</TextLink>
          <span aria-hidden="true" className="text-muted-foreground">/</span>
          <TextLink href="#bids">Submitted proposals</TextLink>
          <span aria-hidden="true" className="text-muted-foreground">/</span>
          <TextLink href={`/bd/opportunities/${opp.id}/takeoff`}>Takeoff</TextLink>
          <span aria-hidden="true" className="text-muted-foreground">/</span>
          <TextLink href={`/bd/opportunities/${opp.id}/bid-sheet`}>Estimate</TextLink>
          {canRunRfp && <><span aria-hidden="true" className="text-muted-foreground">/</span><TextLink href={`#rfp-rounds`}>RFPs &amp; RFQs</TextLink><span aria-hidden="true" className="text-muted-foreground">/</span><TextLink href={`/bd/quotes?opportunity=${opp.id}`}>Bids &amp; quotes</TextLink><span aria-hidden="true" className="text-muted-foreground">/</span><TextLink href={`/bd/opportunities/${opp.id}/quote-import`}>Import quote</TextLink></>}
          <span aria-hidden="true" className="text-muted-foreground">/</span>
          <TextLink href="#activity">Communications</TextLink>
          <span aria-hidden="true" className="text-muted-foreground">/</span>
          <TextLink href="#details">Details</TextLink>
        </nav>
        {/* ---- 5. the work, and the details ---- */}
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="min-w-0 space-y-5 lg:col-span-2">
            {!open && (
              <Card id="outcome" title="Outcome">
                <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                  <Item label="Result" value={stageLabel} />
                  <Item label="Decided" value={opp.outcome_date ? formatDate(opp.outcome_date) : "Not set"} />
                  {opp.stage === "lost" && (
                    <>
                      <Item
                        label="Loss reason"
                        value={LOSS_REASON_LABEL[opp.loss_reason as LossReason] ?? opp.loss_reason ?? "Not set"}
                      />
                      <Item label="Who won" value={opp.winner ?? "Not set"} />
                      <Item label="Winning price" value={opp.winning_price !== null ? formatCurrency(Number(opp.winning_price)) : "Not set"} />
                      {opp.winning_price !== null && latest && (
                        <Item
                          label="Our bid vs winner"
                          value={`${(((latest.price - Number(opp.winning_price)) / Number(opp.winning_price)) * 100).toFixed(1)}%`}
                        />
                      )}
                    </>
                  )}
                  {opp.outcome_notes && <Item label="Notes" value={opp.outcome_notes} wide />}
                </dl>
                {opp.stage === "lost" && (
                  <details className="mt-4 border-t pt-3" open={!opp.winner}>
                    <summary className="cursor-pointer text-sm font-medium">
                      {opp.winner ? "Edit loss details" : "Add who won and their price"}
                    </summary>
                    <ActionForm action={updateLossDetails.bind(null, opp.id)} submitLabel="Save loss details" className="mt-3 space-y-4">
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        <Field label="Loss reason" htmlFor="ld_loss_reason" required>
                          <Select
                            id="ld_loss_reason"
                            name="loss_reason"
                            required
                            defaultValue={opp.loss_reason ?? "unknown"}
                            options={LOSS_REASONS.map((r) => ({ value: r, label: LOSS_REASON_LABEL[r] }))}
                          />
                        </Field>
                        <Field label="Who won" htmlFor="ld_winner">
                          <Input id="ld_winner" name="winner" defaultValue={opp.winner ?? ""} />
                        </Field>
                        <Field label="Winning price" htmlFor="ld_winning_price">
                          <MoneyInput
                            id="ld_winning_price"
                            name="winning_price"
                            defaultValue={opp.winning_price !== null ? String(opp.winning_price) : ""}
                          />
                        </Field>
                        <Field label="Notes" htmlFor="ld_outcome_notes" className="sm:col-span-2 lg:col-span-3">
                          <TextArea id="ld_outcome_notes" name="outcome_notes" rows={2} defaultValue={opp.outcome_notes ?? ""} />
                        </Field>
                      </div>
                    </ActionForm>
                  </details>
                )}
              </Card>
            )}

            {canRunRfp && <Card id="rfp-rounds" title="RFPs & RFQs" action={<TextLink href={`/rfp?opportunity=${opp.id}`}>Manage rounds</TextLink>}>
              {roundResult?.error ? <Empty>Could not load bid rounds. Open the RFP workspace to check.</Empty> : rounds.length ? (
                <div className="divide-y rounded-md border">{rounds.map((r) => <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"><TextLink href={`/rfp/${r.id}`}>{r.label}</TextLink><span className="text-muted-foreground">{r.status} {r.due_date ? ` / Due ${formatDate(r.due_date)}` : ""}</span></div>)}</div>
              ) : <Empty>No rounds for this opportunity yet.</Empty>}
            </Card>}
            <Card id="bids" title="Bid prep & submitted proposals">
              <div className="divide-y rounded-md border">
                <PrepRow
                  label="Takeoff"
                  status={takeoffCount ? `${takeoffCount} ${takeoffCount === 1 ? "quantity" : "quantities"}` : "No site files"}
                  empty={!takeoffCount}
                  action={<TextLink href={`/bd/opportunities/${opp.id}/takeoff`}>{takeoffCount ? "Open" : "Add files"}</TextLink>}
                />
                <PrepRow
                  label="Bid sheet"
                  status={
                    bidSheet ? (
                      <span className="flex flex-wrap gap-x-3 gap-y-0.5">
                        <span className="font-medium tabular-nums">{formatWholeUsd(bidSheet.sell)}</span>
                        <span className="tabular-nums">{bidSheet.perW == null ? "$/W needs a size" : `$${bidSheet.perW.toFixed(3)}/W`}</span>
                        {bidSheet.missing > 0 && (
                          <span className="text-amber-800 dark:text-amber-200">
                            {bidSheet.missing} line{bidSheet.missing === 1 ? "" : "s"} missing a price
                          </span>
                        )}
                      </span>
                    ) : (
                      "Not started"
                    )
                  }
                  empty={!bidSheet}
                  action={<TextLink href={`/bd/opportunities/${opp.id}/bid-sheet`}>{bidSheet ? "Open" : "Start"}</TextLink>}
                />
                <PrepRow
                  label="Submitted proposals"
                  status={
                    latest
                      ? `${bidRows.length} on file, latest ${formatCompactUsd(latest.price)} on ${formatDate(latest.submitted_on)}`
                      : "None submitted"
                  }
                  empty={!latest}
                  action={open ? <PanelButton panel="bid" link>Add bid</PanelButton> : null}
                />
              </div>

              {bidRows.length > 0 && (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className={thClass}>Revision</th>
                        <th className={thClass}>Submitted</th>
                        <th className={cn(thClass, "text-right")}>Price</th>
                        <th className={cn(thClass, "text-right")}>$/W</th>
                        <th className={cn(thClass, "text-right")}>Margin</th>
                        <th className={thClass}>Equipment</th>
                        <th className={thClass}>Exclusions / notes</th>
                        <th className={thClass} />
                      </tr>
                    </thead>
                    <tbody>
                      {bidRows.map((b) => (
                        <Fragment key={b.id}>
                          <tr className="border-b last:border-0">
                            <td className={tdClass}>
                              {REVISION_LABEL[b.revision_type as keyof typeof REVISION_LABEL] ?? b.revision_type}
                              {b.id === latest?.id && bidRows.length > 1 && (
                                <span className="ml-1 text-xs text-muted-foreground">(of record)</span>
                              )}
                            </td>
                            <td className={cn(tdClass, "whitespace-nowrap")}>{formatDate(b.submitted_on)}</td>
                            <td className={cn(tdClass, "text-right tabular-nums")}>{formatCurrency(b.price)}</td>
                            <td className={cn(tdClass, "text-right tabular-nums")}>
                              {formatPerWatt(dollarsPerWatt(b.price, lite.size_mw_dc))}
                            </td>
                            <td className={cn(tdClass, "text-right tabular-nums")}>
                              {b.margin_pct !== null ? `${Number(b.margin_pct)}%` : "-"}
                            </td>
                            <td className={tdClass}>
                              {EQUIPMENT_LABEL[b.equipment_basis as keyof typeof EQUIPMENT_LABEL] ?? b.equipment_basis}
                            </td>
                            <td className={cn(tdClass, "min-w-40 max-w-xs text-muted-foreground [overflow-wrap:anywhere]")}>
                              {[b.exclusions, b.notes].filter(Boolean).join(" - ") || "-"}
                              {b.proposal_url && (
                                <>
                                  {" "}
                                  <a href={b.proposal_url} target="_blank" rel="noreferrer" className="underline">
                                    Proposal
                                  </a>
                                </>
                              )}
                            </td>
                            <td className={cn(tdClass, "text-right")}>
                              <div className="flex justify-end gap-3">
                                <Link
                                  href={`/bd/opportunities/${opp.id}?editBid=${b.id}#bids`}
                                  scroll={false}
                                  className="text-xs text-muted-foreground hover:text-foreground"
                                >
                                  Edit
                                </Link>
                                <form action={deleteBid.bind(null, b.id, opp.id)}>
                                  <button type="submit" className="text-xs text-muted-foreground hover:text-destructive">
                                    Remove
                                  </button>
                                </form>
                              </div>
                            </td>
                          </tr>
                          {searchParams.editBid === b.id && (
                            <tr className="border-b last:border-0">
                              <td colSpan={8} className="bg-muted/30 p-4">
                                <p className="mb-3 text-xs text-muted-foreground">
                                  Corrects this bid in place. Stage, follow-up and history stay as they are. If the
                                  client got a new price, add a revision instead so this one stays on record.
                                </p>
                                <ActionForm action={updateBid.bind(null, b.id, opp.id)} submitLabel="Save bid">
                                  <BidFields
                                    idPrefix={`edit_${b.id}`}
                                    revisionType={b.revision_type}
                                    submittedOn={b.submitted_on}
                                    price={b.price}
                                    marginPct={b.margin_pct === null ? null : Number(b.margin_pct)}
                                    equipmentBasis={b.equipment_basis}
                                    proposalUrl={b.proposal_url}
                                    exclusions={b.exclusions}
                                    notes={b.notes}
                                  />
                                </ActionForm>
                                <Link
                                  href={`/bd/opportunities/${opp.id}#bids`}
                                  scroll={false}
                                  className="text-xs text-muted-foreground hover:text-foreground"
                                >
                                  Cancel
                                </Link>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            {latest && (
              <Card
                id="breakdown"
                title="Price breakdown"
                action={
                  searchParams.editBreakdown ? undefined : (
                    <Link
                      href={`/bd/opportunities/${opp.id}?editBreakdown=1#breakdown`}
                      scroll={false}
                      className="text-xs text-muted-foreground hover:text-foreground"
                    >
                      Edit
                    </Link>
                  )
                }
              >
                <p className="mb-3 text-xs text-muted-foreground">
                  From the latest bid. Sell prices, not what the work cost.
                </p>
                {!!costLines?.length && !breakdownMatchesPrice && (
                  <p className="mb-3 text-xs text-destructive">
                    This breakdown totals {formatCurrency(breakdown.total)}. The bid price on file is{" "}
                    {formatCurrency(latest.price)}.
                  </p>
                )}
                {searchParams.editBreakdown ? (
                  <>
                    <ActionForm action={updateBreakdown.bind(null, latest.id, opp.id)} submitLabel="Save breakdown">
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {COST_CATEGORIES.map((c) => (
                          <Field key={c} label={COST_CATEGORY_LABEL[c]} htmlFor={`cat_${c}`}>
                            <MoneyInput id={`cat_${c}`} name={`cat_${c}`} defaultValue={breakdown.byCategory[c]} />
                          </Field>
                        ))}
                      </div>
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" name="sync_price" defaultChecked={breakdownMatchesPrice || !costLines?.length} />
                        Set the bid price to the new total
                      </label>
                    </ActionForm>
                    <Link
                      href={`/bd/opportunities/${opp.id}#breakdown`}
                      scroll={false}
                      className="text-xs text-muted-foreground hover:text-foreground"
                    >
                      Cancel
                    </Link>
                  </>
                ) : costLines?.length ? (
                  <PriceBreakdown lines={costLines} size={lite.size_mw_dc} />
                ) : (
                  <Empty>No breakdown on this bid yet.</Empty>
                )}
              </Card>
            )}

            <Card id="activity" title={`Communications (${activities.data?.length ?? 0})`}>
              {activities.data?.length ? (
                <ul className="space-y-3 text-sm">
                  {activities.data.map((a) => (
                    <li key={a.id} className="flex gap-3 border-b pb-3 last:border-0 last:pb-0">
                      <span className="w-24 shrink-0 text-muted-foreground">{formatDate(a.occurred_on)}</span>
                      <div className="min-w-0">
                        <span className="font-medium">
                          {ACTIVITY_LABEL[a.activity_type as keyof typeof ACTIVITY_LABEL] ?? a.activity_type}
                        </span>
                        {a.contact_id && <span className="text-muted-foreground"> with {contactName.get(a.contact_id)}</span>}
                        {a.logged_by && <span className="text-muted-foreground"> - {personName.get(a.logged_by) ?? ""}</span>}
                        {a.notes && <p className="mt-0.5 whitespace-pre-wrap">{a.notes}</p>}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>No touches logged yet.</Empty>
              )}
            </Card>
          </div>

          <div className="min-w-0 space-y-5">
            <Card id="details" title="Details" action={<PanelButton panel="edit" link>Edit</PanelButton>}>
              <dl className="space-y-3 text-sm">
                <DetailRow label="Contact">
                  {contact ? (
                    <>
                      <div>{contact.name}{contact.title && <span className="text-muted-foreground">, {contact.title}</span>}</div>
                      {contact.email && (
                        <a href={`mailto:${contact.email}`} className="break-all text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                          {contact.email}
                        </a>
                      )}
                    </>
                  ) : null}
                </DetailRow>
                <DetailRow label="Owner">{opp.bd_owner_id ? ownerLabel(opp.bd_owner_id, ownerName) : null}</DetailRow>
                <DetailRow label="Expected decision">
                  {opp.expected_decision_date ? formatDate(opp.expected_decision_date) : null}
                </DetailRow>
                <DetailRow label="Source">{opp.source}</DetailRow>
              </dl>
            </Card>
          </div>
        </div>
      </div>
    </PanelProvider>
  );
}

function fmtNum(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function formatWholeUsd(n: number): string {
  return Math.round(n).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

const TONE_TEXT: Record<DueTone, string> = {
  late: "text-destructive",
  today: "text-amber-800 dark:text-amber-200",
  future: "text-muted-foreground",
};

function NumberBox({
  label,
  value,
  sub,
  tone,
  muted,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: DueTone;
  muted?: boolean;
}) {
  return (
    <div className="rounded-lg border bg-card p-4 shadow-sm">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("mt-1 text-xl font-semibold tabular-nums", muted && "text-muted-foreground")}>{value}</div>
      {sub && <div className={cn("mt-0.5 text-xs", tone ? TONE_TEXT[tone] : "text-muted-foreground", tone === "late" && "font-medium")}>{sub}</div>}
    </div>
  );
}

function StageTracker({ stage }: { stage: string }) {
  const current = TRACK.findIndex((t) => t.key === stage);
  return (
    <ol className="flex rounded-lg border bg-card p-1 text-xs shadow-sm" aria-label="Stage">
      {TRACK.map((t, i) => {
        const isCurrent = i === current;
        const done = i < current;
        return (
          <li
            key={t.key}
            aria-current={isCurrent ? "step" : undefined}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-md px-1 py-1.5 text-center leading-tight",
              isCurrent && "bg-primary font-semibold text-primary-foreground",
              done && "text-foreground",
              !isCurrent && !done && "text-muted-foreground",
            )}
          >
            {done && <span aria-hidden className="hidden h-1.5 w-1.5 shrink-0 rounded-full bg-foreground/60 sm:inline-block" />}
            {t.label}
          </li>
        );
      })}
    </ol>
  );
}

const BAR_TONE: Record<DueTone, string> = {
  late: "border-destructive/40 bg-destructive/10",
  today: "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950",
  future: "bg-card",
};

function NextStepBar({ step, followUp, today }: { step: string | null; followUp: string | null; today: string }) {
  const due = followUp ? dueText(followUp, today, "on") : null;
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border px-4 py-3 shadow-sm",
        BAR_TONE[due?.tone ?? "future"],
      )}
    >
      <div className="min-w-0 text-sm">
        <span className="mr-2 text-xs font-medium text-muted-foreground">Next step</span>
        {step ? (
          <span className="font-medium">{step}</span>
        ) : (
          <span className="text-muted-foreground">
            No next step set.{" "}
            <PanelButton panel="edit" link>
              Set one
            </PanelButton>
          </span>
        )}
      </div>
      <span className={cn("whitespace-nowrap text-sm font-medium", due ? TONE_TEXT[due.tone] : "text-muted-foreground", due?.tone === "future" && "text-foreground")}>
        {due ? due.text : "No follow-up date"}
      </span>
    </div>
  );
}

function PrepRow({
  label,
  status,
  empty,
  action,
}: {
  label: string;
  status: React.ReactNode;
  empty?: boolean;
  action: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
      <div className="w-20 shrink-0 font-medium">{label}</div>
      <div className={cn("min-w-0 flex-1", empty && "text-muted-foreground")}>{status}</div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  const blank = children === null || children === undefined || children === "";
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5", blank && "text-muted-foreground")}>{blank ? "Not set" : children}</dd>
    </div>
  );
}

function Item({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={cn(wide && "sm:col-span-2 lg:col-span-3")}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap">{value}</dd>
    </div>
  );
}
