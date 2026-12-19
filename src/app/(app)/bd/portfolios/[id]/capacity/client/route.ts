import {bdClient} from "@/lib/bd-db";
import {guardCapability} from "@/lib/roles-server";
import {createClient} from "@/lib/supabase/server";
import {clientCapacityCsv} from "@/lib/retainer-capacity";
import type {PortfolioDeliverySite} from "@/lib/portfolio-delivery";

export async function GET(request:Request,{params}:{params:{id:string}}){
 await guardCapability("transferBdToProject");
 const search=new URL(request.url).searchParams;
 const company=search.get("company"),month=search.get("period");
 if((company!=="AHC"&&company!=="AMH")||!month||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return new Response("Choose company and valid period",{status:400});
 const db=bdClient(createClient());
 const [portfolio,sites,fees]=await Promise.all([
  db.from("bd_portfolios").select("id").eq("id",params.id).maybeSingle(),
  db.rpc("portfolio_delivery_snapshot",{p_portfolio:params.id,p_company:company}),
  db.from("service_fee_revisions").select("*").eq("portfolio_id",params.id).eq("mode","retainer").in("status",["active","superseded"]),
 ]);
 if(!portfolio.data)return new Response("Portfolio unavailable",{status:404});
 if(sites.error||!Array.isArray(sites.data)||fees.error)return new Response("Capacity report unavailable",{status:503});
 const scopedSites=(sites.data as unknown as PortfolioDeliverySite[]).filter(site=>site.engagement_id);
 const siteNames=new Map(scopedSites.map(site=>[site.engagement_id!,site.name]));
 const scopedFees=fees.data.filter(fee=>siteNames.has(fee.engagement_id));
 const entitlements=scopedFees.length?await db.from("service_retainer_entitlements").select("*").in("fee_revision_id",scopedFees.map(fee=>fee.id)):null;
 if(entitlements?.error)return new Response("Capacity report unavailable",{status:503});
 const terms=entitlements?.data??[];
 const usage=terms.length?await db.from("service_retainer_usage").select("*").in("entitlement_id",terms.map(term=>term.id)).eq("period_month",month+"-01"):null;
 if(usage?.error)return new Response("Capacity report unavailable",{status:503});
 return new Response(clientCapacityCsv(scopedFees,terms,usage?.data??[],siteNames,month),{headers:{
  "Content-Type":"text/csv; charset=UTF-8",
  "Content-Disposition":'attachment; filename="client-capacity-'+month+'.csv"',
  "Cache-Control":"private, no-store",
  "X-Content-Type-Options":"nosniff",
 }});
}
