import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import {loadEngagementOpportunity} from "@/lib/rapid-engagement-opportunity";
import { formatCurrency } from "@/lib/format";
import { FEE_PURPOSES } from "@/lib/service-fees";
import { SERVICE_LABELS } from "@/lib/service-engagements";
import { ActionForm } from "../../../_components/action-form";
import {FeasibilityContext} from "../../../_components/feasibility-context";
import { Card, Empty } from "../../../_components/fields";
import { EngagementSettingsFields } from "../../settings-fields";
import { saveEngagementSettings } from "../../actions";
import PackageScope from "../package-scope";
import { Milestone } from "../legacy-dashboard";
import { SourceLibrary } from "../../../opportunities/[id]/takeoff/source-library";
import { takeoffClient } from "@/lib/takeoff-db";
import SourceReview from "../intake/source-review";
import BasisForm from "../intake/basis-form";
import {PROJECT_BASIS_TITLE,readProjectBasis} from "@/lib/rapid-project-basis";
import { TakeoffUploader } from "../../../opportunities/[id]/takeoff/takeoff-uploader";

export default async function WorkspacePage({params}: {params: {id: string; workspace: string}}) {
  const {id, workspace} = params;
  if (!["intake", "scope", "history", "proposal", "contract", "delivery", "settings"].includes(workspace)) notFound();
  const client = createClient(), db = bdClient(client), base = `/bd/engagements/${id}`;
  const result = await db.from("service_engagements").select("*").eq("id", id).maybeSingle();
  if (!result.data || result.data.engagement_type !== "rapid_precon") notFound();
  const engagement = result.data;
  const [opportunity,project]=await Promise.all([loadEngagementOpportunity(db,engagement),engagement.project_id?client.from("projects").select("id,name,dc_capacity_mw,zip_code").eq("id",engagement.project_id).maybeSingle():null]);
  const siteRecords=engagement.service_codes.some(code=>["engineering","feasibility","production"].includes(code));
  const opp = opportunity?.data, oppUrl = opp ? `/bd/opportunities/${opp.id}` : null;
  const title = {intake:"RFP intake",scope:"Scope development",history:"History",proposal:"Proposal",contract:"Contracted scope",delivery:"Delivery and reporting",settings:"Workspace settings"}[workspace];
  return <main className="space-y-5"><header><h1 className="text-3xl font-semibold tracking-tight">{title}</h1>{opp && <p className="mt-1 text-sm text-muted-foreground">{opp.name}</p>}</header>
    {workspace === "intake" && <><Card title="Project information"><dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">{[["Project",opp?.name??project?.data?.name],["County / state",[opp?.county,opp?.state].filter(Boolean).join(", ")||project?.data?.zip_code||null],["Solar DC (MW)",opp?.size_mw_dc??project?.data?.dc_capacity_mw],["Storage (MWh)",opp?.size_mwh],["Bid due",opp?.bid_due_date],["Decision expected",opp?.expected_decision_date]].map(([label,value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold">{value ?? "Pending"}</dd></div>)}</dl>{oppUrl && <Link className="mt-3 block text-sm underline" href={oppUrl}>Review opportunity information</Link>}</Card>{opp&&<><SourceLibrary opportunityId={opp.id}/><details className="rounded-xl border bg-card p-4"><summary className="cursor-pointer font-semibold">Upload RFP drawings and quantity documents</summary><div className="mt-3"><TakeoffUploader opportunityId={opp.id}/></div></details></>}{opp&&!siteRecords&&<ReviewSources id={id} opportunityId={opp.id}/>}<Intake opportunityId={opp?.id??null}/>{!opp&&<Card title="Site intake sources"><p className="text-sm text-muted-foreground">No unique opportunity is associated with this project. Review retained site evidence and source references.</p>{engagement.project_id&&<Link className="mt-3 block text-sm underline" href={`/projects/${engagement.project_id}/documents`}>Open existing project documents</Link>}</Card>}{siteRecords&&<ReviewedBasis id={id} opportunityId={opp?.id}/>}<Card title="Site intake evidence"><p className="text-sm text-muted-foreground">Retain the original source, revision and reviewed site findings before preparing feasibility or scope.</p>{siteRecords?<Link className="mt-3 block text-sm underline" href={base+"/engineering"}>Review site records and evidence</Link>:<Link className="mt-3 block text-sm underline" href={base+"/settings"}>Review applicable service selections</Link>}</Card></>}
    {workspace === "scope" && <><FeasibilityContext engagementId={id}/><Card title="Proposed services"><div className="grid gap-2 sm:grid-cols-2">{engagement.service_codes.map(code=><div key={code} className="rounded-md border p-3 text-sm font-medium">{code==="commercial"?"Scope and delivery authority":SERVICE_LABELS[code]}</div>)}</div><p className="mt-3 text-sm text-muted-foreground">Package review establishes a planning basis. Commercial and delivery authority require separate evidence.</p></Card><PackageScope engagement={engagement} mode="current"/></>}
    {workspace === "history" && <PackageScope engagement={engagement} mode="history"/>}
    {workspace === "proposal" && <><FeasibilityContext engagementId={id}/><ProfessionalProposals id={id}/><Card title="Proposal package"><p className="text-sm text-muted-foreground">Prepare and review the applicable fees, scope, schedule and proposal through the retained commercial approval workflows.</p><div className="mt-4 grid gap-2 sm:grid-cols-2">{[["Professional fees",base+"/fees"],["Proposed scope",base+"/scope"],["Integrated schedule",base+"/precon-schedule"],...(oppUrl?[["Owner proposal and estimate approval",oppUrl+"/proposals"]]:[])].map(([label,url])=><Link className="rounded-md border p-3 text-sm font-medium hover:bg-muted" key={label} href={url}>{label} →</Link>)}</div></Card></>}
    {workspace === "contract" && <><FeasibilityContext engagementId={id}/><ContractCommitments id={id}/><Card title="Agreement and authority"><p className="text-sm text-muted-foreground">Review the commercial milestones and recorded agreement evidence before authorizing delivery.</p>{engagement.scope_source&&<a className="mt-3 block text-sm underline" href={engagement.scope_source}>Retained scope source</a>}<Link className="mt-3 block text-sm underline" href={base+"/fees"}>Review signed fee and deposit evidence</Link>{oppUrl&&<Link className="mt-3 block text-sm underline" href={oppUrl}>Review opportunity award and project linkage</Link>}</Card><Milestones id={id} service="commercial"/></>}
    {workspace === "delivery" && <><FeasibilityContext engagementId={id}/><Card title="Delivery workspaces"><div className="flex flex-wrap gap-3 text-sm">{engagement.service_codes.includes("oversight")&&<Link className="underline" href={base+"/oversight"}>Owner oversight</Link>}{engagement.service_codes.includes("reporting")&&<Link className="underline" href={base+"/handoff"}>Handoff review</Link>}{engagement.project_id&&<Link className="underline" href={`/projects/${engagement.project_id}/reports`}>Project reports</Link>}</div></Card><Milestones id={id}/></>}
    {workspace === "settings" && <Card title="Service selections"><ActionForm action={saveEngagementSettings.bind(null,id)} submitLabel="Save service selections"><EngagementSettingsFields settings={engagement}/></ActionForm></Card>}
  </main>;
}

