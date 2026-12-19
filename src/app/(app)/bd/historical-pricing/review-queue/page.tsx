import Link from "next/link";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {guardCapability} from "@/lib/roles-server";
import {formatCurrency} from "@/lib/format";
import {ActionForm} from "../../_components/action-form";
import {Card,Empty} from "../../_components/fields";
import {stageRateReview,approveQueuedRate} from "../rates-actions";

const control="mt-1 block w-full rounded-md border bg-background p-2 text-sm";
export default async function RateReviewQueue(){
 await guardCapability("transferBdToProject");
 const db=bdClient(createClient());
 const batches=await db.from("bd_rate_review_batches").select("*").order("created_at",{ascending:false}).limit(20);
 if(batches.error)return <Card><Empty>Rate review queue unavailable.</Empty></Card>;
 const ids=batches.data.map(batch=>batch.id);
 const rows=ids.length?await db.from("bd_rate_review_rows").select("*").in("batch_id",ids).order("row_number").limit(1000):null;
 const rowIds=rows?.data?.map(row=>row.id)??[];
 const approvals=rowIds.length?await db.from("bd_rate_review_approvals").select("*").in("row_id",rowIds):null;
 if(rows?.error||approvals?.error)return <Card><Empty>Rate source rows unavailable.</Empty></Card>;
 return <main className="space-y-5">
  <Link href="/bd/historical-pricing/rates" className="text-sm underline">Reference library</Link>
  <h1 className="text-2xl font-semibold">Source rate review queue</h1>
  <p className="text-sm text-muted-foreground">Stage mixed source files. Invalid or duplicate rows remain in quarantine. Review the eligible scope, wage basis and ownership before publishing individual rows.</p>
  <Card title="Stage source file">
   <ActionForm action={stageRateReview} submitLabel="Stage for review">
    <div className="grid gap-3 sm:grid-cols-2">
     <label className="text-sm">Source company<select name="source_company" className={control}><option>AHC</option><option>AMH</option></select></label>
     <label className="text-sm">Original source URL<input name="source_url" type="url" className={control} required/></label>
     <label className="text-sm">Normalized rates CSV or XLSX<input name="file" type="file" accept=".csv,.xlsx" className={control} required/></label>
    </div>
   </ActionForm>
  </Card>
  <Card title="Retained sources and pending review">
   {!batches.data.length?<Empty>No staged source files.</Empty>:batches.data.map(batch=>{
    const batchRows=(rows?.data??[]).filter(row=>row.batch_id===batch.id);
    return <details key={batch.id} className="rounded border p-3" open>
     <summary className="cursor-pointer font-semibold">{batch.filename} · {batch.operating_company} · {batch.created_at.slice(0,10)}</summary>
     <p className="text-sm">{batchRows.filter(r=>r.normalized).length} valid · {batchRows.filter(r=>!r.normalized).length} quarantined</p>
     <a className="text-sm underline" href={batch.source_url}>Original source</a>
     {batchRows.map(row=>{
      const approval=approvals?.data?.find(a=>a.row_id===row.id);
      return <details key={row.id} className="my-2 rounded border p-2 text-sm">
       <summary className="cursor-pointer">Row {row.row_number} · {approval?"Published":row.normalized?"Review pending":"Quarantined"}{row.normalized&&" · "+row.normalized.line_code+" "+row.normalized.scope}</summary>
       {row.normalized?<div className="space-y-1"><p>{row.normalized.state} · {row.normalized.firm} · {row.normalized.bid_date} · {row.normalized.wage_basis}</p>
        <p>{formatCurrency(row.normalized.amount)} · {row.normalized.scale_quantity} {row.normalized.scale_basis} · {row.normalized.in_stats?"Benchmark candidate":"Excluded from statistics"}</p>
        <a className="underline" href={row.normalized.source_url}>{row.normalized.source_ref}</a></div>:<>
        <p className="text-destructive">{row.issues.join(" / ")}</p><p className="break-words">{row.raw_values.join(" | ")}</p></>}
       {row.normalized&&!approval&&<ActionForm action={approveQueuedRate.bind(null,row.id)} submitLabel="Publish reviewed observation">
        <label>Ownership and source review evidence URL<input name="review_source" type="url" className={control} required/></label>
        <label>Approved applicability and exclusions<textarea name="applicability" className={control} maxLength={2000} required/></label>
        <label>Approval expires<input name="expiry" type="date" className={control} required/></label>
        <label className="flex gap-2"><input name="confirm" type="checkbox" required/> Verified the original company, quote scope, wage basis, scale and applicability.</label>
       </ActionForm>}
      </details>;
     })}
    </details>;
   })}
  </Card>
 </main>;
}
