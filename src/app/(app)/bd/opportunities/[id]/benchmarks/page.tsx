import {notFound} from "next/navigation";
import {createClient} from "@/lib/supabase/server";
import {guardCapability} from "@/lib/roles-server";
import {bdClient} from "@/lib/bd-db";
import {bidSheetClient,loadBidSheet} from "@/lib/bid-sheet-db";
import {benchmark,SCALE_BASES,twelveMonthsBefore} from "@/lib/bd-benchmarks";
import {priceLines,type Carry} from "@/lib/bid-sheet";
import {todayIso,normalizeState} from "@/lib/bd";
import {formatCurrency} from "@/lib/format";
import {Input} from "@/components/ui/input";
import {Card,Empty,Field,TextLink,tdClass,thClass} from "../../../_components/fields";
export default async function EstimateBenchmarksPage({params,searchParams}:{params:{id:string};searchParams:{wage?:string;mwac?:string}}){
 await guardCapability("runRfp");
 const supabase=createClient(),db=bdClient(supabase);
 const {data:opp}=await db.from("bd_opportunities").select("id,name,state,size_mw_dc").eq("id",params.id).maybeSingle();
 if(!opp)notFound();
 const state=normalizeState(opp.state),today=todayIso(),wage=(searchParams.wage??"").trim(),mwac=Number(searchParams.mwac??0);
 const [s,history]=await Promise.all([loadBidSheet(bidSheetClient(supabase),opp.id),state?db.from("bd_reference_rates").select("*").eq("state",state).eq("in_stats",true).gte("bid_date",twelveMonthsBefore(today)).lte("bid_date",today).limit(1000):Promise.resolve(null)]);
 const prices=s.sheet&&!s.error?priceLines(s.lines,s.bidders,(line,bidder)=>s.bids.find(b=>b.line_id===line&&b.bidder_id===bidder),s.sheet.default_carry as Carry):new Map();
 const rates=history?.data??[];
 return <div className="space-y-6"><div><TextLink href={`/bd/opportunities/${opp.id}/sourcing`}>Back to sourcing</TextLink><h1 className="mt-2 text-2xl font-semibold">Historical pricing</h1><p className="text-sm text-muted-foreground">{state??"State not set"} / {opp.size_mw_dc??"-"} MW DC. Compares carried costs with like-for-like historical observations, not the EPC sell price.</p></div>
 <Card title="Benchmark basis"><form className="grid gap-3 sm:grid-cols-3"><Field label="Exact wage basis" htmlFor="wage" required><Input name="wage" id="wage" defaultValue={wage} required/></Field><Field label="Verified MW AC (optional)" htmlFor="mwac"><Input id="mwac" name="mwac" type="number" step="any" min="0" defaultValue={searchParams.mwac??""}/></Field><button className="self-end rounded-md border px-3 py-2 text-sm">Compare estimate</button></form><p className="mt-3 text-xs text-muted-foreground">Uses recent same-state, same-code, same-wage records. Alternative scale bases are shown separately; choose the correct scope basis in review. A median is not an approved carry rate. Use the estimate review to carry pricing explicitly.</p><TextLink href="/bd/historical-pricing/rates">Manage reference observations</TextLink></Card>
 {s.error||history?.error?<Card><Empty>Estimate or rate records could not be loaded.</Empty></Card>:!state?<Card><Empty>Set the opportunity state before comparing.</Empty></Card>:!s.sheet?<Card><Empty>Start the bid sheet first.</Empty></Card>:!wage?<Card><Empty>Enter the confirmed wage basis.</Empty></Card>:<Card title="Line-level comparisons"><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b">{["Code / scope","Carried cost","Scale basis","Historical low / median / high","Comparison"].map(h=><th key={h} className={thClass}>{h}</th>)}</tr></thead><tbody>{s.lines.map(l=>{const current=prices.get(l.id)?.amount??null,qty=Number(l.qty??0),bases=[{basis:"mwdc",qty:Number(opp.size_mw_dc??0)},{basis:"mwac",qty:mwac},{basis:"site",qty:1},{basis:"lf",qty:l.uom.toUpperCase()==="LF"?qty:0}];const matched=bases.flatMap(b=>{const stats=benchmark(rates,{state,lineCode:l.code,basis:b.basis,quantity:b.qty,wageBasis:wage,today});return stats?[{...b,stats}]:[];});return <tr key={l.id} className="border-b"><td className={tdClass}>{l.code} / {l.name}</td><td className={tdClass}>{current==null?"Unpriced":formatCurrency(current)}</td><td className={tdClass}>{matched.length?matched.map(m=><div key={m.basis}>{SCALE_BASES.find(b=>b.value===m.basis)?.label} ({m.stats.count})</div>):"-"}</td><td className={tdClass}>{matched.length?matched.map(m=><div key={m.basis}>{formatCurrency(m.stats.low)} / {formatCurrency(m.stats.median)} / {formatCurrency(m.stats.high)}</div>):"No comparable history"}</td><td className={tdClass}>{matched.map(m=><div key={m.basis}>{current==null?"Needs pricing":current<m.stats.low?"Below range":current>m.stats.high?"Above range":"In range"}</div>)}</td></tr>})}</tbody></table></div></Card>}
 </div>;
}
