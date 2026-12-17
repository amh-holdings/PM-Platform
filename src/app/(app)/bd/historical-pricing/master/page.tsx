import {notFound} from "next/navigation";
import {createClient} from "@/lib/supabase/server";
import {guardCapability,readDbRole} from "@/lib/roles-server";
import {bdClient} from "@/lib/bd-db";
import {todayIso} from "@/lib/bd";
import {CATALOG} from "@/lib/bid-sheet";
import {analyzeMaster,archivedBidLine,type MasterSheets} from "@/lib/bd-master-history";
import {Input} from "@/components/ui/input";
import {ActionForm} from "../../_components/action-form";
import {Card,Empty,Field,TextLink,tdClass,thClass} from "../../_components/fields";
import {archiveMaster} from "../master-actions";
import {ReviewMapping} from "./review-mapping";
import {MasterPreview} from "./master-preview";
export default async function MasterHistoryPage({searchParams}:{searchParams:{state?:string;code?:string;archive?:string;row?:string}}){
 await guardCapability("runRfp");
 if(await readDbRole()!=="phil")notFound();
 const db=bdClient(createClient());
 const list=await db.from("bd_master_history_imports").select("id,filename,sha256,imported_at").order("imported_at",{ascending:false}).limit(100);
 const selected=(list.data??[]).find(x=>x.id===searchParams.archive)??list.data?.[0];
 const result=selected?await db.from("bd_master_history_imports").select("source_sheets,report").eq("id",selected.id).single():null;
 let analysis:ReturnType<typeof analyzeMaster>|null=null,invalid=false;
 if(result?.data){try{analysis=analyzeMaster(result.data.source_sheets as unknown as MasterSheets,CATALOG.map(x=>x.code),todayIso());}catch{invalid=true;}}
 const state=(searchParams.state??"").toUpperCase(),code=(searchParams.code??"").toUpperCase();
 const rates=(analysis?.rates??[]).filter(r=>(!state||r.state===state)&&(!code||r.code.toUpperCase().includes(code)));
 const rawRow=searchParams.row??"";
 const sourceLine=analysis&&!analysis.report.issues.length&&result?.data
  ?archivedBidLine(result.data.source_sheets as unknown as MasterSheets,Number(rawRow)):null;
 const mapping=selected&&sourceLine?await db.from("bd_reference_rates").select("id")
  .eq("master_archive_id",selected.id).eq("master_bid_row",sourceLine.row).maybeSingle():null;
 return <div className="space-y-6"><header><TextLink href="/bd/historical-pricing/rates">Back to verified reference rates</TextLink><h1 className="mt-2 text-2xl font-semibold">Original Master Bid Sheet history</h1><p className="text-sm text-muted-foreground">Immutable source snapshots and the original state-specific selection and age rules. Unknown wage basis and legacy scope are not automatically used for carried pricing.</p></header>
 {list.error?<Card><Empty>Master history is unavailable. Check migration 0116 and access.</Empty></Card>:<>
 <Card title="Reconcile a source workbook"><MasterPreview/></Card>
 <Card title="Archive reconciled source"><ActionForm action={archiveMaster} submitLabel="Archive full workbook"><Field label="Original workbook" htmlFor="master-source" required><Input name="file" id="master-source" type="file" accept=".xlsx" required/></Field><p className="text-sm text-muted-foreground">The four source tabs and checksum are retained as read-only values. Original files remain in the authorized file cabinet. Archiving does not create verified carry candidates or change an existing estimate.</p><label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" required/> I reviewed this original source workbook and am archiving it for historical reference only.</label></ActionForm></Card>
 {selected&&analysis&&!analysis.report.issues.length&&<ReviewMapping archiveId={selected.id} row={rawRow} line={sourceLine} mapped={!!mapping?.data}/>}
 {selected?<Card title="Archived historical references"><form className="grid gap-3 sm:grid-cols-3"><label className="text-xs">Archive<select name="archive" defaultValue={selected.id} className="mt-1 w-full rounded-md border bg-background p-2 text-sm">{(list.data??[]).map(a=><option value={a.id} key={a.id}>{a.filename} / {a.imported_at.slice(0,10)}</option>)}</select></label><Field label="State" htmlFor="history-state"><Input id="history-state" name="state" defaultValue={state} maxLength={2}/></Field><Field label="Code filter" htmlFor="history-code"><Input id="history-code" name="code" defaultValue={code}/></Field><button className="rounded border px-3 py-2 text-sm sm:col-span-3">Filter reference rates</button></form>
 <p className="mt-3 break-all text-xs text-muted-foreground">Archive SHA-256: {selected.sha256}</p>
 {invalid||result?.error||!analysis||analysis.report.issues.length?<p role="alert" className="mt-3 text-sm text-destructive">Archived data cannot be reconciled. Do not use these rates.</p>:<><p className="mt-3 text-sm">{analysis.report.rowCount} original bid lines; {analysis.report.reconciledCount} reconciled summary rows. Age recalculated as of {todayIso()}.</p>{analysis.report.warnings.map(w=><p key={w} className="mt-1 text-xs text-amber-700 dark:text-amber-300">{w}</p>)}<div className="mt-4 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b">{["State / code","Scope","Age / latest","Rate and unit","Selection","Source"].map(h=><th key={h} className={thClass}>{h}</th>)}</tr></thead><tbody>{rates.map(r=><tr key={r.state+"/"+r.code} className="border-b"><td className={tdClass}>{r.state} / {r.code}</td><td className={tdClass}>{r.scope}</td><td className={tdClass}>{r.status} / {r.latestDate}</td><td className={tdClass}>{r.rate.toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:r.scale==="Per site"?2:8})} {r.unit.replace("$","")}</td><td className={tdClass}>{r.basis} / {r.sourceCount} source lines</td><td className={tdClass}>By State row {r.sourceRow}</td></tr>)}</tbody></table></div>{!rates.length&&<Empty>No state/code matches.</Empty>}</>}
 </Card>:<Card><Empty>No source workbook archived.</Empty></Card>}
 </>}</div>;
}