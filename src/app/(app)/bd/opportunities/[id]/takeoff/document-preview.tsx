"use client";
import {useEffect,useState} from "react";
import {openSource} from "./review-actions";
import {PdfRevisionCompare} from "./pdf-revision-compare";
import {PdfMeasure} from "./pdf-measure";

type Ref={id:string;name:string};
const ext=(name:string)=>name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]??"";
const MAX_ROWS=400;

// Converted Word and Excel content is shown in a frame with scripts off, so nothing
// inside a bid document can run on the page.
const frameCss="<style>body{font:13px/1.5 system-ui,sans-serif;margin:16px;color:#111}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:3px 6px;vertical-align:top;white-space:pre-wrap}img{max-width:100%}</style>";

export function DocumentPreview({opportunityId,file,compareWith,measure=false}:{opportunityId:string;file:Ref;compareWith?:Ref|null;measure?:boolean}){
 const [mode,setMode]=useState<"view"|"measure">(measure?"measure":"view");
 useEffect(()=>{setMode(measure?"measure":"view")},[file.id,measure]);
 const [url,setUrl]=useState<string|null>(null),[other,setOther]=useState<string|null>(null),[html,setHtml]=useState<{sheets:{name:string;html:string}[]}|null>(null),[sheet,setSheet]=useState(0),[error,setError]=useState(""),[busy,setBusy]=useState(true);
 const type=ext(file.name),compareId=compareWith?.id,compareName=compareWith?.name;
 useEffect(()=>{let live=true;setUrl(null);setOther(null);setHtml(null);setSheet(0);setError("");setBusy(true);
  void(async()=>{try{
   const r=await openSource(opportunityId,file.id);if(!r.ok)throw Error(r.error);if(!live)return;setUrl(r.url);
   if(compareId){const o=await openSource(opportunityId,compareId);if(!o.ok)throw Error(o.error);if(live)setOther(o.url);}
   if(type==="docx"){
    const bytes=await (await fetch(r.url)).arrayBuffer();const mammoth=await import("mammoth");
    const out=await mammoth.convertToHtml({arrayBuffer:bytes});if(live)setHtml({sheets:[{name:"",html:out.value||"<p><em>This document has no text.</em></p>"}]});
   }else if(["xlsx","xlsm","xls","csv"].includes(type)){
    const bytes=await (await fetch(r.url)).arrayBuffer();const XLSX=await import("xlsx");
    const book=XLSX.read(bytes,{type:"array"});
    const sheets=book.SheetNames.map(name=>{const ws=book.Sheets[name];const ref=ws["!ref"];
     let note="";if(ref){const range=XLSX.utils.decode_range(ref);if(range.e.r-range.s.r>=MAX_ROWS){range.e.r=range.s.r+MAX_ROWS-1;ws["!ref"]=XLSX.utils.encode_range(range);note=`<p><em>First ${MAX_ROWS} rows shown. Open the original for the rest.</em></p>`;}}
     return {name,html:ref?XLSX.utils.sheet_to_html(ws,{header:"",footer:""})+note:"<p><em>Empty sheet.</em></p>"};});
    if(live)setHtml({sheets});
   }
  }catch(e){if(live)setError(e instanceof Error?e.message:"Could not open this file.");}finally{if(live)setBusy(false);}})();
  return()=>{live=false};},[opportunityId,file.id,compareId,type]);

 const open=url&&<a href={url} target="_blank" rel="noreferrer" className="text-xs font-semibold text-primary">Open original</a>;
 if(error)return <p role="alert" className="p-6 text-sm text-red-600">{error}</p>;
 if(busy&&!url)return <p className="p-6 text-sm text-muted-foreground">Opening {file.name}...</p>;
 if(type==="pdf"&&url){
  if(compareId&&other)return <PdfRevisionCompare key={file.id+"-"+compareId} first={{name:file.name,url}} second={{name:compareName??"",url:other}}/>;
  return <div><div className="flex items-center gap-1 border-b p-2 text-xs" role="group" aria-label="PDF mode">{(["view","measure"] as const).map(m=><button key={m} type="button" onClick={()=>setMode(m)} className={"rounded-md px-2.5 py-1.5 "+(mode===m?"bg-primary text-primary-foreground":"hover:bg-muted")}>{m==="view"?"View":"Measure"}</button>)}<span className="ml-2 text-muted-foreground">{mode==="measure"?"Measure lengths, areas and counts on the sheet.":"Measure opens the sheet for takeoff."}</span></div>
   {mode==="measure"?<PdfMeasure key={file.id} opportunityId={opportunityId} sourceId={file.id} url={url} name={file.name}/>:<iframe title={"Preview "+file.name} src={url} className="h-[72vh] w-full border-b"/>}</div>;
 }
 if(html){const current=html.sheets[Math.min(sheet,html.sheets.length-1)];
  return <div>{html.sheets.length>1&&<div className="flex flex-wrap gap-1 border-b p-2">{html.sheets.map((s,i)=><button key={s.name+i} type="button" onClick={()=>setSheet(i)} className={"rounded-md px-2 py-1 text-xs "+(i===sheet?"bg-primary text-primary-foreground":"hover:bg-muted")}>{s.name}</button>)}</div>}
   <iframe title={"Preview "+file.name} sandbox="" srcDoc={"<!doctype html><meta charset=utf-8>"+frameCss+current.html} className="h-[72vh] w-full border-b bg-white"/></div>;
 }
 if(busy)return <p className="p-6 text-sm text-muted-foreground">Converting {file.name}...</p>;
 return <div className="p-6 text-sm text-muted-foreground"><p>{type==="doc"?"Older Word (.doc) files cannot be shown here.":"This file type cannot be shown here."}</p><p className="mt-2">{open}</p></div>;
}
