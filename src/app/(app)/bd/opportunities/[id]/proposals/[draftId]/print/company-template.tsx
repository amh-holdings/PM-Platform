"use client";
import {useState} from "react";
import {unzipSync,zipSync,strFromU8,strToU8} from "fflate";
export function CompanyTemplate({fields,approved}:{fields:Record<string,string>;approved:boolean}){
 const [file,setFile]=useState<File|null>(null),[message,setMessage]=useState(""),[confirmed,setConfirmed]=useState(false);
 async function generate(){
  if(!file||!approved||!confirmed)return;
  try{
   if(!/\.docx$/i.test(file.name)||file.size>20*1024*1024)throw Error("Choose a DOCX template under 20 MB.");
   const files=unzipSync(new Uint8Array(await file.arrayBuffer()));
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
   const url=URL.createObjectURL(new Blob([new Uint8Array(zipSync(files))],{type:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"}));const a=document.createElement("a");a.href=url;a.download=file.name.replace(/\.docx$/i,"")+"-populated.docx";a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);setMessage(count+" fields filled. Review the generated document before issuing.");
  }catch(e){setMessage(e instanceof Error?e.message:"Template export failed.");}
 }
 return <details className="rounded-xl border bg-card p-4 print:hidden"><summary className="cursor-pointer font-semibold">Use existing company proposal template</summary><div className="mt-3 space-y-3"><p className="text-sm text-muted-foreground">Prepare a copy of your existing DOCX once with the fields below. The platform fills these fields from the approved snapshot and retains other template content and formatting. Review pagination and all unchanged text before sending.</p><div className="flex flex-wrap gap-1.5">{Object.keys(fields).map(k=><code key={k} className="rounded bg-muted px-2 py-1 text-xs">{"{{"+k+"}}"}</code>)}</div><input type="file" accept=".docx" onChange={e=>{setFile(e.target.files?.[0]??null);setConfirmed(false)}}/><label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Template contains no internal pricing or stale project information.</label><button disabled={!file||!approved||!confirmed} className="rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50" onClick={()=>void generate()}>Populate approved proposal</button>{message&&<p role="status" className="text-sm">{message}</p>}{!approved&&<p className="text-xs text-muted-foreground">Export requires an approved revision.</p>}</div></details>
}