async function Intake({opportunityId}: {opportunityId:string|null}) {
  const db = bdClient(createClient());
  const records = opportunityId ? await db.from("bd_precon_records").select("*").eq("opportunity_id", opportunityId).eq("kind", "document").order("updated_at",{ascending:false}) : null;
  return <Card title="RFP documents and revisions">{records?.error?<Empty>Document records unavailable.</Empty>:records?.data.length?<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b text-xs text-muted-foreground"><tr>{["Document","Revision","Status","Source"].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{records.data.map(row=><tr key={row.id} className="border-b"><td className="p-2 font-medium">{row.title}</td><td className="p-2">{row.revision??"Pending"}</td><td className="p-2 capitalize">{row.status}</td><td className="p-2">{row.source_url?<a href={row.source_url} className="underline">Source</a>:"Missing"}</td></tr>)}</tbody></table></div>:<Empty>No RFP documents registered. Add the current package or site evidence to establish a project basis.</Empty>}{opportunityId&&<Link href={`/bd/opportunities/${opportunityId}/registers?kind=document`} className="mt-3 block text-sm font-medium underline">Open document and RFI workspace →</Link>}</Card>;
}

async function Milestones({id,service}:{id:string;service?:string}) {
  const db=bdClient(createClient());
  const result=await db.from("service_engagement_milestones").select("*").eq("engagement_id",id).order("sequence");
  const engagement=await db.from("service_engagements").select("service_codes").eq("id",id).maybeSingle();
  const rows=(result.data??[]).filter(row=>engagement.data?.service_codes.includes(row.service_code)&&(!service||row.service_code===service));
  return <Card title="Delivery milestones">{result.error?<Empty>Milestone records unavailable.</Empty>:!rows.length?<Empty>No applicable milestones recorded.</Empty>:<div className="space-y-2">{rows.map(row=><Milestone key={row.milestone_key} row={row}/>)}</div>}</Card>;
}

async function ReviewSources({id,opportunityId}:{id:string;opportunityId:string}) {
 const result=await takeoffClient(createClient()).from("takeoff_sources").select("id,file_name").eq("opportunity_id",opportunityId).in("kind",["pdf","spreadsheet"]).order("created_at",{ascending:false});
 return <Card title="Review extracted information">{result.error?<Empty>Source review unavailable.</Empty>:<SourceReview engagementId={id} sources={result.data}/>}</Card>;
}

async function ReviewedBasis({id,opportunityId}:{id:string;opportunityId?:string}){
 const client=createClient(),db=bdClient(client);
 const sources=opportunityId?await takeoffClient(client).from("takeoff_sources").select("id,file_name,created_at").eq("opportunity_id",opportunityId).in("kind",["pdf","spreadsheet"]).order("created_at",{ascending:false}):null;
 const result=await db.from("engineering_site_records").select("*").eq("engagement_id",id).eq("kind","intake").eq("title",PROJECT_BASIS_TITLE).eq("status","verified").order("created_at",{ascending:false}).limit(1);
 const current=result.data?.[0];
 const newer=current?(sources?.data??[]).filter(source=>Date.parse(source.created_at)>Date.parse(current.created_at)):[];
 return <Card title="Reviewed project basis">{result.error?<Empty>Reviewed basis unavailable.</Empty>:<>{newer.length>0&&<div className="mb-4 rounded-lg border border-amber-300 p-3 text-sm"><p className="font-semibold">New source documents since the current review</p><ul className="mt-2 list-disc space-y-1 pl-5">{newer.map(source=><li key={source.id}>{source.file_name} · {source.created_at.slice(0,10)}</li>)}</ul><p className="mt-2 text-xs text-muted-foreground">Prepare source excerpts and review the affected fields before confirming a revised project basis.</p></div>}<BasisForm key={current?.id??"new"} id={id} current={current?readProjectBasis(current):null} revision={current?.revision} source={current?.source_url} sources={sources?.data??[]}/></>}</Card>;
}

async function ProfessionalProposals({id}:{id:string}) {
  const result=await bdClient(createClient()).from("service_fee_revisions").select("id,revision,purpose,fee_cents,status").eq("engagement_id",id).in("status",["approved","active"]).neq("purpose","free_screen").order("created_at",{ascending:false});
  return <Card title="Professional services proposals">{result.error?<Empty>Fee revisions unavailable.</Empty>:!result.data.length?<Empty>Approve a professional fee revision to prepare its proposal draft.</Empty>:<div className="space-y-2">{result.data.map(row=><div className="flex flex-wrap items-center justify-between gap-3 rounded border p-3" key={row.id}><div><p className="font-medium">{row.revision} · {FEE_PURPOSES[row.purpose]}</p><p className="text-sm text-muted-foreground">{formatCurrency(Number(row.fee_cents)/100)} · {row.status}</p></div><a className="text-sm font-medium underline" href={`/bd/engagements/${id}/proposal/${row.id}/pdf`}>Download proposal draft (PDF)</a></div>)}</div>}<p className="mt-3 text-sm text-muted-foreground">Drafts use the internally approved fee and its referenced service catalog. Review project-specific terms and scope before issue.</p></Card>;
}

async function ContractCommitments({id}:{id:string}) {
  const db=bdClient(createClient());
  const [fees,scopes]=await Promise.all([
    db.from("service_fee_revisions").select("id,revision,purpose,mode,term_months,fee_cents,catalog_version_id,scope_id").eq("engagement_id",id).eq("status","active").order("created_at",{ascending:false}),
    db.from("service_package_scopes").select("id,revision,delivery_start,review_source").eq("engagement_id",id),
  ]);
  if(fees.error||scopes.error)return <Card title="Professional service commitments"><Empty>Contract records unavailable.</Empty></Card>;
  if(!fees.data.length)return <Card title="Professional service commitments"><Empty>No active professional service fee. Record reviewed signed agreement and deposit evidence to establish the commitment.</Empty></Card>;
  const [catalogs,events]=await Promise.all([
    db.from("service_catalog_versions").select("id,name,revision,scope,deliverables,exclusions").in("id",fees.data.map(row=>row.catalog_version_id)),
    db.from("service_fee_events").select("revision_id,signed_proposal_url,deposit_url,created_at").in("revision_id",fees.data.map(row=>row.id)).eq("event","activate").order("created_at",{ascending:false}),
  ]);
  if(catalogs.error||events.error)return <Card title="Professional service commitments"><Empty>Commitment evidence unavailable.</Empty></Card>;
  const total=fees.data.reduce((sum,row)=>sum+Number(row.fee_cents),0);
  return <Card title="Professional service commitments"><div className="mb-4 rounded-lg bg-muted p-4"><p className="text-xs text-muted-foreground">Active professional service fees</p><p className="mt-1 text-2xl font-semibold tabular-nums">{formatCurrency(total/100)}</p></div><div className="space-y-3">{fees.data.map(row=>{
    const catalog=catalogs.data.find(item=>item.id===row.catalog_version_id);
    const evidence=events.data.find(item=>item.revision_id===row.id);
    const scope=scopes.data.find(item=>item.id===row.scope_id);
    return <details className="rounded-lg border p-3 text-sm" key={row.id}><summary className="cursor-pointer font-semibold">{row.revision} · {FEE_PURPOSES[row.purpose]} · {formatCurrency(Number(row.fee_cents)/100)}</summary><div className="mt-3 space-y-2"><p>{row.mode==="retainer"?`Portfolio retainer / ${row.term_months} months`:"Fixed fee"}</p>{evidence?.signed_proposal_url&&evidence.deposit_url?<div className="flex flex-wrap gap-3"><a className="underline" href={evidence.signed_proposal_url}>Signed agreement evidence</a><a className="underline" href={evidence.deposit_url}>Deposit evidence</a><span className="text-muted-foreground">Recorded {evidence.created_at.slice(0,10)}</span></div>:<p className="text-amber-700">Signed agreement and deposit evidence require review.</p>}{scope&&<p>Scope {scope.revision} · Delivery start {scope.delivery_start??"Pending"} · <a href={scope.review_source} className="underline">Scope review source</a></p>}{catalog?<dl className="space-y-2"><dt className="font-medium">{catalog.name} / {catalog.revision}</dt><dd className="whitespace-pre-wrap">{catalog.scope}</dd><dt className="font-medium">Deliverables</dt><dd className="whitespace-pre-wrap">{catalog.deliverables}</dd><dt className="font-medium">Exclusions</dt><dd className="whitespace-pre-wrap">{catalog.exclusions}</dd></dl>:<p>Catalog scope unavailable.</p>}</div></details>;
  })}</div></Card>;
}
