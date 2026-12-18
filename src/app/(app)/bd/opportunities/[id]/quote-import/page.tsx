import { notFound } from "next/navigation";
import { guardCapability } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import { rfpClient } from "@/lib/rfp-db";
import { bidSheetClient } from "@/lib/bid-sheet-db";
import { bdClient } from "@/lib/bd-db";
import { formatCurrency,formatDate } from "@/lib/format";
import { ActionForm } from "../../../_components/action-form";
import { Card,Empty,Select,TextLink,tdClass,thClass } from "../../../_components/fields";
import { importConfirmedQuote } from "../../../quote-import-actions";

export default async function QuoteImportPage({params,searchParams}:{params:{id:string};searchParams:{bidder?:string}}){
  await guardCapability("runRfp");
  const supabase=createClient(),db=rfpClient(supabase),bs=bidSheetClient(supabase);
  const {data:opp}=await db.from("bd_opportunities").select("id,name").eq("id",params.id).maybeSingle();
  if(!opp)notFound();
  const [rounds,sheet]=await Promise.all([db.from("rfp_rounds").select("id,label").eq("opportunity_id",opp.id),bs.from("bid_sheets").select("id").eq("opportunity_id",opp.id).maybeSingle()]);
  const roundIds=(rounds.data??[]).map(r=>r.id);
  const bidders=roundIds.length?await db.from("rfp_bidders").select("*").in("round_id",roundIds).in("status",["received","carried"]).not("lines_confirmed_at","is",null):null;
  const [lines,imports]=sheet.data?await Promise.all([bs.from("bid_sheet_lines").select("id,code,name,qty,uom").eq("sheet_id",sheet.data.id).order("sort"),bdClient(supabase).from("bd_quote_imports").select("source_rfp_bidder_id,imported_at").eq("sheet_id",sheet.data.id)]):[null,null];
  const selected=(bidders?.data??[]).find(b=>b.id===searchParams.bidder);
  const quote=selected?await db.from("rfp_bid_lines").select("*").eq("bidder_id",selected.id).order("sort_order"):null;
  const imported=new Set((imports?.data??[]).map(i=>i.source_rfp_bidder_id));
  const eligible=(bidders?.data??[]).filter(b=>!imported.has(b.id));
  const priced=(quote?.data??[]).filter(l=>l.amount!==null);
  const options=[{value:"skip",label:"Skip explicitly (not in estimate)"},...(lines?.data??[]).map(l=>({value:l.id,label:`${l.code} ${l.name} (${l.qty??"-"} ${l.uom})`}))];
  const error=rounds.error||sheet.error||bidders?.error||lines?.error||imports?.error||quote?.error;
  return <div className="space-y-6"><div><TextLink href={`/bd/opportunities/${opp.id}`}>Back to opportunity</TextLink><h1 className="mt-2 text-2xl font-semibold">{opp.name} - Import confirmed quote</h1><p className="text-sm text-muted-foreground">Map source pricing to the estimate once. No automatic carry decisions, scope overrides or changes to submitted proposals.</p><TextLink href={`/bd/opportunities/${opp.id}/quote-qualification`}>Review vendor qualification and quote coverage</TextLink></div>
    {error?<Card><Empty>Quote import unavailable. Check migration 0109 and database access.</Empty></Card>:!sheet.data?<Card><Empty><TextLink href={`/bd/opportunities/${opp.id}/bid-sheet`}>Start the bid sheet</TextLink> before importing prices.</Empty></Card>:<>
    <Card title="Confirmed quotes">{!eligible.length?<Empty>No confirmed, unimported quotes. <TextLink href={`/rfp?opportunity=${opp.id}`}>Manage bid rounds</TextLink>.</Empty>:<div className="divide-y">{eligible.map(b=><div key={b.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><span>{b.firm} / {b.package} / {(rounds.data??[]).find(r=>r.id===b.round_id)?.label}</span><TextLink href={`/bd/opportunities/${opp.id}/quote-import?bidder=${b.id}`}>Map prices</TextLink></div>)}</div>}{imported.size>0&&<p className="mt-3 text-xs text-muted-foreground">{imported.size} quote(s) already imported. Reconcile older pricing in the estimate before importing a new-round revision.</p>}</Card>
    {selected&&!imported.has(selected.id)&&<Card title={`Map ${selected.firm} / ${selected.package}`}>{!priced.length?<Empty>No priced lines.</Empty>:<ActionForm action={importConfirmedQuote.bind(null,opp.id,selected.id)} submitLabel="Import mapped pricing"><p className="text-sm text-muted-foreground">Confirmed {selected.lines_confirmed_at?formatDate(selected.lines_confirmed_at.slice(0,10)):"-"} / {selected.source_file_name??"Source quote"}. Review quantity basis before mapping. Blank prices stay unpriced; skipped lines are recorded in the import snapshot.</p><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b">{["Source description","Quantity / unit","Amount","Estimate line"].map(h=><th key={h} className={thClass}>{h}</th>)}</tr></thead><tbody>{priced.map(l=><tr key={l.id} className="border-b"><td className={tdClass}>{l.description}<div className="text-xs text-muted-foreground">{l.source_ref}</div></td><td className={tdClass}>{l.quantity??"-"} {l.unit??""}</td><td className={tdClass}>{formatCurrency(Number(l.amount))}</td><td className={tdClass}><Select name={`map_${l.id}`} required blank="Choose line or skip" options={options}/></td></tr>)}</tbody></table></div><label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm_mapping" required/> I reviewed the source scope, quantities, line totals and exclusions. Imported pricing is a candidate estimate, not approval to carry a bidder.</label></ActionForm>}</Card>}
    </>}
  </div>;
}
