"use client";
import {useEffect,useRef,useState} from "react";
import {useRouter} from "next/navigation";
import {importDrawingMeasurements} from "./drawing-actions";

// The review job measures drawings on Phil's Mac; this adds what it measured to the
// takeoff as proposed lines the next time anyone opens the bid. Nobody clicks anything.
export function DrawingImport({opportunityId,pending}:{opportunityId:string;pending:number}){
 const router=useRouter(),started=useRef(false),[message,setMessage]=useState("");
 useEffect(()=>{if(!pending||started.current)return;started.current=true;
  setMessage(`Adding quantities from ${pending} measured drawing${pending===1?"":"s"}...`);
  void importDrawingMeasurements(opportunityId).then(r=>{
   setMessage(r.ok?(r.files?`Added ${r.added+r.updated} proposed quantit${r.added+r.updated===1?"y":"ies"} from ${r.files} drawing${r.files===1?"":"s"}. Review them in the takeoff.`:""):r.error);
   router.refresh();});},[opportunityId,pending,router]);
 return message?<p role="status" className="mt-2 rounded-md bg-blue-50 px-3 py-2 text-xs text-blue-900 dark:bg-blue-950 dark:text-blue-100">{message}</p>:null;
}
