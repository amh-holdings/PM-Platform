import {readDbRole} from "@/lib/roles-server";
import {CompanyTemplate} from "./company-template";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import { clientProposalFromSnapshot } from "@/lib/bd-client-proposal";
import { REVISION_LABEL,EQUIPMENT_LABEL } from "@/lib/bd";
import { formatCurrency,formatDate } from "@/lib/format";
import { PrintButton } from "./print-button";
import Link from "next/link";
export default async function ProposalPrintPage({params}:{params:{id:string;draftId:string}}){
 const db=bdClient(createClient());
 const {data:d}=await db.from("bd_proposal_drafts").select("id,status,revision_type,equipment_basis,price,snapshot,created_at").eq("id",params.draftId).eq("opportunity_id",params.id).maybeSingle();
 if(!d)notFound();
 const doc=clientProposalFromSnapshot(d.snapshot),approved=["approved","submitted"].includes(d.status);
 if(!doc)return <div className="space-y-3"><Link href={`/bd/opportunities/${params.id}/proposals`} className="underline">Back to approvals</Link><p>This older snapshot has no frozen client-facing text. Use the original proposal file or prepare a new revision.</p></div>;
 const reviewer=await readDbRole()==="phil";
 const templates=reviewer?await db.from("bd_proposal_template_versions").select("*").is("owner_id",null).order("reviewed_at",{ascending:false}).limit(100):null;
 return <div className="space-y-4">
 <div className="flex flex-wrap items-center justify-between gap-3 print:hidden"><Link className="underline text-sm" href={`/bd/opportunities/${params.id}/proposals`}>Back to approvals</Link><PrintButton/></div>
 <CompanyTemplate opportunityId={params.id} draftId={params.draftId} reviewer={reviewer} versions={templates?.data??[]} approved={approved} fields={{PROJECT:doc.project,CLIENT:doc.client,LOCATION:doc.location,MW_DC:doc.mwDc==null?"":String(doc.mwDc),PRICE:formatCurrency(Number(d.price)),VALID_UNTIL:formatDate(doc.validity),SCOPE:doc.scope,SCHEDULE:doc.schedule,CLARIFICATIONS:doc.clarifications,EXCLUSIONS:doc.exclusions}}/>
 <p className="rounded-md border p-3 text-sm print:hidden">Price summary only. Use the client&apos;s required bid breakout and approved commercial terms before sending; the summary does not replace the governing proposal template.</p>
 <style>{`@media print { body * {visibility:hidden;} #bd-proposal-print, #bd-proposal-print * {visibility:visible;} #bd-proposal-print {position:absolute;left:0;top:0;width:100%;margin:0;padding:14mm;box-shadow:none;border:none;color:#111;background:white;} @page {size:letter;margin:0;} }`}</style>
 <article id="bd-proposal-print" className="mx-auto max-w-4xl rounded-lg border bg-white p-8 text-slate-900 shadow-sm sm:p-12">
 {!approved&&<p className="mb-5 border-2 border-red-600 p-3 text-center text-sm font-bold text-red-700">INTERNAL DRAFT - NOT APPROVED FOR DISTRIBUTION</p>}
 <header className="border-b-2 border-slate-900 pb-5"><p className="text-xs font-semibold uppercase tracking-widest">American Helios Constructors</p><h1 className="mt-3 text-3xl font-bold">EPC proposal summary</h1><p className="mt-2 text-lg">{doc.project}</p><p className="text-sm">{doc.client}{doc.location?` / ${doc.location}`:""}</p><p className="mt-2 text-sm text-slate-600">{REVISION_LABEL[d.revision_type as keyof typeof REVISION_LABEL]??d.revision_type} / Prepared {formatDate(d.created_at.slice(0,10))}</p></header>
 <section className="my-6 grid grid-cols-2 gap-5 border-b pb-5"><div><p className="text-xs uppercase tracking-wide text-slate-600">EPC price</p><p className="text-2xl font-bold">{formatCurrency(Number(d.price))}</p></div><div><p className="text-xs uppercase tracking-wide text-slate-600">Validity</p><p className="text-lg font-semibold">{formatDate(doc.validity)}</p></div>{doc.mwDc!=null&&<div><p className="text-xs text-slate-600">System size</p><p>{doc.mwDc} MW DC</p></div>}{doc.storageMwh!=null&&<div><p className="text-xs text-slate-600">Storage</p><p>{doc.storageMwh} MWh</p></div>}<div><p className="text-xs text-slate-600">Equipment basis</p><p>{EQUIPMENT_LABEL[d.equipment_basis as keyof typeof EQUIPMENT_LABEL]??d.equipment_basis}</p></div></section>
 {[["Scope of work",doc.scope],["Schedule basis",doc.schedule],["Clarifications",doc.clarifications],["Exclusions",doc.exclusions]].filter(([,value])=>value).map(([label,value])=><section key={label} className="mb-6 break-inside-avoid"><h2 className="mb-2 text-base font-semibold">{label}</h2><p className="whitespace-pre-wrap text-sm leading-relaxed">{value}</p></section>)}
 <footer className="border-t pt-4 text-xs text-slate-600">Pricing subject to the accompanying approved proposal documents and applicable executed agreement.</footer>
 </article></div>;
}
