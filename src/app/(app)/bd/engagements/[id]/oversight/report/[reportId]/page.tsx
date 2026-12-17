import Link from "next/link";
import { notFound } from "next/navigation";
import { bdClient } from "@/lib/bd-db";
import { OVERSIGHT_KINDS, RESPONSIBILITIES, type OwnerReportEntry } from "@/lib/owner-representation";
import { createClient } from "@/lib/supabase/server";
import { PrintButton } from "../../../../../opportunities/[id]/proposals/[draftId]/print/print-button";

export default async function ReviewedOwnerReport({params}:{params:{id:string;reportId:string}}){
  const db=bdClient(createClient());
  const {data}=await db.from("owner_rep_reports").select("title,period_start,period_end,report_json")
    .eq("engagement_id",params.id).eq("id",params.reportId).maybeSingle();
  if(!data)notFound();
  const snapshot=data.report_json as {entries:OwnerReportEntry[]};
  return <div className="space-y-4">
    <div className="flex justify-between gap-3 print:hidden"><Link href={"/bd/engagements/"+params.id+"/oversight"} className="underline">Owner oversight</Link><PrintButton/></div>
    <style>{`@media print {body * {visibility:hidden;} #owner-report,#owner-report * {visibility:visible;} #owner-report {position:absolute;left:0;top:0;width:100%;max-width:none;border:0;color:#111;background:white;} }`}</style>
    <article id="owner-report" className="mx-auto max-w-4xl rounded-lg border bg-white p-6 text-slate-900 sm:p-10">
      <header className="border-b pb-5">
        <h1 className="text-3xl font-semibold">{data.title}</h1>
        <p className="mt-2">{data.period_start} through {data.period_end}</p>
      </header>
      <ul className="divide-y">{snapshot.entries.map((entry,index)=><li key={index} className="break-inside-avoid space-y-2 py-4">
        <h2 className="font-semibold">{OVERSIGHT_KINDS[entry.kind]} / {entry.date}</h2>
        <p className="text-sm">{RESPONSIBILITIES[entry.responsibility]} responsibility{entry.due_on?" / Follow-up "+entry.due_on:""}</p>
        {entry.progress!==null&&<p className="text-sm">Observed progress {entry.progress}%</p>}
        {entry.baseline_on&&<p className="text-sm">Baseline {entry.baseline_on} / Forecast {entry.forecast_on}</p>}
        <p className="whitespace-pre-wrap">{entry.summary}</p>
      </li>)}</ul>
      <footer className="border-t pt-3 text-sm">Recommendations are advisory. Owner decisions appear as recorded events.</footer>
    </article>
  </div>;
}
