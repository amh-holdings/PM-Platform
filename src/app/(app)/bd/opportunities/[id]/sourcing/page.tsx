import Link from "next/link";
import {notFound} from "next/navigation";
import {ArrowRight,Users,FileCheck2,CalendarClock} from "lucide-react";
import {Button} from "@/components/ui/button";
import {createClient} from "@/lib/supabase/server";
import {guardCapability} from "@/lib/roles-server";
import {rfpClient} from "@/lib/rfp-db";
import {formatCurrency,formatDate} from "@/lib/format";
import {todayIso,addDays} from "@/lib/bd";

export default async function SourcingPage({params}:{params:{id:string}}){
 await guardCapability("runRfp");
 const db=rfpClient(createClient()),base="/bd/opportunities/"+params.id;
 const [o,r]=await Promise.all([db.from("bd_opportunities").select("id,name").eq("id",params.id).maybeSingle(),db.from("rfp_rounds").select("*").eq("opportunity_id",params.id).order("due_date")]);
 if(!o.data)notFound();
 const rounds=r.data??[];
 const result=rounds.length?await db.from("rfp_bidders").select("*").in("round_id",rounds.map(x=>x.id)).order("firm"):null;
 const quotes=result?.data??[],today=todayIso(),soon=addDays(today,30);
 const confirmed=quotes.filter(q=>q.lines_confirmed_at&&["received","carried"].includes(q.status));
 const expiring=quotes.filter(q=>["received","carried"].includes(q.status)&&q.validity_date&&q.validity_date<=soon&&rounds.some(r=>r.id===q.round_id&&r.status==="open"));
 const error=!!(r.error||result?.error);
 return <div className="space-y-5"><header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Subcontractor & supplier pricing</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Sourcing workspace</h1><p className="mt-1 text-sm text-muted-foreground">Manage bid rounds, verify returned quotes and map pricing into the estimate.</p></div><div className="flex gap-2"><Button asChild variant="outline"><Link href={base+"/quote-import"}>Import confirmed pricing</Link></Button><Button asChild><Link href={"/rfp?opportunity="+params.id}>Manage RFPs <ArrowRight className="ml-2 h-4 w-4"/></Link></Button></div></header>
 <div className="grid gap-3 sm:grid-cols-3">{[{label:"Bidder records",value:quotes.length,Icon:Users},{label:"Confirmed quotes",value:confirmed.length,Icon:FileCheck2},{label:"Expired / due within 30 days",value:expiring.length,Icon:CalendarClock}].map(({label,value,Icon})=><div key={label} className="rounded-xl border bg-card p-4"><Icon className="h-5 w-5 text-blue-600"/><p className="mt-3 text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{error?"-":value}</p></div>)}</div>
 {error?<p role="alert" className="rounded-xl border p-5 text-sm text-muted-foreground">Some sourcing records are unavailable. Check access before reviewing bids.</p>:!rounds.length?<div className="rounded-xl border border-dashed bg-card p-8 text-center"><h2 className="font-semibold">No bid rounds yet</h2><p className="mt-2 text-sm text-muted-foreground">Create a bid round when the package is ready. Existing bid-sheet pricing remains separate until confirmed quotes are mapped.</p><Button asChild className="mt-4"><Link href={"/rfp?opportunity="+params.id}>Open RFP workspace</Link></Button></div>:rounds.map(round=><section key={round.id} className="rounded-xl border bg-card p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">{round.label}</h2><p className="mt-1 text-sm text-muted-foreground">{round.status} / {round.due_date?"Due "+formatDate(round.due_date):"No due date"}</p></div><Button asChild size="sm" variant="outline"><Link href={"/rfp/"+round.id}>Open bid round</Link></Button></div><div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{quotes.filter(q=>q.round_id===round.id).map(q=><article key={q.id} className="flex flex-col rounded-xl border bg-muted/20 p-4"><p className="text-xs text-muted-foreground">{q.package} / {q.kind}</p><h3 className="mt-1 font-semibold">{q.firm}</h3><p className="mt-2 text-xl font-semibold tabular-nums">{q.bid_total==null?"Not priced":formatCurrency(Number(q.bid_total))}</p><div className="mt-2 flex flex-wrap gap-1.5 text-xs"><span className="rounded-full bg-muted px-2 py-1">{q.status}</span><span className="rounded-full bg-muted px-2 py-1">{q.lines_confirmed_at?"Confirmed":q.extracted_at?"Needs review":"Not confirmed"}</span></div><p className={q.validity_date&&q.validity_date<today?"mt-2 text-xs text-destructive":"mt-2 text-xs text-muted-foreground"}>{q.validity_date?"Valid until "+formatDate(q.validity_date):"Validity not recorded"}</p><div className="mt-4 flex flex-wrap gap-3 border-t pt-3 text-xs font-medium"><Link href={"/rfp/"+round.id+"#bidders"} className="hover:underline">Review source</Link>{q.lines_confirmed_at&&["received","carried"].includes(q.status)&&<Link href={base+"/quote-import?bidder="+q.id} className="text-blue-700 hover:underline dark:text-blue-300">Map to estimate</Link>}</div></article>)}</div>{!quotes.some(q=>q.round_id===round.id)&&<p className="mt-4 text-sm text-muted-foreground">No bidder records for this round.</p>}</section>)}
 </div>;
}
