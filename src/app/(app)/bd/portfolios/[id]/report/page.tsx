import Link from "next/link";
import { notFound } from "next/navigation";
import { bdClient } from "@/lib/bd-db";
import { exactPortfolioDollars, portfolioFinancialTotals, PORTFOLIO_FINANCIALS, type PortfolioDeliverySite } from "@/lib/portfolio-delivery";
import { guardCapability } from "@/lib/roles-server";
import { ENGAGEMENT_TYPES, OPERATING_COMPANIES, SERVICE_LABELS } from "@/lib/service-engagements";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "../../../_components/action-form";
import { Card, Empty } from "../../../_components/fields";
import { recordContractorComparison } from "./actions";

const control="mt-1 block w-full rounded border bg-background p-2 text-sm";
const ratio=(complete:number,total:number)=>total?complete+" / "+total:"Unreported";

export default async function PortfolioDeliveryPage({params,searchParams}:{params:{id:string};searchParams:{company?:string}}){
  await guardCapability("transferBdToProject");
  const company=searchParams.company==="AMH"?"AMH":"AHC",base="/bd/portfolios/"+params.id+"/report";
  const db=bdClient(createClient());
  const [portfolio,results,comparison]=await Promise.all([
    db.from("bd_portfolios").select("id,name,company_id").eq("id",params.id).maybeSingle(),
    db.rpc("portfolio_delivery_snapshot",{p_portfolio:params.id,p_company:company}),
    db.from("portfolio_contractor_reviews").select("*").eq("portfolio_id",params.id).order("reviewed_on",{ascending:false}),
  ]);
  if(!portfolio.data)notFound();
  if(results.error||!Array.isArray(results.data))return <Card><Empty>Portfolio delivery data unavailable.</Empty></Card>;
  const sites=results.data as unknown as PortfolioDeliverySite[];
  const totals=portfolioFinancialTotals(sites);
  const siteNames=new Map(sites.map(site=>[site.id,site.name]));
  const comparisons=(comparison.data??[]).filter(row=>siteNames.has(row.opportunity_id));
  const visibleFinancials = (Object.keys(PORTFOLIO_FINANCIALS) as (keyof typeof PORTFOLIO_FINANCIALS)[])
    .filter(key=>company==="AHC"||!key.startsWith("epc_"));
  const sum=(key:"work_count"|"verified_work"|"permit_approved"|"permit_count"|"delayed_milestones"|"blocked_work"|"open_risks"|"open_issues"|"permit_revisions")=>
    sites.reduce((total,site)=>total+site[key],0);
  return <div className="space-y-5">
    <header className="space-y-3">
      <Link className="text-sm underline" href="/bd/portfolios">All portfolios</Link>
      <h1 className="text-2xl font-semibold">{portfolio.data.name} delivery report</h1>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {(Object.keys(OPERATING_COMPANIES) as ("AHC"|"AMH")[]).map(key=><Link key={key} className={"rounded border px-3 py-2 "+(key===company?"bg-muted font-semibold":"")}
          aria-current={key===company?"page":undefined} href={base+"?company="+key}>{OPERATING_COMPANIES[key]}</Link>)}
        <Link href={"/bd/portfolios/"+params.id+"/capacity?company="+company} className="rounded border px-3 py-2">Retainer capacity</Link>
        <a className="rounded bg-primary px-3 py-2 text-primary-foreground" href={base+"/client?company="+company}>Download client progress CSV</a>
      </div>
    </header>
    <Card title="Delivery progress">
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {[["Sites",sites.length],["Verified engagement milestones",ratio(sum("verified_work"),sum("work_count"))],
          ["Permits approved",ratio(sum("permit_approved"),sum("permit_count"))],
          ["Exceptions",sum("delayed_milestones")+sum("blocked_work")+sum("open_risks")+sum("open_issues")+sum("permit_revisions")]]
          .map(([key,total])=><div key={key}><dt className="text-xs text-muted-foreground">{key}</dt><dd className="text-lg font-semibold">{total}</dd></div>)}
      </dl>
    </Card>
    <Card title="Consolidated financials">
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {visibleFinancials.map(key=><div key={key}><dt className="text-xs text-muted-foreground">{PORTFOLIO_FINANCIALS[key]}</dt>
          <dd className="font-semibold tabular-nums">{exactPortfolioDollars(totals[key].recorded?totals[key].cents:null)}</dd>
          <dd className="text-xs text-muted-foreground">{totals[key].recorded} of {sites.length} sites reported</dd></div>)}
      </dl>
    </Card>
    <Card title="Site delivery and risks">
      {!sites.length?<Empty>No sites for this operating company.</Empty>:<div className="space-y-3">
        {sites.map(site=><details key={site.id} className="rounded border p-3 text-sm">
          <summary className="cursor-pointer font-semibold">{site.name} / {ENGAGEMENT_TYPES[site.engagement_type].label}</summary>
          <div className="mt-2 space-y-3">
            <p>{site.services.map(code=>SERVICE_LABELS[code]).join(" / ")||"No configured service profile"}</p>
            <div className="flex flex-wrap gap-3">
              <Link className="underline" href={"/bd/opportunities/"+site.id}>Opportunity</Link>
              {site.engagement_id&&<Link className="underline" href={"/bd/engagements/"+site.engagement_id}>Delivery engagement</Link>}
              {site.project_id&&<Link className="underline" href={"/projects/"+site.project_id}>Project dashboard</Link>}
            </div>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[["Engineering delivered",ratio(site.deliverable_issued,site.deliverable_count)],
                ["Construction milestones complete",ratio(site.milestone_complete,site.milestone_count)],
                ["Next forecast milestone",site.next_milestone??"Unreported"],
                ["Permits ready or beyond",ratio(site.permit_ready,site.permit_count)],
                ["Permits requiring revision",site.permit_revisions],["Open risks",site.open_risks],["Engineering issues",site.open_issues],
                ["Blocked milestones",site.blocked_work],["Delayed construction milestones",site.delayed_milestones]]
                .map(([key,total])=><div key={key}><dt className="text-xs text-muted-foreground">{key}</dt><dd>{total}</dd></div>)}
              {visibleFinancials.map(key=><div key={key}><dt className="text-xs text-muted-foreground">{PORTFOLIO_FINANCIALS[key]}</dt>
                <dd className="tabular-nums">{exactPortfolioDollars(site[key])}</dd></div>)}
            </dl>
          </div>
        </details>)}
      </div>}
    </Card>
    <Card title="Approved contractor comparisons">
      {comparison.error?<Empty>Comparison records unavailable.</Empty>:<div className="space-y-3">
        {comparisons.map(row=><details key={row.id} className="rounded border p-3 text-sm">
          <summary className="cursor-pointer font-semibold">{row.contractor} / {siteNames.get(row.opportunity_id)} / {row.decision}</summary>
          <p className="mt-2">{row.scope} / {row.reviewed_on} / {exactPortfolioDollars(row.comparison_cents===null?null:String(row.comparison_cents))}</p>
          <p className="whitespace-pre-wrap">{row.decision_basis}</p><a href={row.source_url} className="underline">Comparison evidence</a>
        </details>)}
        {!!sites.length&&<details className="rounded border p-3 text-sm"><summary className="cursor-pointer font-semibold">Record approved comparison</summary>
          <ActionForm action={recordContractorComparison.bind(null,params.id)} submitLabel="Save contractor comparison">
            <div className="grid gap-3 sm:grid-cols-2">
              <label>Site<select name="opportunity_id" required className={control}><option value="">Choose site</option>
                {sites.map(site=><option key={site.id} value={site.id}>{site.name}</option>)}</select></label>
              <label>Contractor<input name="contractor" className={control} required/></label>
              <label>Scope<input name="scope" className={control} required/></label>
              <label>Approved disposition<select name="decision" className={control} required>
                <option value="recommended">Recommended</option><option value="alternate">Alternate</option><option value="declined">Declined</option>
              </select></label>
              <label>Comparison amount ($)<input name="amount" inputMode="decimal" className={control}/></label>
              <label>Reviewed date<input name="reviewed_on" type="date" className={control} required/></label>
              <label>Source URL<input name="source_url" type="url" className={control} required/></label>
            </div>
            <label>Decision basis<textarea name="decision_basis" className={control} maxLength={3000} required/></label>
            <label className="flex gap-2"><input type="checkbox" name="confirm" required/>I reviewed the actual decision and source.</label>
          </ActionForm>
        </details>}
      </div>}
    </Card>
  </div>;
}
