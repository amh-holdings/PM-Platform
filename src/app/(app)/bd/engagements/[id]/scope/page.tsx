import Link from "next/link";
import {rapidEngagement} from "../rapid-context";
import PackageScope from "../package-scope";
import {SERVICE_LABELS} from "@/lib/service-engagements";

export default async function ScopePage({params}:{params:{id:string}}){
  const {engagement,db}=await rapidEngagement(params.id);
  const catalog=await db.from("service_catalog_versions").select("*").eq("operating_company",engagement.operating_company).in("service_code",engagement.service_codes).order("name");
  return <main className="space-y-5"><header><h1 className="text-3xl font-semibold">Proposed scope</h1><p className="text-sm text-muted-foreground">Develop the prospective service package and review its delivery basis before pricing or agreement.</p></header><section className="grid gap-3 md:grid-cols-2">{catalog.data?.map(module=><article key={module.id} className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">{SERVICE_LABELS[module.service_code]} · Rev {module.revision}</p><h2 className="font-semibold">{module.name}</h2><p className="text-sm">{module.scope}</p><details className="mt-3 text-sm"><summary className="cursor-pointer font-medium">Inclusions, deliverables and exclusions</summary><dl className="mt-2 space-y-2"><div><dt className="font-medium">Inclusions</dt><dd>{module.inclusions}</dd></div><div><dt className="font-medium">Deliverables</dt><dd>{module.deliverables}</dd></div><div><dt className="font-medium">Exclusions</dt><dd>{module.exclusions}</dd></div><div><dt className="font-medium">Planning effort</dt><dd>{module.planning_hours??"Unverified"} hours</dd></div></dl><a className="underline" href={module.evidence_url}>Source</a></details></article>)}</section><PackageScope engagement={engagement} mode="proposed"/><Link className="text-sm underline" href={"/bd/engagements/"+engagement.id+"/fees"}>Continue to professional fees</Link></main>;
}
