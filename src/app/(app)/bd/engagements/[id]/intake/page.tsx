import Link from "next/link";
import {rapidEngagement} from "../rapid-context";
import {takeoffClient} from "@/lib/takeoff-db";
import {createClient} from "@/lib/supabase/server";
import {IntakeExtraction} from "./extraction";
import RegistersPage from "../../../opportunities/[id]/registers/page";

export default async function IntakePage({params,searchParams}:{params:{id:string};searchParams:{kind?:string}}){
  const {engagement,opportunity,db}=await rapidEngagement(params.id);
  const result=opportunity?await db.from("bd_opportunities").select("*").eq("id",opportunity).maybeSingle():null;
  const opp=result?.data;
  const sources=opportunity?await takeoffClient(createClient()).from("takeoff_sources").select("id,file_name").eq("opportunity_id",opportunity).in("kind",["pdf","spreadsheet"]).order("created_at",{ascending:false}):null;
  const basis=await db.from("engineering_site_records").select("*").eq("engagement_id",engagement.id).eq("kind","intake").eq("status","verified").order("created_at",{ascending:false}).limit(1).maybeSingle();
  return <main className="space-y-5"><header><p className="text-xs uppercase font-semibold tracking-widest text-muted-foreground">Project basis</p><h1 className="text-3xl font-semibold">RFP intake</h1><p className="text-sm text-muted-foreground">Review incoming documents, confirm current revisions and reconcile owner requirements before progressing.</p></header>
    <section className="rounded-xl border bg-card p-4"><div className="flex justify-between"><h2 className="font-semibold">Current opportunity information</h2>{opportunity&&<Link className="text-sm underline" href={"/bd/opportunities/"+opportunity+"#details"}>Review project details</Link>}</div><dl className="mt-3 grid grid-cols-2 md:grid-cols-3 gap-4">{[["Project",opp?.name],["Location",[opp?.county,opp?.state].filter(Boolean).join(", ")],["Solar capacity",opp?.size_mw_dc!=null?opp.size_mw_dc+" MWdc":null],["Battery energy",opp?.size_mwh!=null?opp.size_mwh+" MWh":null],["Deadline",opp?.bid_due_date],["Delivery lead",engagement.delivery_lead]].map(([label,value])=><div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-medium text-sm">{value||"Unverified"}</dd></div>)}</dl></section>
    {basis.data&&<section className="rounded-xl border bg-card p-4"><h2 className="font-semibold">Latest reviewed site basis · {basis.data.revision}</h2><p className="whitespace-pre-wrap text-sm mt-2">{basis.data.notes}</p><a className="text-sm underline" href={basis.data.source_url}>Review original source</a></section>}
    {opportunity&&<IntakeExtraction id={engagement.id} sources={sources?.data??[]}/>}
    {opportunity?<RegistersPage params={{id:opportunity}} searchParams={searchParams}/>:<p className="rounded-xl border p-4 text-sm">Link an opportunity to use the RFP document register. Existing site evidence is available in engineering.</p>}
  </main>;
}
