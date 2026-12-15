import { guardCapability } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import { rfpClient } from "@/lib/rfp-db";
import type { Json } from "@/lib/database.types";
import { formatCurrency } from "@/lib/format";
import { Card,Empty,TextLink,tdClass,thClass } from "../../_components/fields";
function obj(v:Json|undefined):{[k:string]:Json|undefined}{return v&&typeof v==="object"&&!Array.isArray(v)?v:{};}
export default async function QuoteVersionsPage(){
 await guardCapability("runRfp");
 const result=await rfpClient(createClient()).from("rfp_bid_versions").select("*").order("confirmed_at",{ascending:false}).limit(200);
 return <div className="space-y-6"><div><TextLink href="/bd/historical-pricing">Historical pricing</TextLink><h1 className="mt-2 text-2xl font-semibold">Confirmed quote revisions</h1><p className="text-sm text-muted-foreground">Archived confirmed quote revisions, including superseded pricing. Dates are confirmation dates, not necessarily original quote dates. Latest 200 revisions.</p></div>
 {result.error?<Card><Empty>Quote version history unavailable. Check migration 0113.</Empty></Card>:!result.data?.length?<Card><Empty>No confirmed revisions captured.</Empty></Card>:result.data.map(v=>{const snapshot=obj(v.snapshot),bidder=obj(snapshot.bidder),round=obj(snapshot.round),lines=Array.isArray(snapshot.lines)?snapshot.lines.map(obj):[];return <Card key={v.id} title={`${String(bidder.firm??"Bidder")} / ${String(round.label??"Bid round")}`}><p className="text-sm text-muted-foreground">{v.confirmed_at.slice(0,10)} / {String(bidder.source_file_name??"Source quote")}{v.opportunity_id&&<> / <TextLink href={`/bd/opportunities/${v.opportunity_id}`}>Opportunity</TextLink></>}</p><details className="mt-3"><summary className="cursor-pointer text-sm">View {lines.length} frozen source lines</summary><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr>{["Description","Package","Qty / unit","Amount","Source"].map(h=><th key={h} className={thClass}>{h}</th>)}</tr></thead><tbody>{lines.map((l,i)=><tr key={i} className="border-b"><td className={tdClass}>{String(l.description??"")}</td><td className={tdClass}>{String(l.package??"")}</td><td className={tdClass}>{String(l.quantity??"-")} {String(l.unit??"")}</td><td className={tdClass}>{l.amount==null?"-":formatCurrency(Number(l.amount))}</td><td className={tdClass}>{String(l.source_ref??"")}</td></tr>)}</tbody></table></div></details></Card>})}</div>;
}
