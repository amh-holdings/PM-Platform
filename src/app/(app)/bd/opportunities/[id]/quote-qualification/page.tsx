import Link from "next/link";
import {notFound} from "next/navigation";
import {bdClient} from "@/lib/bd-db";
import {rfpClient} from "@/lib/rfp-db";
import {createClient} from "@/lib/supabase/server";
import {guardCapability} from "@/lib/roles-server";
import {ActionForm} from "../../../_components/action-form";
import {Card,Empty} from "../../../_components/fields";
import {reviewQuoteVendor} from "./actions";
const control="mt-1 block w-full rounded border bg-background p-2 text-sm";
export default async function QuoteQualification({params}:{params:{id:string}}){
 await guardCapability("transferBdToProject");
 const supabase=createClient(),db=bdClient(supabase);
 const [opp,company,quotes,reviews]=await Promise.all([
  db.from("bd_opportunities").select("name").eq("id",params.id).maybeSingle(),
  db.rpc("opportunity_operating_company",{p_opportunity:params.id}),
  rfpClient(supabase).from("rfp_bid_versions").select("*").eq("opportunity_id",params.id).order("confirmed_at",{ascending:false}),
  db.from("bd_quote_vendor_reviews").select("*").eq("opportunity_id",params.id).order("created_at",{ascending:false}),
 ]);
 if(!opp.data)notFound();
 if(company.error||quotes.error||reviews.error)return <Card><Empty>Qualification records unavailable.</Empty></Card>;
 const vendorResult=await db.from("bd_vendor_revisions").select("*").eq("operating_company",company.data).order("created_at",{ascending:false}).order("id",{ascending:false});
 if(vendorResult.error)return <Card><Empty>Vendor library unavailable.</Empty></Card>;
 const vendorRows=vendorResult.data;
 const qualified=vendorRows.filter((vendor,index)=>vendorRows.findIndex(v=>v.vendor_key===vendor.vendor_key)===index&&vendor.status==="reviewed"&&vendor.qualification_scope&&vendor.qualification_expires_on);
 const quoteLabel=(snapshot:unknown)=>{
  const bid=(snapshot as {bidder?:{firm?:string;package?:string}})?.bidder;
  return (bid?.firm??"Vendor")+" · "+(bid?.package??"Scope");
 };
 return <main className="space-y-5">
  <Link href={"/bd/opportunities/"+params.id+"/sourcing"} className="text-sm underline">Back to sourcing</Link>
  <h1 className="text-2xl font-semibold">Quote qualification and coverage</h1>
  <p className="text-sm text-muted-foreground">{opp.data.name} · {company.data} · Confirmed quote revisions and verified vendor scope</p>
  <Card title="Reviewed quotes">{!reviews.data.length?<Empty>No qualification reviews.</Empty>:reviews.data.map(review=><article key={review.id} className="rounded border p-3 text-sm">
   <strong>{quoteLabel(quotes.data.find(q=>q.id===review.quote_version_id)?.snapshot)} · Coverage {review.coverage_pct}%</strong>
   <p>{review.scope_gaps}</p><p>Valid through {review.valid_until} · <a href={review.review_source} className="underline">Review evidence</a></p>
  </article>)}</Card>
  <Card title="Review confirmed quote">
   <Link className="text-sm underline" href={"/bd/commercial-controls/vendors?company="+company.data}>Manage company vendor qualification</Link>
   {!qualified.length||!quotes.data.length?<Empty>A current qualification and confirmed quote revision are required.</Empty>:
   <ActionForm action={reviewQuoteVendor.bind(null,params.id)} submitLabel="Save quote coverage review">
    <div className="grid gap-3 sm:grid-cols-2">
     <label className="text-sm">Confirmed quote revision<select name="quote" className={control} required><option value="">Choose quote</option>{quotes.data.map(q=><option key={q.id} value={q.id}>{quoteLabel(q.snapshot)} · {q.confirmed_at.slice(0,10)}</option>)}</select></label>
     <label className="text-sm">Qualified vendor revision<select name="vendor" className={control} required><option value="">Choose vendor</option>{qualified.map(v=><option key={v.id} value={v.id}>{v.legal_name} · {v.qualification_scope}</option>)}</select></label>
     <label className="text-sm">Reviewed scope coverage (%)<input name="coverage" type="number" min="0" max="100" step=".01" className={control} required/></label>
     <label className="text-sm">Quote valid through<input name="valid_until" type="date" className={control} required/></label>
     <label className="text-sm">Reviewed on<input name="reviewed_on" type="date" className={control} required/></label>
     <label className="text-sm">Evidence URL<input name="source" type="url" className={control} required/></label>
    </div>
    <label className="text-sm">Exclusions, gaps and reviewed applicability<textarea name="gaps" required maxLength={3000} className={control}/></label>
    <label className="flex gap-2 text-sm"><input name="confirm" type="checkbox" required/> Confirm vendor identity, current qualification and quote coverage.</label>
   </ActionForm>}
  </Card>
 </main>;
}
