import { bdClient } from "@/lib/bd-db";
import { clientPortfolioCsv, type PortfolioDeliverySite } from "@/lib/portfolio-delivery";
import { guardCapability } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request, {params}:{params:{id:string}}) {
  await guardCapability("transferBdToProject");
  const company=new URL(request.url).searchParams.get("company")??"AHC";
  if(company!=="AHC"&&company!=="AMH")return new Response("Unknown operating company",{status:400});
  const db=bdClient(createClient());
  const portfolio=await db.from("bd_portfolios").select("id").eq("id",params.id).maybeSingle();
  if(!portfolio.data)return new Response("Portfolio unavailable",{status:404});
  const {data,error}=await db.rpc("portfolio_delivery_snapshot",{p_portfolio:params.id,p_company:company});
  if(error||!Array.isArray(data))return new Response("Report unavailable",{status:503});
  return new Response(clientPortfolioCsv(data as unknown as PortfolioDeliverySite[]),{
    headers:{
      "Content-Type":"text/csv; charset=UTF-8",
      "Content-Disposition":'attachment; filename="client-portfolio-progress.csv"',
      "Cache-Control":"private, no-store",
      "X-Content-Type-Options":"nosniff",
    },
  });
}
