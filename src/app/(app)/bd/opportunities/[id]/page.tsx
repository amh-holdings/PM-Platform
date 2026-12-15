import { ArrowRight, CalendarDays, ChevronRight, ClipboardList, FileText, Layers3, MessageSquare, ShieldAlert, TrendingUp, Users } from "lucide-react";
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
import { priceLines, perWatt, rollup, SECTIONS, type Carry, type Rollup } from "@/lib/bid-sheet";
import { bidSheetClient, loadBidSheet } from "@/lib/bid-sheet-db";
import { takeoffClient } from "@/lib/takeoff-db";
import { formatCurrency, formatDate } from "@/lib/format";
import { can, canWith } from "@/lib/roles";
import { rfpClient } from "@/lib/rfp-db";
import { getEffectiveRole } from "@/lib/roles-server";
import { cn } from "@/lib/utils";
import { isActiveRecord, phaseLabel } from "@/lib/preconstruction";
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
import { Card, Empty, Field, Select, StagePill, TextArea, TextLink } from "../../_components/fields";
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
  let bidSheet: (Rollup & { perW: number | null; scope: number; priced: number }) | null = null;
  if (bs.sheet && !bs.error) {
    const entries = new Map(bs.bids.map((b) => [`${b.line_id}:${b.bidder_id}`, b]));
    const priced = priceLines(bs.lines, bs.bidders, (lineId, bidderId) => entries.get(`${lineId}:${bidderId}`), bs.sheet.default_carry as Carry);
    const r = rollup(bs.sheet, bs.gc, bs.lines.map((l) => ({ section: l.section, price: priced.get(l.id)! })));
    bidSheet = { ...r, perW: perWatt(r.sell, opp.size_mw_dc == null ? null : Number(opp.size_mw_dc)), scope: [...priced.values()].filter(p=>p.status!=="excluded").length, priced: [...priced.values()].filter(p=>p.status==="priced").length };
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
  const [taskResult,recordResult,draftResult,quoteResult]=await Promise.all([
    db.from("bd_precon_tasks").select("id,title,status,due_date,owner_id,phase").eq("opportunity_id",opp.id).order("due_date"),
    db.from("bd_precon_records").select("id,kind,title,status,due_date,likelihood,impact").eq("opportunity_id",opp.id).order("due_date"),
    db.from("bd_proposal_drafts").select("id,status,price,created_at").eq("opportunity_id",opp.id).order("created_at",{ascending:false}),
    canRunRfp&&rounds.length?rfpClient(supabase).from("rfp_bidders").select("id,status,lines_confirmed_at,validity_date").in("round_id",rounds.map(r=>r.id)):Promise.resolve(null),
  ]);
  const taskRows=taskResult.data??[],records=recordResult.data??[],drafts=draftResult.data??[],quotes=quoteResult?.data??[];
  const openTasks=taskRows.filter(t=>t.status!=="done");
  const overdue=openTasks.filter(t=>t.due_date<today);
  const blocked=openTasks.filter(t=>t.status==="blocked");
  const activeRecords=(kind:string)=>records.filter(r=>r.kind===kind&&isActiveRecord(r.kind,r.status));
  const docs=records.filter(r=>r.kind==="document"&&r.status!=="superseded");
  const reviewDrafts=drafts.filter(d=>d.status==="review");
  const pendingPrice=bidSheet?bidSheet.missing+bidSheet.selfPending:null;
  const completeness=bidSheet&&bidSheet.scope>0?Math.round(bidSheet.priced/bidSheet.scope*100):0;
  const workspace=`/bd/opportunities/${opp.id}`;
  const dataIssue=!!(taskResult.error||recordResult.error||draftResult.error||bs.error||takeoff.error||roundResult?.error||quoteResult?.error||bids.error||activities.error);
  const currentDraft=drafts.find(d=>["draft","review","approved"].includes(d.status));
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

  const dateIsDecision=opp.stage==="submitted"||opp.stage==="shortlist";
  const keyDate=dateIsDecision?opp.expected_decision_date:opp.bid_due_date;
  const keyDue=keyDate?dueText(keyDate,today,"in"):null;
  const attention:{label:string;detail:string;href:string;urgent?:boolean}[]=[];
  if(open){
    if(!keyDate)attention.push({label:dateIsDecision?"Decision date not set":"Bid deadline not set",detail:"Confirm the date in opportunity details.",href:workspace+"#details"});
    if(keyDue?.tone==="late")attention.push({label:dateIsDecision?"Decision overdue":"Bid deadline passed",detail:formatDate(keyDate!),href:workspace+"#details",urgent:true});
    if(bs.error)attention.push({label:"Estimate unavailable",detail:"Check estimate access and data.",href:workspace+"/bid-sheet",urgent:true});
    else if(!bidSheet)attention.push({label:"Start the estimate",detail:"Set up pricing for the opportunity.",href:workspace+"/bid-sheet"});
    else if(pendingPrice)attention.push({label:pendingPrice+" scope items need pricing",detail:"Resolve missing or self-perform pending costs.",href:workspace+"/bid-sheet",urgent:true});
    if(!taskResult.error&&overdue.length)attention.push({label:overdue.length+" overdue deliverables",detail:"Review assignments and due dates.",href:workspace+"/work",urgent:true});
    if(!taskResult.error&&blocked.length)attention.push({label:blocked.length+" blocked deliverables",detail:"Resolve dependencies in the work plan.",href:workspace+"/work",urgent:true});
    if(!recordResult.error&&activeRecords("document").length)attention.push({label:activeRecords("document").length+" missing documents",detail:"Confirm drawing and reference files.",href:workspace+"/registers?kind=document"});
    if(!recordResult.error&&activeRecords("rfi").length)attention.push({label:activeRecords("rfi").length+" open RFIs",detail:"Resolve scope questions before pricing approval.",href:workspace+"/registers?kind=rfi"});
    if(!recordResult.error&&activeRecords("risk").length)attention.push({label:activeRecords("risk").length+" active risks",detail:"Review evidence, allowances and contingency basis.",href:workspace+"/registers?kind=risk"});
    if(!draftResult.error&&reviewDrafts.length)attention.push({label:reviewDrafts.length+" proposal revisions awaiting review",detail:"Check the frozen price and client scope.",href:workspace+"/proposals"});
    if(!nextStep)attention.push({label:"Next action not assigned",detail:"Set one concrete next step and follow-up date.",href:workspace+"#details"});
  }
  return (
    <PanelProvider panels={panels}>
      <div className="min-w-0 space-y-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Opportunity overview</p>
            <div className="mt-2 flex flex-wrap items-center gap-3"><h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{opp.name}</h1><StagePill stage={opp.stage} label={stageLabel}/></div>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">{company?<TextLink href={`/bd/clients/${company.id}`}>{company.name}</TextLink>:"No client"}{[opp.county,opp.state].filter(Boolean).length>0&&<span>{[opp.county,opp.state].filter(Boolean).join(", ")}</span>}{opp.bd_owner_id&&<span>Owner: {ownerLabel(opp.bd_owner_id,ownerName)}</span>}</p>
          </div>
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
                  Record submission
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
                <span className="text-sm text-muted-foreground">Waiting for authorized project setup</span>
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
        </header>
        <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 text-white shadow-sm">
          <div className="grid gap-5 p-5 sm:p-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-400">{open?(bidSheet?"Working EPC estimate":"Opportunity value"):"Final submitted price"}</p>
              <p className="mt-2 break-words text-3xl font-semibold tracking-tight tabular-nums text-sky-200 sm:text-4xl">{open&&bidSheet?formatWholeUsd(bidSheet.sell):latest?formatWholeUsd(latest.price):open&&lite.est_value!==null?formatWholeUsd(lite.est_value):"Not set"}</p>
              <p className="mt-2 text-sm text-slate-400">{open&&bidSheet?(pendingPrice?pendingPrice+" unpriced or pending scope items | Working total, not submitted":"Line pricing complete | Review required before submission"):latest?"Submitted "+formatDate(latest.submitted_on):"No submitted price on record"}</p>
              {open&&<div className="mt-5"><Link href={dateIsDecision?workspace+"#activity":workspace+"/bid-sheet"} className="inline-flex items-center gap-2 rounded-lg bg-sky-300 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-200">{dateIsDecision?"View communications":bidSheet?"Open estimate":"Start estimate"}<ArrowRight className="h-4 w-4"/></Link></div>}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <HeroMetric label={open&&bidSheet?"Total cost":"Size"} value={open&&bidSheet?formatWholeUsd(bidSheet.sell-bidSheet.profit):lite.size_mw_dc?fmtNum(lite.size_mw_dc)+" MWdc":"Not set"} />
              <HeroMetric label={open&&bidSheet?"Gross profit / margin":"Win probability"} value={open&&bidSheet?formatWholeUsd(bidSheet.profit)+(bidSheet.sell>0?" / "+(100*bidSheet.profit/bidSheet.sell).toFixed(1)+"%":""):open?probabilityOf(lite)+"%":stageLabel}/>
              <HeroMetric label={open&&bidSheet?"$/W DC":"Storage"} value={open&&bidSheet?(bidSheet.perW===null?"Not set":"$"+bidSheet.perW.toFixed(3)):mwh?fmtNum(mwh)+" MWh":"Not set"}/>
              <HeroMetric label={open?(dateIsDecision?"Expected decision":"Bid due"):"Decided"} value={open?(keyDate?formatDate(keyDate):"Not set"):opp.outcome_date?formatDate(opp.outcome_date):"Not set"} sub={open?keyDue?.text:undefined} urgent={keyDue?.tone==="late"||keyDue?.tone==="today"}/>
            </div>
          </div>
          <div className="grid gap-3 border-t border-white/10 px-5 py-3 text-xs text-slate-300 sm:grid-cols-2 lg:grid-cols-4 sm:px-6">
            <span>System: <strong className="text-white">{lite.size_mw_dc?fmtNum(lite.size_mw_dc)+" MWdc":"Not set"}{mwh?" / "+fmtNum(mwh)+" MWh":""}</strong></span>
            <span>Latest submitted: <strong className="text-white">{latest?formatCompactUsd(latest.price):"None"}</strong></span>
            <span>Probability: <strong className="text-white">{open?probabilityOf(lite)+"%":"Closed"}</strong></span>
            <span>Weighted pipeline: <strong className="text-white">{open&&value!==null?formatCompactUsd(weighted):"-"}</strong></span>
          </div>
        </section>
        {dataIssue&&<div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">Some source records could not be loaded. Unavailable values are not evidence of readiness; open the relevant section to investigate.</div>}
        {open&&<section className="overflow-hidden rounded-xl border bg-card">
          <div className="flex flex-wrap items-start justify-between gap-3 p-5"><div><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Commercial progression</p><h2 className="mt-1 text-xl font-semibold">Where the bid stands</h2></div><PanelButton panel="edit" variant="outline">Update details</PanelButton></div>
          <StageTracker stage={opp.stage}/>
          <div className="border-t p-4"><NextStepBar step={nextStep} followUp={opp.next_follow_up_date} today={today}/></div>
        </section>}
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <section className="min-w-0 rounded-xl border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Pricing</p><h2 className="mt-1 text-xl font-semibold tracking-tight">Estimate composition</h2><p className="mt-1 text-sm text-muted-foreground">Direct cost by work package. Working values are not submitted prices.</p></div><Button asChild size="sm"><Link href={workspace+"/bid-sheet"}>{bidSheet?"Open estimate":"Start estimate"}<ArrowRight className="ml-2 h-4 w-4"/></Link></Button></div>
            {bidSheet?<><div className="mt-5 rounded-xl bg-muted/30 p-4"><div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">Scope pricing</span><strong className="text-sm tabular-nums">{bidSheet.priced}/{bidSheet.scope} ({completeness}%)</strong></div><div role="progressbar" aria-label="Scope pricing completeness" aria-valuenow={completeness} aria-valuemin={0} aria-valuemax={100} className="mt-3 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-blue-600" style={{width:completeness+"%"}}/></div><p className="mt-2 text-xs text-muted-foreground">Line pricing only. Schedule, rates, scope and risk still require review.</p></div>
            <div className="mt-4 space-y-1">{SECTIONS.map(s=><Link href={workspace+"/bid-sheet?section="+s.code} key={s.code} className="grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-muted/50"><span className="grid h-8 w-8 place-items-center rounded-lg bg-muted text-xs font-semibold">{s.code}</span><span className="min-w-0"><span className="block text-sm font-medium">{s.name}</span><span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-blue-600" style={{width:Math.min(100,Math.max(0,bidSheet.direct?100*bidSheet.sections[s.code]/bidSheet.direct:0))+"%"}}/></span></span><span className="text-sm font-semibold tabular-nums">{formatWholeUsd(bidSheet.sections[s.code])}</span></Link>)}</div>
            <div className="mt-3 flex justify-between border-t pt-3 text-sm font-semibold"><span>Direct cost</span><span className="tabular-nums">{formatWholeUsd(bidSheet.direct)}</span></div></>:<div className="mt-4 rounded-xl border border-dashed p-6 text-sm text-muted-foreground">{bs.error?"Estimate unavailable.":"No working estimate yet. Start pricing to see costs, margin and completeness here."}</div>}
          </section>
          <section className="min-w-0 rounded-xl border bg-card p-5">
            <div className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Priority queue</p><h2 className="mt-1 text-xl font-semibold tracking-tight">Needs attention</h2></div><span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold",attention.length?"bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200":"bg-muted text-muted-foreground")}>{attention.length}</span></div>
            <div className="mt-4 space-y-2">{attention.length?attention.map(a=><Link key={a.label} href={a.href} className="flex items-start gap-3 rounded-xl border p-3 hover:bg-muted/40"><span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full",a.urgent?"bg-amber-500":"bg-blue-500")}/><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{a.label}</span><span className="mt-1 block text-xs text-muted-foreground">{a.detail}</span></span><ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground"/></Link>):<p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{dataIssue?"Check unavailable records before assessing readiness.":open?"No issues flagged by the current records. Review the bid requirements separately.":"This opportunity is closed. Review its outcome and submitted record below."}</p>}</div>
            {open&&<div className="mt-4 flex items-center justify-between border-t pt-4"><span className="text-sm text-muted-foreground">Next deliverables</span><TextLink href={workspace+"/work"}>Open work plan</TextLink></div>}
            {open&&openTasks.slice(0,3).map(t=><Link key={t.id} href={workspace+"/work"} className="mt-2 block rounded-lg bg-muted/25 p-3 hover:bg-muted/50"><span className="block text-xs text-muted-foreground">{phaseLabel(t.phase)} / {formatDate(t.due_date)}</span><span className="text-sm font-medium">{t.title}</span></Link>)}
          </section>
        </div>
        <section className="space-y-3">
          <div><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Preconstruction workflow</p><h2 className="mt-1 text-xl font-semibold tracking-tight">Workspaces</h2><p className="mt-1 text-sm text-muted-foreground">Open any part of the bid without losing the opportunity context.</p></div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <WorkspaceTile icon={<ClipboardList className="h-5 w-5"/>} title="Work plan" metric={taskResult.error?"Unavailable":taskRows.filter(t=>t.status==="done").length+" / "+taskRows.length+" complete"} detail={taskResult.error?"Check access":overdue.length+" overdue / "+blocked.length+" blocked"} href={workspace+"/work"}/>
            <WorkspaceTile icon={<FileText className="h-5 w-5"/>} title="Documents & scope" metric={recordResult.error?"Unavailable":docs.filter(r=>r.status==="verified").length+" / "+docs.length+" verified"} detail={recordResult.error?"Check access":activeRecords("document").length+" missing / "+activeRecords("rfi").length+" open RFIs"} href={workspace+"/registers?kind=document"}/>
            <WorkspaceTile icon={<Layers3 className="h-5 w-5"/>} title="Takeoff" metric={takeoff.error?"Unavailable":takeoffCount+" pay items"} detail="Quantities and source drawings" href={workspace+"/takeoff"}/>
            {canRunRfp&&<WorkspaceTile icon={<Users className="h-5 w-5"/>} title="RFPs & vendor quotes" metric={roundResult?.error||quoteResult?.error?"Unavailable":rounds.length+" rounds / "+quotes.length+" bidder records"} detail={roundResult?.error||quoteResult?.error?"Check access":quotes.filter(q=>q.lines_confirmed_at).length+" confirmed quotes"} href={workspace+"/sourcing"}/>}
            <WorkspaceTile icon={<CalendarDays className="h-5 w-5"/>} title="Schedule" metric={recordResult.error?"Unavailable":records.filter(r=>r.kind==="milestone").length+" milestones"} detail={recordResult.error?"Check access":activeRecords("milestone").length+" incomplete milestones"} href={workspace+"/registers?kind=milestone"}/>
            <WorkspaceTile icon={<ShieldAlert className="h-5 w-5"/>} title="Risk & clarifications" metric={recordResult.error?"Unavailable":activeRecords("risk").length+" active risks"} detail={recordResult.error?"Check access":activeRecords("assumption").length+" open assumptions / "+activeRecords("exclusion").length+" open exclusions"} href={workspace+"/registers?kind=risk"}/>
            <WorkspaceTile icon={<TrendingUp className="h-5 w-5"/>} title="Proposal approvals" metric={draftResult.error?"Unavailable":currentDraft?currentDraft.status.replaceAll("_"," "):"No active draft"} detail={bids.error?"Submission records unavailable":bidRows.length+" submitted revisions"} href={workspace+"/proposals"}/>
            <WorkspaceTile icon={<MessageSquare className="h-5 w-5"/>} title="Communications" metric={activities.error?"Unavailable":(activities.data?.length??0)+" logged touches"} detail={lastTouch?"Last touch "+formatDate(lastTouch):"No touch recorded"} href={workspace+"#activity"}/>
          </div>
        </section>
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-5">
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

            <Card id="bids" title="Submitted proposals" action={open?<Button asChild size="sm" variant="outline"><Link href={workspace+"/proposals"}>Proposal workspace</Link></Button>:undefined}>
              {!bidRows.length&&<div className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">No actual submissions recorded. Use the proposal workspace to freeze and approve an estimate before sending; record only a proposal that has actually been sent.</div>}
              {bidRows.length>0&&<div className="space-y-3">{bidRows.map(b=><article key={b.id} className="overflow-hidden rounded-xl border">
                <div className="flex flex-wrap items-start justify-between gap-4 bg-muted/20 p-4"><div><div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold">{REVISION_LABEL[b.revision_type as keyof typeof REVISION_LABEL]??b.revision_type}</span>{b.id===latest?.id&&<span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs text-blue-900 dark:bg-blue-950 dark:text-blue-200">Of record</span>}</div><p className="mt-1 text-xs text-muted-foreground">Submitted {formatDate(b.submitted_on)}</p></div><div className="text-right"><p className="text-xl font-semibold tabular-nums">{formatCurrency(b.price)}</p><p className="text-xs text-muted-foreground">{formatPerWatt(dollarsPerWatt(b.price,lite.size_mw_dc))}</p></div></div>
                <div className="space-y-3 p-4"><div className="flex flex-wrap gap-x-5 gap-y-2 text-sm"><span className="text-muted-foreground">Margin <strong className="text-foreground">{b.margin_pct===null?"-":Number(b.margin_pct)+"%"}</strong></span><span className="text-muted-foreground">Equipment <strong className="text-foreground">{EQUIPMENT_LABEL[b.equipment_basis as keyof typeof EQUIPMENT_LABEL]??b.equipment_basis}</strong></span></div>{(b.exclusions||b.notes)&&<p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{[b.exclusions,b.notes].filter(Boolean).join(" - ")}</p>}<div className="flex flex-wrap items-center gap-3 border-t pt-3">{b.proposal_url&&/^https?:\/\//i.test(b.proposal_url)&&<a href={b.proposal_url} target="_blank" rel="noreferrer" className="text-sm font-medium underline">Open submitted proposal</a>}<Link href={workspace+"?editBid="+b.id+"#bids"} scroll={false} className="text-sm font-medium hover:underline">Edit record</Link><form action={deleteBid.bind(null,b.id,opp.id)}><button type="submit" className="text-xs text-muted-foreground hover:text-destructive">Remove</button></form></div>
                {searchParams.editBid===b.id&&<div className="space-y-3 rounded-lg border bg-muted/20 p-3"><p className="text-xs text-muted-foreground">Correct an existing record. If the client received a new price, create a new revision instead.</p><ActionForm action={updateBid.bind(null, b.id, opp.id)} submitLabel="Save bid">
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
                                </ActionForm><Link href={workspace+"#bids"} scroll={false} className="text-xs hover:underline">Cancel</Link></div>}
                </div></article>)}</div>}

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

            <Card id="activity" title={`Communications (${activities.data?.length ?? 0})`} action={open?<PanelButton panel="log" variant="outline">Log touch</PanelButton>:undefined}>
              {activities.data?.length ? (
                <ul className="relative space-y-0 border-l border-border pl-5 text-sm">
                  {activities.data.map((a) => (
                    <li key={a.id} className="relative flex flex-wrap gap-x-3 gap-y-1 pb-5 last:pb-0"><span aria-hidden="true" className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-blue-500"/>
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
            <Card id="details" title="Opportunity details" action={<PanelButton panel="edit" variant="outline">Edit</PanelButton>}>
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

function HeroMetric({label,value,sub,urgent}:{label:string;value:string;sub?:string;urgent?:boolean}){
  return <div className="min-w-0 rounded-xl border border-white/10 bg-white/5 p-3 sm:p-4"><p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">{label}</p><p className="mt-1 break-words text-lg font-semibold tracking-tight tabular-nums sm:text-xl">{value}</p>{sub&&<p className={cn("mt-1 text-xs",urgent?"font-semibold text-amber-200":"text-slate-400")}>{sub}</p>}</div>;
}
function WorkspaceTile({title,metric,detail,href,icon}:{title:string;metric:string;detail:string;href:string;icon:React.ReactNode}){
  return <Link href={href} className="group flex min-w-0 flex-col rounded-xl border bg-card p-4 transition-colors hover:border-blue-400 hover:bg-muted/20"><span className="flex items-center justify-between gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-200">{icon}</span><ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-blue-600"/></span><span className="mt-4 text-sm font-semibold">{title}</span><span className="mt-1 text-lg font-semibold tracking-tight tabular-nums">{metric}</span><span className="mt-1 text-xs text-muted-foreground">{detail}</span></Link>;
}

function StageTracker({ stage }: { stage: string }) {
  const current = TRACK.findIndex((t) => t.key === stage);
  return (
    <ol className="grid grid-cols-2 gap-2 px-5 pb-5 text-xs sm:grid-cols-5" aria-label="Stage">
      {TRACK.map((t, i) => {
        const isCurrent = i === current;
        const done = i < current;
        return (
          <li
            key={t.key}
            aria-current={isCurrent ? "step" : undefined}
            className={cn(
              "flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 text-center leading-tight",
              isCurrent && "border-blue-600 bg-blue-600 font-semibold text-white",
              done && "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100",
              !isCurrent && !done && "bg-muted/30 text-muted-foreground",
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
