import Link from "next/link";
import {notFound} from "next/navigation";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {ActionForm} from "../../../_components/action-form";
import {Card,Empty} from "../../../_components/fields";
import {addRequirementTemplate,applyRequirementTemplate} from "./actions";
import TemplateItems from "./template-items";
const control="mt-1 block w-full rounded border bg-background p-2 text-sm";

export default async function RequirementsPage({params}:{params:{id:string}}){
 const db=bdClient(createClient()),engagement=await db.from("service_engagements").select("operating_company,service_codes").eq("id",params.id).maybeSingle();
 if(!engagement.data?.service_codes.includes("permitting"))notFound();
 const [templates,permits]=await Promise.all([
  db.from("service_requirement_templates").select("*").eq("operating_company",engagement.data.operating_company).order("authority"),
  db.from("service_permits").select("id,identifier,title,jurisdiction,status").eq("engagement_id",params.id),
 ]);
 if(templates.error||permits.error)return <Card><Empty>Requirement templates unavailable.</Empty></Card>;
 const applications=permits.data.length?await db.from("service_requirement_template_applications").select("*").in("permit_id",permits.data.map(p=>p.id)):null;
 if(applications?.error)return <Card><Empty>Template application history unavailable.</Empty></Card>;
 const candidatePermits=permits.data.filter(p=>p.status==="research");
 return <main className="space-y-5">
  <div className="flex gap-3 text-sm"><Link className="underline" href={"/bd/engagements/"+params.id+"/permits"}>Permit register</Link><Link className="underline" href={"/bd/engagements/"+params.id+"/interconnection"}>Interconnection</Link></div>
  <h1 className="text-2xl font-semibold">Jurisdiction and utility requirements</h1>
  <Card title={engagement.data.operating_company+" reviewed templates"}>
   {!templates.data.length?<Empty>No verified reusable requirement templates.</Empty>:templates.data.map(template=><details key={template.id} className="rounded border p-3 text-sm">
    <summary className="cursor-pointer font-semibold">{template.authority} · {template.kind} · {template.revision}</summary>
    <p>{template.applicability}</p><p>Verified {template.verified_on} · Recheck {template.expires_on} · <a className="underline" href={template.source_url}>Source</a></p>
    <ul className="list-inside list-disc">{template.items.map((item,i)=><li key={i}>{item.title} · {item.required?"Required":"Optional"}</li>)}</ul>
    {(applications?.data??[]).filter(application=>application.template_id===template.id).map(application=><p key={application.permit_id}>Applied to {permits.data.find(p=>p.id===application.permit_id)?.identifier} · {application.applied_at.slice(0,10)}</p>)}
    {!!candidatePermits.length&&<ActionForm action={applyRequirementTemplate.bind(null,params.id,template.id)} submitLabel="Apply reviewed requirements">
      <label>Research-stage application<select name="permit" className={control} required><option value="">Choose application</option>{candidatePermits.map(permit=><option key={permit.id} value={permit.id}>{permit.identifier} · {permit.jurisdiction}</option>)}</select></label>
      <label className="flex gap-2"><input type="checkbox" name="confirm" required/> Confirm current jurisdiction or utility and application applicability.</label>
    </ActionForm>}
   </details>)}
  </Card>
  <Card title="Register verified requirement revision">
   <ActionForm action={addRequirementTemplate.bind(null,params.id)} submitLabel="Save requirement version">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
     <label className="text-sm">Authority type<select name="kind" className={control}><option value="jurisdiction">Jurisdiction</option><option value="utility">Utility</option></select></label>
     {[
      ["authority","Jurisdiction or utility name","text"],["revision","Revision","text"],["source","Requirements source URL","url"],
      ["verified","Verified on","date"],["expires","Recheck / expires","date"],
     ].map(([name,label,type])=><label key={name} className="text-sm">{label}<input name={name} type={type} required className={control}/></label>)}
    </div>
    <label className="text-sm">Applicable application types and exclusions<textarea name="applicability" required maxLength={1500} className={control}/></label>
    <TemplateItems/>
   </ActionForm>
  </Card>
 </main>;
}
