import { ActionForm } from "../../../_components/action-form";
import type { RequirementTemplate } from "@/lib/service-interconnection";
import { applyRequirementTemplate } from "./actions";

export function ApplicableRequirements({engagementId,permitId,authority,kind,templates,applied,unavailable}:{
  engagementId:string;permitId:string;authority:string;kind:"jurisdiction"|"utility";templates:RequirementTemplate[];applied:string[];unavailable?:boolean;
}){
  if(unavailable)return <p role="status" className="text-xs text-muted-foreground">Reviewed authority templates are currently unavailable.</p>;
  const matched=templates.filter(template=>template.kind===kind&&template.authority.trim().toLowerCase()===authority.trim().toLowerCase());
  if(!matched.length)return <p className="text-xs text-muted-foreground">No current reviewed template matches this authority. Review its requirements before adding checklist items.</p>;
  return <div className="rounded-md border bg-muted/20 p-3 space-y-3"><h3 className="font-semibold text-sm">Matching reviewed requirements</h3>{matched.map(template=><details className="rounded border bg-card p-3 text-sm" key={template.id}><summary className="cursor-pointer font-medium">{template.authority} · {template.revision} · {applied.includes(template.id)?"Applied":`${template.items.length} items available`}</summary><div className="mt-3 space-y-2"><p>{template.applicability}</p><p className="text-muted-foreground">Verified {template.verified_on} · Expires {template.expires_on}</p><a className="underline" href={template.source_url}>Authority source</a><ul className="space-y-1 list-disc pl-5">{template.items.map((item,index)=><li key={index}>{item.title} · {item.required?"Required":"Optional"}</li>)}</ul>{!applied.includes(template.id)&&<ActionForm action={applyRequirementTemplate.bind(null,engagementId,template.id)} submitLabel="Populate reviewed checklist"><input type="hidden" name="permit" value={permitId}/><label className="flex gap-2 items-start"><input type="checkbox" required name="confirm"/>Confirm the template applies to this project&apos;s application type and authority.</label></ActionForm>}</div></details>)}</div>;
}
