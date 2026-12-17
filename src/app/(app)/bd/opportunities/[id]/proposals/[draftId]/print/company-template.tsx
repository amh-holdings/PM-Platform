"use client";
import {useState} from "react";
import {TemplateVersions} from "../../template-versions";
import {templateFileFingerprint,type ProposalTemplateVersion} from "@/lib/bd-template-versions";
import {unzipSync,zipSync,strFromU8,strToU8} from "fflate";
function fillDocument(buffer:ArrayBuffer,fields:Record<string,string>){
   const files=unzipSync(new Uint8Array(buffer));
   if(Object.keys(files).some(k=>/vbaProject|embeddings\//i.test(k)))throw Error("Use a plain DOCX without embedded objects or macros.");
   let count=0;const used=new Set<string>();
   for(const key of Object.keys(files).filter(k=>/^word\/(document|header\d+|footer\d+)\.xml$/.test(k))){
    const doc=new DOMParser().parseFromString(strFromU8(files[key]),"application/xml");if(doc.getElementsByTagName("parsererror").length)throw Error("Invalid template XML.");
    const paragraphs=Array.from(doc.getElementsByTagNameNS("*","p"));
    for(const p of paragraphs){
     const texts=Array.from(p.getElementsByTagNameNS("*","t"));
     // Replace tokens from right to left; preserve formatting outside each token,
     // and take the first run's style for the replacement. No raw XML injection.
     const joined=texts.map(t=>t.textContent??"").join("");
     const matches=Array.from(joined.matchAll(/\{\{([A-Z_]+)\}\}/g)).reverse();
     for(const m of matches){
      const name=m[1],value=fields[name];if(!Object.prototype.hasOwnProperty.call(fields,name))throw Error("Unknown template field: "+name);
      const start=m.index??0,end=start+m[0].length;let pos=0,placed=false;
      for(const node of texts){const text=node.textContent??"",next=pos+text.length;if(next>start&&pos<end){const a=Math.max(0,start-pos),b=Math.min(text.length,end-pos);node.textContent=text.slice(0,a)+(placed?"":value)+text.slice(b);placed=true;}pos=next;if(pos>=end)break;}
      used.add(name);count++;
     }
    }
    files[key]=strToU8(new XMLSerializer().serializeToString(doc));
   }
   if(!count||!used.has("PRICE")||!used.has("PROJECT"))throw Error("Template must include {{PROJECT}} and {{PRICE}}.");
   return {count,bytes:zipSync(files)};
}

export function CompanyTemplate({fields,approved,reviewer,versions,opportunityId,draftId}:{
 fields:Record<string,string>;approved:boolean;reviewer:boolean;versions:ProposalTemplateVersion[];
 opportunityId:string;draftId:string;
}){
 const [file,setFile]=useState<{name:string;buffer:ArrayBuffer;fingerprint:string}|null>(null);
 const [selected,setSelected]=useState<ProposalTemplateVersion|null>(null);
 const [message,setMessage]=useState("");
 const [confirmed,setConfirmed]=useState(false);
 const [loading,setLoading]=useState(false);
 const correctRevision=!!file&&(!selected||file.fingerprint===selected.file_sha256);
 function prepare(){
  if(!file||!correctRevision||!confirmed)throw Error("Review the selected DOCX before proceeding.");
  return fillDocument(file.buffer,fields);
 }
 async function load(input:File){
  setLoading(true);setFile(null);setConfirmed(false);setMessage("");
  try{
   if(!/\.docx$/i.test(input.name)||input.size>20*1024*1024)throw Error("Choose a DOCX template under 20 MB.");
   const buffer=await input.arrayBuffer();
   setFile({name:input.name,buffer,fingerprint:await templateFileFingerprint(buffer)});
  }catch(error){setMessage(error instanceof Error?error.message:"Unable to read template.");}
  finally{setLoading(false);}
 }
 function generate(){
  if(!file||!approved)return;
  try{
   const {count,bytes}=prepare();
   const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"}));
   const link=document.createElement("a");
   link.href=url;link.download=file.name.replace(/\.docx$/i,"")+"-populated.docx";link.click();
   setTimeout(()=>URL.revokeObjectURL(url),5000);
   setMessage(count+" fields filled. Review the generated document before issuing.");
  }catch(error){setMessage(error instanceof Error?error.message:"Template export failed.");}
 }
 return <details className="rounded-xl border bg-card p-4 print:hidden">
  <summary className="cursor-pointer font-semibold">Use existing company proposal template</summary>
  <div className="mt-3 space-y-3">
   <p className="text-sm text-muted-foreground">Add these fields to a copy of your DOCX template. The export fills them from the approved proposal snapshot.</p>
   <div className="flex flex-wrap gap-1.5">{Object.keys(fields).map(k=><code key={k} className="rounded bg-muted px-2 py-1 text-xs">{"{{"+k+"}}"}</code>)}</div>
   <label className="block text-sm">Original company DOCX
    <input className="mt-1 block" type="file" accept=".docx" disabled={loading}
     onChange={event=>{const input=event.target.files?.[0];if(input)void load(input);}}/>
   </label>
   <label className="flex gap-2 text-sm">
    <input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>
    Template contains no internal pricing or stale project information.
   </label>
   <button disabled={!correctRevision||!approved||!confirmed} className="rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50" onClick={generate}>
    Populate approved proposal
   </button>
   {message&&<p role="status" className="text-sm">{message}</p>}
   {!approved&&<p className="text-xs text-muted-foreground">Export requires an approved revision.</p>}
   {reviewer&&<TemplateVersions opportunityId={opportunityId} draftId={draftId} kind="company" versions={versions}
    selected={selected} selectVersion={version=>{setSelected(version);setConfirmed(false);}}
    fingerprint={file?.fingerprint??null} verified={correctRevision&&confirmed}
    prepare={()=>{prepare();return null;}}
   />}
  </div>
 </details>;
}
