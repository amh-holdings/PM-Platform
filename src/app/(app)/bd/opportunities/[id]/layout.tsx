import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import { getEffectiveRole } from "@/lib/roles-server";
import { canWith } from "@/lib/roles";
import { STAGE_LABEL, type BdStage } from "@/lib/bd";
import { OpportunityNavigation } from "./opportunity-navigation";

export default async function OpportunityLayout({children,params}:{children:React.ReactNode;params:{id:string}}){
  const db=bdClient(createClient());
  const [result,{effective,grants}]=await Promise.all([db.from("bd_opportunities").select("id,name,stage,size_mw_dc").eq("id",params.id).maybeSingle(),getEffectiveRole()]);
  if(!result.data)notFound();
  const opp=result.data;
  return <div className="min-w-0 space-y-5"><OpportunityNavigation id={opp.id} name={opp.name} stage={STAGE_LABEL[opp.stage as BdStage]??opp.stage} mwDc={opp.size_mw_dc==null?null:Number(opp.size_mw_dc)} canRunRfp={canWith(effective,grants,"runRfp")}/>{children}</div>;
}
