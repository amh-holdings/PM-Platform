import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { guardCapability, readDbRole } from "@/lib/roles-server";
import { rfpClient, type PackageManifest } from "@/lib/rfp-db";
import type { Json } from "@/lib/database.types";
import { todayIso } from "@/lib/bd";
import { Input } from "@/components/ui/input";
import { ActionForm } from "../../../../_components/action-form";
import { Card, Empty, Field, Select, TextLink } from "../../../../_components/fields";
import { recordManifest, recordDelivery, recordQuoteBasis } from "./actions";
function obj(v:Json|undefined):{[key:string]:Json|undefined}{return v&&typeof v==="object"&&!Array.isArray(v)?v:{};}
function documentRows(v:Json){return Array.isArray(v)?v.map(obj):[];}
function evidenceLink(url:string|null|undefined,label:string){return url&&/^https?:\/\//i.test(url)?<a href={url} target="_blank" rel="noreferrer" className="underline">{label}</a>:<span>{label}</span>;}
function issueLabel(m:PackageManifest){return m.package_identifier+" / "+m.issued_on+" / record "+m.version;}
export default async function PricingBasisPage({params}:{params:{id:string}}){
 await guardCapability("runRfp");
 if(await readDbRole()!=="phil")return <Card title="Pricing basis"><Empty>Only authorized estimating approvers may view or record frozen pricing evidence.</Empty></Card>;
 const db=rfpClient(createClient()),today=todayIso(),base="/bd/opportunities/"+params.id;
 const [o,r,d,m,v]=await Promise.all([
  db.from("bd_opportunities").select("id,name").eq("id",params.id).maybeSingle(),
  db.from("rfp_rounds").select("id,label").eq("opportunity_id",params.id).order("created_at",{ascending:false}),
  db.from("bd_precon_records").select("id,title,revision,status,source_url,actual_date,reference").eq("opportunity_id",params.id).eq("kind","document").order("title"),
  db.from("bd_package_manifests").select("*").eq("opportunity_id",params.id).order("issued_on",{ascending:false}).order("version",{ascending:false}),
  db.from("rfp_bid_versions").select("*").eq("opportunity_id",params.id).order("confirmed_at",{ascending:false}),
 ]);
 if(!o.data)notFound();
 const rounds=r.data??[],documents=d.data??[],manifests=m.data??[],versions=v.data??[],ids=rounds.map(x=>x.id);
 const [packages,bidders,deliveries,bases]=await Promise.all([
  ids.length?db.from("rfp_round_packages").select("round_id,package").in("round_id",ids):Promise.resolve(null),
  ids.length?db.from("rfp_bidders").select("id,round_id,package,firm,lines_confirmed_at").in("round_id",ids).order("firm"):Promise.resolve(null),
  manifests.length?db.from("bd_package_delivery_events").select("*").in("manifest_id",manifests.map(x=>x.id)):Promise.resolve(null),
  versions.length?db.from("bd_quote_pricing_basis").select("*").in("quote_version_id",versions.map(x=>x.id)):Promise.resolve(null),
 ]);
 const errors=[r.error,d.error,m.error,v.error,packages?.error,bidders?.error,deliveries?.error,bases?.error].filter(Boolean);
 const eligibleDocs=documents.filter(x=>["verified","superseded"].includes(x.status)&&x.revision?.trim()&&x.source_url);
 const docsById=new Map(documents.map(x=>[x.id,x]));
 const manifestById=new Map(manifests.map(x=>[x.id,x]));
 const quoteBasis=new Map((bases?.data??[]).map(x=>[x.quote_version_id,x]));
 const bidderRows=bidders?.data??[],events=deliveries?.data??[];
 return <div className="space-y-6"><header><TextLink href={base+"/sourcing"}>Back to sourcing</TextLink><h1 className="mt-2 text-2xl font-semibold">Issued packages and quote pricing basis</h1><p className="text-sm text-muted-foreground">Record the exact reference documents actually distributed, retain revisions and acknowledgments, and tie each confirmed quote to its documented issue. This workspace records evidence only; it never sends a package or changes carried pricing.</p></header>
 {errors.length?<Card><p role="alert" className="text-sm text-destructive">Pricing basis data unavailable. Verify migration 0115 and access before reviewing package coverage.</p></Card>:<>
 <section className="grid gap-3 sm:grid-cols-3">{[{label:"Issued package records",n:manifests.length},{label:"Confirmed quote revisions",n:versions.length},{label:"Quote revisions without verified basis",n:versions.filter(x=>!quoteBasis.has(x.id)).length}].map(x=><div key={x.label} className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">{x.label}</p><strong className="text-2xl">{x.n}</strong></div>)}</section>
 {!rounds.length?<Card><Empty>No RFP rounds. Create a bid round in sourcing before recording issues.</Empty></Card>:rounds.map(round=><Card key={round.id} title={round.label}>
 {(packages?.data??[]).filter(x=>x.round_id===round.id).map(p=>{
  const issued=manifests.filter(x=>x.round_id===round.id&&x.package===p.package);
  const firms=bidderRows.filter(x=>x.round_id===round.id&&x.package===p.package);
  return <section key={p.package} className="space-y-4 border-t py-4"><h3 className="text-base font-semibold">{p.package}</h3>
  {issued.length?issued.map(manifest=><details key={manifest.id} className="rounded-lg border p-3"><summary className="cursor-pointer font-medium">{issueLabel(manifest)}</summary><div className="mt-3 space-y-3 text-sm"><p>{evidenceLink(manifest.evidence_url,"Issue evidence")}</p><ul className="space-y-1">{documentRows(manifest.documents).map((doc,i)=><li key={String(doc.id??i)}>{String(doc.title)} / rev {String(doc.revision)} {typeof doc.source_url==="string"&&evidenceLink(doc.source_url,"source")} {docsById.get(String(doc.id))?.status==="superseded"&&<span className="font-medium text-amber-700 dark:text-amber-300">Superseded in current register</span>}</li>)}</ul><div className="space-y-3 border-t pt-3"><h4 className="font-semibold">Bidder distribution and acknowledgment</h4>{firms.length?firms.map(firm=>{
   const sent=events.find(e=>e.manifest_id===manifest.id&&e.bidder_id===firm.id&&e.kind==="sent"),ack=events.find(e=>e.manifest_id===manifest.id&&e.bidder_id===firm.id&&e.kind==="acknowledged");
   const kind=sent?"acknowledged":"sent";
   return <div key={firm.id} className="rounded-md border p-3"><p className="font-medium">{firm.firm}</p><p className="mt-1 text-xs text-muted-foreground">{sent?evidenceLink(sent.evidence_url,"Sent "+sent.occurred_on):"No send evidence"} / {ack?evidenceLink(ack.evidence_url,"Acknowledged "+ack.occurred_on):"No acknowledgment evidence"}</p>{!ack&&<details className="mt-2"><summary className="cursor-pointer text-xs font-medium">Record {kind==="sent"?"send":"acknowledgment"} evidence</summary><ActionForm action={recordDelivery.bind(null,params.id,manifest.id,firm.id,kind)} submitLabel="Record evidence" className="mt-3 space-y-3"><Field label="Actual date" htmlFor={manifest.id+firm.id+"-date"} required><Input id={manifest.id+firm.id+"-date"} name="date" type="date" max={today} min={sent?.occurred_on??manifest.issued_on} required/></Field><Field label="Source URL" htmlFor={manifest.id+firm.id+"-evidence"} required><Input id={manifest.id+firm.id+"-evidence"} name="evidence" type="url" required/></Field><label className="flex gap-2 text-xs"><input type="checkbox" name="confirm" required/> I reviewed the evidence and this event already occurred.</label></ActionForm></details>}</div>;
  }):<Empty>No bidder records in this package.</Empty>}</div></div></details>):<Empty>No recorded issued manifest. Do not assume the current drawing register is the bidder&apos;s pricing basis.</Empty>}
  <details className="rounded-lg border p-4"><summary className="cursor-pointer text-sm font-medium">Record a new actual issue / addendum</summary>{!eligibleDocs.length?<p className="mt-3 text-sm text-muted-foreground">Verify document revisions with source links first in <Link href={base+"/registers?kind=document"} className="underline">Documents & RFIs</Link>.</p>:<ActionForm action={recordManifest.bind(null,params.id,round.id,p.package)} submitLabel="Freeze issued manifest" className="mt-3 space-y-3"><p className="text-xs text-muted-foreground">Select the exact complete reference list actually issued, including older retained revisions where applicable. Do not select proposed or missing documents.</p><div className="grid gap-3 sm:grid-cols-2"><Field label="Actual package ID or addendum ID" htmlFor={round.id+p.package+"-identifier"} required><Input id={round.id+p.package+"-identifier"} name="identifier" required/></Field><Field label="Issue date" htmlFor={round.id+p.package+"-issued"} required><Input id={round.id+p.package+"-issued"} name="date" type="date" max={today} required/></Field><Field label="Issue evidence URL" htmlFor={round.id+p.package+"-evidence"} required className="sm:col-span-2"><Input id={round.id+p.package+"-evidence"} name="evidence" type="url" required/></Field></div><fieldset className="max-h-64 space-y-2 overflow-y-auto rounded border p-3"><legend className="text-xs font-medium">Exact document revisions</legend>{eligibleDocs.map(doc=><label key={doc.id} className="flex items-start gap-2 text-xs"><input type="checkbox" name="document" value={doc.id}/><span>{doc.title} / rev {doc.revision} / {doc.status} {doc.actual_date??""}</span></label>)}</fieldset><label className="flex gap-2 text-xs"><input type="checkbox" name="confirm" required/> This is the full reference list actually issued. Record it permanently without sending anything.</label></ActionForm>}</details>
  </section>;
 })}{!(packages?.data??[]).some(p=>p.round_id===round.id)&&<Empty>No packages configured for this round.</Empty>}</Card>)}
 <Card title="Confirmed quote revision basis">{!versions.length?<Empty>No confirmed quote revisions yet.</Empty>:<div className="space-y-3">{versions.map(v=>{
  const b=obj(obj(v.snapshot).bidder),pkg=String(b.package??""),firm=String(b.firm??"Unknown firm");
  const candidates=manifests.filter(m=>m.round_id===v.round_id&&m.package===pkg&&m.issued_on<=v.confirmed_at.slice(0,10));
  const allIssues=manifests.filter(m=>m.round_id===v.round_id&&m.package===pkg);
  const basis=quoteBasis.get(v.id),selected=basis?manifestById.get(basis.manifest_id):undefined;
  const newer=selected&&allIssues.some(m=>m.issued_on>selected.issued_on||(m.issued_on===selected.issued_on&&m.version>selected.version));
  const hasSuperseded=selected&&documentRows(selected.documents).some(d=>docsById.get(String(d.id))?.status==="superseded");
  return <article key={v.id} className="rounded-lg border p-4"><div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-medium">{firm} / {pkg}</h3><p className="text-xs text-muted-foreground">Confirmed {v.confirmed_at.slice(0,10)} / {String(b.source_file_name??"Source quote")}</p></div><span className={selected&&!newer&&!hasSuperseded?"text-xs font-medium text-green-700 dark:text-green-300":"text-xs font-medium text-amber-700 dark:text-amber-300"}>{!selected?"Unknown pricing basis":newer||hasSuperseded?"Review revision impact":"Recorded issue basis"}</span></div>{selected?<p className="mt-2 text-sm">{issueLabel(selected)} / {evidenceLink(basis?.evidence_url,"Returned quote evidence")}</p>:candidates.length?<ActionForm action={recordQuoteBasis.bind(null,params.id,v.id)} submitLabel="Record confirmed basis" className="mt-3 space-y-3"><Field label="Exact issued package" htmlFor={v.id+"-manifest"} required><Select id={v.id+"-manifest"} name="manifest" options={candidates.map(x=>({value:x.id,label:issueLabel(x)}))} blank="Select documented issue" required/></Field><Field label="Returned quote or written confirmation URL" htmlFor={v.id+"-source"} required><Input id={v.id+"-source"} name="evidence" type="url" required/></Field><label className="flex gap-2 text-xs"><input type="checkbox" name="confirm" required/> The returned quote explicitly establishes this basis. No carry selection is being approved.</label></ActionForm>:<p className="mt-2 text-xs text-muted-foreground">No matching recorded issue available for this quote. Verify the original package evidence rather than inferring it.</p>}</article>;
 })}</div>}</Card>
 </>}</div>;
}
