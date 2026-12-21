import Link from "next/link";
import {rapidEngagement} from "../rapid-context";
import {Milestone} from "../milestone";
import {SERVICE_LABELS} from "@/lib/service-engagements";
export default async function DeliveryPage({params}:{params:{id:string}}){
  const {engagement,db}=await rapidEngagement(params.id);
  const {data:milestones}=await db.from("service_engagement_milestones").select("*").eq("engagement_id",engagement.id).order("sequence");
  return <main className="space-y-5"><header><h1 className="text-3xl font-semibold">Delivery and reporting</h1><p className="text-sm text-muted-foreground">Track evidence-backed lifecycle milestones and delivery obligations.</p></header>{engagement.service_codes.includes("oversight")&&<Link className="text-sm underline" href={"/bd/engagements/"+engagement.id+"/oversight"}>Owner oversight and reports</Link>}{engagement.project_id&&<Link className="text-sm underline" href={"/projects/"+engagement.project_id}>Linked construction project</Link>}{engagement.service_codes.map(code=><section key={code} className="rounded-xl border bg-card p-4 space-y-2"><h2 className="font-semibold">{SERVICE_LABELS[code]}</h2>{milestones?.filter(m=>m.service_code===code).map(m=><Milestone row={m} key={m.milestone_key}/>)}</section>)}</main>;
}
