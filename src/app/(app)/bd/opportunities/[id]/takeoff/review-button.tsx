"use client";
import {useState,useTransition} from "react";
import {useRouter} from "next/navigation";
import {requestDocumentReview} from "./review-actions";

export function ReviewButton({opportunityId,pending}:{opportunityId:string;pending:number}){
 const router=useRouter(),[busy,start]=useTransition(),[message,setMessage]=useState("");
 if(!pending&&!message)return null;
 return <div className="flex flex-wrap items-center gap-2">{pending>0&&<button type="button" disabled={busy} onClick={()=>start(async()=>{const r=await requestDocumentReview(opportunityId);setMessage(r.ok?`${r.count} file${r.count===1?"":"s"} sent for review.`:r.error);router.refresh();})} className="rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy?"Sending...":`Send ${pending} file${pending===1?"":"s"} for review`}</button>}{message&&<span role="status" className="text-xs text-muted-foreground">{message}</span>}</div>;
}
