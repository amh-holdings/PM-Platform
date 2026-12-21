import Link from "next/link";
import {rapidEngagement} from "../rapid-context";
export default async function EstimatePage({params}:{params:{id:string}}){
  const {opportunity}=await rapidEngagement(params.id);
  return <main className="space-y-4"><header><h1 className="text-3xl font-semibold">EPC estimating</h1><p className="text-sm text-muted-foreground">Review construction pricing, quantities, allowances and commercial readiness.</p></header>{opportunity?<div className="grid gap-3 sm:grid-cols-2">{[["Takeoff","/takeoff"],["Preliminary pricing","/benchmarks"],["Detailed estimate","/bid-sheet"],["Risk and scope","/registers?kind=risk"],["Owner proposal","/proposals"]].map(([name,path])=><Link className="rounded-xl border bg-card p-4 font-medium hover:bg-muted" key={path} href={"/bd/opportunities/"+opportunity+path}>{name}</Link>)}</div>:<p className="text-sm text-muted-foreground">An opportunity is required to prepare EPC pricing.</p>}</main>;
}
