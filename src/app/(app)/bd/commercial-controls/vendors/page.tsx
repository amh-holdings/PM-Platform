import {notFound} from "next/navigation";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
import {bdClient} from "@/lib/bd-db";
import {rfpClient} from "@/lib/rfp-db";
import {vendorKey} from "@/lib/bd-commercial-controls";
import {todayIso} from "@/lib/bd";
import {Input} from "@/components/ui/input";
import {ActionForm} from "../../_components/action-form";
import {Card,Empty,Field,Select,TextLink} from "../../_components/fields";
import {recordVendor} from "../actions";
import type {MasterSheets} from "@/lib/bd-master-history";
export default async function VendorDirectory({searchParams}:{searchParams:{q?:string;vendor?:string;company?:string}}){
 if(await readDbRole()!=="phil")notFound();
 const client=createClient(),db=bdClient(client),company=searchParams.company==="AMH"?"AMH":"AHC";
 const [revisions,bidders,archive,rounds,engagements]=await Promise.all([
  db.from("bd_vendor_revisions").select("*").eq("operating_company",company).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(1000),
  rfpClient(client).from("rfp_bidders").select("id,firm,package,status,round_id").order("firm").limit(1000),
  company==="AHC"?db.from("bd_master_history_imports").select("source_sheets,filename,sha256").order("imported_at",{ascending:false}).limit(1).maybeSingle():Promise.resolve(null),
  rfpClient(client).from("rfp_rounds").select("id,opportunity_id").limit(1000),
  db.from("service_engagements").select("opportunity_id,operating_company,project_id").limit(1000)
 ]);
 const latest=new Map<string,NonNullable<typeof revisions.data>[number]>();for(const x of revisions.data??[])if(!latest.has(x.vendor_key))latest.set(x.vendor_key,x);
 const names=new Map<string,{name:string;trades:Set<string>;archive:number;rfp:number}>();
 const add=(name:string,trade:string,history:boolean)=>{const key=vendorKey(name);if(!key)return;const x=names.get(key)??{name,trades:new Set<string>(),archive:0,rfp:0};if(trade)x.trades.add(trade);if(history)x.archive++;else x.rfp++;names.set(key,x);};
 const linkedOpportunityIds=Array.from(new Set((rounds.data??[]).map(round=>round.opportunity_id).filter((id):id is string=>Boolean(id))));
 const opportunities=linkedOpportunityIds.length?await db.from("bd_opportunities").select("id,project_id").in("id",linkedOpportunityIds):null;
 const companyByOpportunity=new Map((opportunities?.data??[]).map(opp=>[opp.id,engagements.data?.find(e=>e.opportunity_id===opp.id||opp.project_id!==null&&e.project_id===opp.project_id)?.operating_company??"AHC"]));
 const eligibleRounds=new Set((rounds.data??[]).filter(round=>round.opportunity_id&&companyByOpportunity.get(round.opportunity_id)===company).map(round=>round.id));
 for(const b of bidders.data??[])if(eligibleRounds.has(b.round_id))add(b.firm,b.package,false);
 const matrix=(archive?.data?.source_sheets as unknown as MasterSheets|undefined)?.["Bid Lines"]??[];
 const h=matrix[0]??[],fi=h.indexOf("Sub / Supplier"),ti=h.indexOf("Trade");if(company==="AHC"&&fi>=0)for(const row of matrix.slice(1))add(String(row[fi]??""),String(row[ti]??""),true);
 for(const v of Array.from(latest.values()))if(!names.has(v.vendor_key))names.set(v.vendor_key,{name:v.legal_name,trades:new Set([v.trade]),archive:0,rfp:0});
 const q=vendorKey(searchParams.q??""),key=vendorKey(searchParams.vendor??""),selected=latest.get(key),candidate=names.get(key),all=Array.from(names.entries()).filter(([k,v])=>!q||k.includes(q)||Array.from(v.trades).join(" ").toLowerCase().includes(q)).sort((a,b)=>a[1].name.localeCompare(b[1].name));
 return <div className="space-y-5"><header><TextLink href="/bd/commercial-controls">Back to commercial controls</TextLink><h1 className="mt-2 text-2xl font-semibold">Vendor directory</h1><p className="text-sm text-muted-foreground">Observed firm identities from the original historical source and accessible bidder records. No fuzzy merges, inferred contact details or qualification claims. Record verified identities separately.</p></header>
 {revisions.error||bidders.error||archive?.error||rounds.error||engagements.error||opportunities?.error?<Card><Empty>Directory source data unavailable. Review permissions and migration 0118.</Empty></Card>:<>
 <Card title="Search and review firms"><form className="flex gap-2"><select name="company" className="rounded border bg-background px-2" defaultValue={company}><option>AHC</option><option>AMH</option></select><Input name="q" aria-label="Search firm or trade" placeholder="Firm or trade" defaultValue={searchParams.q??""}/><button className="rounded border px-3 text-sm">Search</button></form><p className="mt-2 text-xs text-muted-foreground">{all.length} distinct observed names / {latest.size} reviewed identities. Similar names remain separate until verified.</p><div className="mt-3 divide-y">{all.map(([k,v])=><div key={k} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"><div><p className="font-medium">{v.name}</p><p className="text-xs text-muted-foreground">{Array.from(v.trades).join(", ")} / {v.archive} archived observations / {v.rfp} bidder records</p><p className="text-xs">{latest.get(k)?.status??"Identity not reviewed"}</p></div><TextLink href={"/bd/commercial-controls/vendors?vendor="+encodeURIComponent(k)+"&company="+company+"#vendor-review"}>Review</TextLink></div>)}</div>{!all.length&&<Empty>No matching observed firms.</Empty>}</Card>
 <Card title="Record verified vendor revision" id="vendor-review"><ActionForm action={recordVendor} submitLabel="Save reviewed vendor" className="space-y-3"><input name="operating_company" type="hidden" value={company}/><div className="grid gap-3 sm:grid-cols-2">
 <Field label="Stable observed identity" htmlFor="vendor_key" hint="Leave blank for a new independent identity."><Input id="vendor_key" name="vendor_key" defaultValue={key}/></Field>
 <Field label="Legal firm name" htmlFor="legal_name" required><Input id="legal_name" name="legal_name" defaultValue={selected?.legal_name??candidate?.name??""} required/></Field>
 <Field label="Trade / scope" htmlFor="trade" required><Input id="trade" name="trade" defaultValue={selected?.trade??Array.from(candidate?.trades??[]).join(", ")} required/></Field>
 <Field label="Directory status" htmlFor="status"><Select name="status" defaultValue={selected?.status??"reviewed"} options={[{value:"reviewed",label:"Identity reviewed"},{value:"inactive",label:"Inactive"}]}/></Field>
 <Field label="Contact name" htmlFor="contact_name"><Input name="contact_name" id="contact_name" defaultValue={selected?.contact_name??""}/></Field>
 <Field label="Contact email" htmlFor="email"><Input name="email" id="email" type="email" defaultValue={selected?.contact_email??""}/></Field>
 <Field label="Website" htmlFor="website"><Input name="website" id="website" type="url" defaultValue={selected?.website??""}/></Field>
 <Field label="Qualified work scope and limits" htmlFor="qualification_scope"><textarea id="qualification_scope" name="qualification_scope" maxLength={1500} className="w-full rounded border bg-background p-2 text-sm" defaultValue={selected?.qualification_scope??""}/></Field>
 <Field label="Qualification expiry" htmlFor="qualification_expires_on"><Input id="qualification_expires_on" name="qualification_expires_on" type="date" defaultValue={selected?.qualification_expires_on??""}/></Field>
 <Field label="Actual verification date" htmlFor="verified_on" required><Input name="verified_on" id="verified_on" type="date" max={todayIso()} required/></Field>
 <Field label="Verification evidence URL" htmlFor="verification_url" required className="sm:col-span-2"><Input name="verification_url" id="verification_url" type="url" required/></Field></div>
 <Field label="Review notes (scope, qualification limits, aliases)" htmlFor="notes" required><textarea name="notes" id="notes" required className="w-full rounded border bg-background p-2 text-sm"/></Field><label className="flex gap-2 text-sm"><input type="checkbox" name="confirm" required/> Confirm this verified identity and its evidence. No RFP or commitment is sent.</label></ActionForm>{key&&<details className="mt-4"><summary>Retained revision history</summary>{(revisions.data??[]).filter(x=>x.vendor_key===key).map(x=><div key={x.id} className="border-b py-2 text-sm">{x.verified_on} / {x.legal_name} / {x.status} / {x.notes}</div>)}</details>}</Card>
 </>}</div>;
}
