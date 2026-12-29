"use client";
import {useState,useTransition} from "react";
import {useRouter} from "next/navigation";
import {INTAKE_CATEGORIES} from "@/lib/intake-categories";
import {setDocumentCategory} from "./review-actions";
import {DocumentPreview} from "./document-preview";
import {FileText,Columns2,PanelLeftClose,PanelLeftOpen} from "lucide-react";
type Row={id:string;name:string;kind:string;date:string;warnings:string[];group:string;note:string|null;copies:string[];supersededBy:string|null;revisionNote:string|null;measureStatus?:string|null;measureNote?:string|null};
const MEASURE_LABEL:Record<string,string>={measured:"Drawing measured; adding its quantities to the takeoff.",imported:"Quantities from this drawing are in the takeoff as proposals.",no_layers:"No CAD layers in this PDF. Use Measure to take quantities by hand.",no_scale:"CAD layers found but no drawing scale. Use Measure and set the scale.",failed:"Automatic measuring failed. Use Measure to take quantities by hand."};
const DRAWING_GROUPS=["Civil","Structural","Mechanical","Electrical","Geotechnical","Environmental & permitting","Interconnection & utility","Addenda & clarifications","Other reference"];
const GROUPS=["Review pending","Review in progress","Needs a look",...INTAKE_CATEGORIES];
const reviewed=(g:string)=>(INTAKE_CATEGORIES as readonly string[]).includes(g)||g==="Needs a look";
export function SourceViewer({rows,opportunityId,initialMeasure=false}:{rows:Row[];opportunityId:string;initialMeasure?:boolean}){
 const router=useRouter(),[moving,startMoving]=useTransition(),[moveError,setMoveError]=useState("");
 const [selected,setSelected]=useState(""),[compare,setCompare]=useState(""),[query,setQuery]=useState(""),[filter,setFilter]=useState("All"),[collapsed,setCollapsed]=useState(false),[showOld,setShowOld]=useState(false);
 const row=rows.find(r=>r.id===selected),other=rows.find(r=>r.id===compare),pdfs=rows.filter(r=>r.kind==="pdf");
 // Older versions of a document are hidden until asked for; the review marks them.
 const older=rows.filter(r=>r.supersededBy).length,listed=showOld?rows:rows.filter(r=>!r.supersededBy);
 const visible=listed.filter(r=>r.name.toLowerCase().includes(query.toLowerCase())&&(filter==="All"||r.group===filter));
 const move=(category:string)=>{if(!row||!category||category===row.group)return;setMoveError("");startMoving(async()=>{const r=await setDocumentCategory(opportunityId,row.id,category);if(!r.ok)setMoveError(r.error);else router.refresh();});};
 return <div className="mt-4 overflow-hidden rounded-xl border">
  <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 p-3">
   <div className="flex items-center gap-2"><button type="button" aria-label={collapsed?"Expand file list":"Collapse file list"} onClick={()=>setCollapsed(v=>!v)}>{collapsed?<PanelLeftOpen className="h-4 w-4"/>:<PanelLeftClose className="h-4 w-4"/>}</button><span className="text-sm font-semibold">Document viewer</span></div>
   {row?.kind==="pdf"&&<div className="flex items-center gap-2"><Columns2 className="h-4 w-4 text-muted-foreground"/><select aria-label="Compare PDF" className="max-w-56 rounded-md border bg-background p-2 text-xs" value={compare} onChange={e=>setCompare(e.target.value)}><option value="">Compare PDF side by side</option>{pdfs.filter(r=>r.id!==selected).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></div>}
  </div>
  <div className={"grid min-h-[300px] "+(!collapsed?"lg:grid-cols-[minmax(220px,280px)_minmax(0,1fr)]":"")}>
   {!collapsed&&<aside className="border-b bg-muted/20 p-3 lg:border-b-0 lg:border-r">
    <input aria-label="Search uploaded sources" placeholder="Search filenames" value={query} onChange={e=>setQuery(e.target.value)} className="w-full rounded-md border bg-background px-3 py-2 text-sm"/>
    <div className="mt-3 space-y-1">{["All",...GROUPS.filter(g=>listed.some(r=>r.group===g))].map(c=><button key={c} type="button" onClick={()=>setFilter(c)} className={"flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs "+(c===filter?"bg-card font-semibold shadow-sm":"text-muted-foreground hover:bg-muted")}><span>{c}</span><span>{c==="All"?listed.length:listed.filter(r=>r.group===c).length}</span></button>)}</div>
    {older>0&&<label className="mt-3 flex items-center gap-2 text-xs"><input type="checkbox" checked={showOld} onChange={e=>setShowOld(e.target.checked)}/>Show {older} superseded version{older===1?"":"s"}</label>}
    <div className="mt-3 max-h-[60vh] space-y-1 overflow-auto">{visible.map(r=><button key={r.id} type="button" onClick={()=>{setSelected(r.id);setCompare("");setMoveError("")}} className={"flex w-full items-start gap-2 rounded-md p-2 text-left text-xs "+(selected===r.id?"bg-blue-50 text-blue-900 dark:bg-blue-950 dark:text-blue-100":"hover:bg-muted")}><FileText className="mt-0.5 h-4 w-4 shrink-0"/><span className="break-all">{r.name.split("/").pop()}<span className="mt-1 block text-muted-foreground">{r.supersededBy?"Superseded":r.group}</span></span></button>)}</div>
    {!visible.length&&<p className="mt-3 text-xs text-muted-foreground">No matching files.</p>}
   </aside>}
   <div className="min-w-0">{row?<>
    <div className="flex flex-wrap items-start justify-between gap-2 border-b p-3 text-sm"><div className="min-w-0">
     <strong className="break-all">{row.name}</strong>
     <p className="text-xs text-muted-foreground">{row.date} / {row.kind.toUpperCase()}</p>
     {row.supersededBy&&<p className="mt-1 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">Superseded by {row.supersededBy}{row.revisionNote?`. ${row.revisionNote}`:""}</p>}
     {row.note&&<p className="mt-1 text-xs text-muted-foreground">Review: {row.note}</p>}
     {row.measureStatus&&(row.measureStatus!=="no_layers"||DRAWING_GROUPS.includes(row.group))&&<p className="mt-1 text-xs text-muted-foreground">Takeoff: {MEASURE_LABEL[row.measureStatus]??row.measureStatus}{row.measureNote&&row.measureStatus!=="no_layers"?` ${row.measureNote}`:""}</p>}
     {row.copies.length>0&&<p className="mt-1 text-xs text-muted-foreground">Also uploaded as: {row.copies.join(", ")}</p>}
     {reviewed(row.group)&&<label className="mt-2 flex items-center gap-2 text-xs"><span>Category</span><select aria-label={"Category for "+row.name} disabled={moving} value={(INTAKE_CATEGORIES as readonly string[]).includes(row.group)?row.group:""} className="rounded-md border bg-background p-1.5 text-xs" onChange={e=>move(e.target.value)}>{!(INTAKE_CATEGORIES as readonly string[]).includes(row.group)&&<option value="">Choose category</option>}{INTAKE_CATEGORIES.map(c=><option key={c} value={c}>{c}</option>)}</select></label>}
     {moveError&&<p role="alert" className="mt-1 text-xs text-red-600">{moveError}</p>}
    </div></div>
    <DocumentPreview opportunityId={opportunityId} file={{id:row.id,name:row.name}} compareWith={other?{id:other.id,name:other.name}:null} measure={initialMeasure}/>
    {row.warnings.length>0&&<details className="p-3 text-xs text-amber-700 dark:text-amber-300"><summary>{row.warnings.length} extraction notes</summary>{row.warnings.map((w,i)=><p key={i}>{w}</p>)}</details>}
   </>:<div className="grid min-h-[300px] place-items-center p-8 text-center"><div><FileText className="mx-auto h-8 w-8 text-muted-foreground"/><p className="mt-3 font-semibold">Select a source document</p><p className="mt-1 text-xs text-muted-foreground">PDF, Word and Excel files open here.</p></div></div>}</div>
  </div></div>;
}
