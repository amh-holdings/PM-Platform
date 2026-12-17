import Link from "next/link";
import {notFound} from "next/navigation";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
import {bdClient} from "@/lib/bd-db";
import {effectiveRules,emptyRules} from "@/lib/bd-commercial-controls";
import {Input} from "@/components/ui/input";
import {ActionForm} from "../_components/action-form";
import {Card,Empty,Field,TextLink} from "../_components/fields";
import {recordRules} from "./actions";
export default async function ControlsPage({searchParams}:{searchParams:{opportunity?:string}}){
 if(await readDbRole()!=="phil")notFound();
 const db=bdClient(createClient()),opp=searchParams.opportunity??null;
 const [global,local,site]=await Promise.all([
  db.from("bd_alert_rule_revisions").select("*").is("opportunity_id",null).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(20),
  opp?db.from("bd_alert_rule_revisions").select("*").eq("opportunity_id",opp).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(20):Promise.resolve(null),
  opp?db.from("bd_opportunities").select("id,name").eq("id",opp).maybeSingle():Promise.resolve(null)
 ]);
 if(opp&&!site?.data)notFound();
 const rows=opp?local?.data??[]:global.data??[],current=rows[0],effective=effectiveRules(global.data?.[0]??null,local?.data?.[0]??null);
 const fields=[{key:"min_margin_pct",label:"Minimum margin (%)",max:99,step:".01"},{key:"min_quote_coverage_pct",label:"Confirmed open package coverage (%)",max:100,step:".01"},{key:"quote_expiry_days",label:"Quote expiry lead days",max:365,step:"1"},{key:"deadline_lead_days",label:"Commercial deadline lead days",max:365,step:"1"},{key:"owner_price_cap",label:"Owner price cap ($)",max:undefined,step:".01"}] as const;
 return <div className="space-y-5"><header><TextLink href={opp?"/bd/opportunities/"+opp:"/bd"}>Back to {opp?"opportunity":"pipeline"}</TextLink><h1 className="mt-2 text-2xl font-semibold">Decision Center settings</h1><p className="text-sm text-muted-foreground">{site?.data?.name??"AHC installation-wide advisory rules"}. Rules never override proposal approvals or pricing gates.</p><div className="mt-2 flex flex-wrap gap-3 text-sm"><Link href="/bd/commercial-controls" className="underline">Installation defaults</Link><Link href="/bd/commercial-controls/vendors" className="underline">Vendor directory</Link></div></header>
 {global.error||local?.error?<Card><Empty>Settings unavailable. Verify migration 0118 and access.</Empty></Card>:<>
 <Card title="Reviewed thresholds"><p className="text-sm text-muted-foreground">{opp?"Blank values inherit installation defaults.":"Blank values mean not configured. No commercial thresholds have been assumed."} Each save creates an immutable revision.</p><ActionForm action={recordRules.bind(null,opp)} submitLabel="Save reviewed rule revision" className="mt-4 space-y-3"><div className="grid gap-4 sm:grid-cols-2">{fields.filter(x=>opp||x.key!=="owner_price_cap").map(x=><Field key={x.key} label={x.label} htmlFor={x.key} hint={"Effective: "+(effective[x.key]??"Not configured")}><Input id={x.key} name={x.key} type="number" min="0" max={x.max} step={x.step} defaultValue={current?.[x.key]??emptyRules[x.key]??""}/></Field>)}</div><Field label="Review note" htmlFor="rule-note" required><textarea id="rule-note" name="note" required className="w-full rounded-md border bg-background p-2 text-sm"/></Field><label className="flex gap-2 text-sm"><input type="checkbox" name="confirm" required/> Confirm these advisory rules and the review basis.</label></ActionForm></Card>
 <Card title="Rule revision history">{rows.length?rows.map(r=><div key={r.id} className="border-b py-3 text-sm"><p className="font-medium">{r.created_at.slice(0,10)} / {r.review_note}</p><p className="text-xs text-muted-foreground">{fields.map(x=>x.label+": "+(r[x.key]??"Not set")).join(" / ")}</p></div>):<Empty>No reviewed revisions yet.</Empty>}</Card>
 </>}</div>;
}
