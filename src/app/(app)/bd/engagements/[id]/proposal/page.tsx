import Link from "next/link";
import {rapidEngagement} from "../rapid-context";
export default async function ProposalPage({params}:{params:{id:string}}){
  const {engagement,opportunity}=await rapidEngagement(params.id);
  return <main className="space-y-4"><header><h1 className="text-3xl font-semibold">Proposal review</h1><p className="text-sm text-muted-foreground">Review scope, fees, approvals and client-facing deliverables before award.</p></header><div className="grid gap-4 sm:grid-cols-2"><Link href={"/bd/engagements/"+engagement.id+"/fees"} className="rounded-xl border bg-card p-5"><h2 className="font-semibold">Professional services</h2><p className="mt-2 text-sm text-muted-foreground">Review the fee and pricing evidence, obtain internal approval and record the agreement after award.</p></Link>{opportunity&&<Link href={"/bd/opportunities/"+opportunity+"/proposals"} className="rounded-xl border bg-card p-5"><h2 className="font-semibold">EPC proposal</h2><p className="mt-2 text-sm text-muted-foreground">Prepare and reconcile the owner-specific proposal using existing estimate controls.</p></Link>}</div></main>;
}
