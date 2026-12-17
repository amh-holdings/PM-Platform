import Link from "next/link";
import {notFound} from "next/navigation";
import {createClient} from "@/lib/supabase/server";
import {bdClient} from "@/lib/bd-db";
import {ownerSellLines} from "@/lib/owner-sell-allocation";
import {readDbRole} from "@/lib/roles-server";
import {OwnerFormMapper} from "./mapper";
export default async function OwnerFormPage({params}:{params:{id:string;draftId:string}}){
 const db=bdClient(createClient());
 const {data:d}=await db.from("bd_proposal_drafts").select("id,status,price,snapshot").eq("id",params.draftId).eq("opportunity_id",params.id).maybeSingle();
 if(!d)notFound();
 const reviewer=await readDbRole()==="phil";
 const opportunity=reviewer?await db.from("bd_opportunities").select("company_id").eq("id",params.id).maybeSingle():null;
 const templates=opportunity?.data?await db.from("bd_proposal_template_versions").select("*")
  .eq("owner_id",opportunity.data.company_id).order("reviewed_at",{ascending:false}).limit(100):null;
 const lines=ownerSellLines(d.snapshot,Number(d.price));
 return <div className="space-y-4"><Link className="text-sm underline" href={"/bd/opportunities/"+params.id+"/proposals"}>Back to proposals</Link><header><h1 className="text-2xl font-semibold">Owner bid form mapping</h1><p className="text-sm text-muted-foreground">Map the frozen sell allocation into the owner&apos;s original XLSX cells. Confirm the proposed proportional distribution of commercial costs and markup; insurance and bond remain separate.</p></header>{lines?<OwnerFormMapper opportunityId={params.id} draftId={params.draftId} reviewer={reviewer} versions={templates?.data??[]} lines={lines} approved={["approved","submitted"].includes(d.status)} total={Math.round(Number(d.price)*100)}/>:<p className="rounded-lg border p-4 text-sm">This frozen snapshot cannot be reconciled into scope allocations. Create a complete estimate revision.</p>}</div>;
}
