"use client";
import Link from "next/link";
import {useState,type ReactNode} from "react";
import {usePathname,useSearchParams} from "next/navigation";
import {ArrowLeft,LayoutDashboard,FileText,CalendarDays,Layers3,Users,Calculator,ShieldAlert,Send,PanelLeftClose,PanelLeftOpen} from "lucide-react";
import {cn} from "@/lib/utils";

export function OpportunityNavigation({id,name,stage,mwDc,canRunRfp,children}:{id:string;name:string;stage:string;mwDc:number|null;canRunRfp:boolean;children:ReactNode}){
 const pathname=usePathname(),params=useSearchParams(),base="/bd/opportunities/"+id;
 const kind=params.get("kind")??"document";
 const [collapsed,setCollapsed]=useState(false);
 if(pathname.endsWith("/print"))return <>{children}</>;
 const items=[
 {label:"Command center",href:base,active:(pathname===base||pathname===base+"/work"),Icon:LayoutDashboard},
 {label:"Documents & RFIs",href:base+"/registers?kind=document",active:pathname===base+"/registers"&&["document","rfi"].includes(kind),Icon:FileText},
 {label:"Takeoff",href:base+"/takeoff",active:pathname===base+"/takeoff",Icon:Layers3},
 ...(canRunRfp?[{label:"Sourcing",href:base+"/sourcing",active:[base+"/sourcing",base+"/quote-import",base+"/benchmarks"].includes(pathname),Icon:Users}]:[]),
 {label:"Schedule",href:base+"/schedule",active:pathname===base+"/schedule"||(pathname===base+"/registers"&&kind==="milestone"),Icon:CalendarDays},
 {label:"Risk & scope",href:base+"/registers?kind=risk",active:pathname===base+"/registers"&&["risk","assumption","exclusion"].includes(kind),Icon:ShieldAlert},
 {label:"Estimating",href:base+"/bid-sheet",active:pathname===base+"/bid-sheet",Icon:Calculator},
 {label:"Proposals",href:base+"/proposals",active:pathname.startsWith(base+"/proposals"),Icon:Send},
 ];
 return <div className={cn("grid min-w-0 items-start gap-5 print:block",collapsed?"lg:grid-cols-[60px_minmax(0,1fr)]":"lg:grid-cols-[208px_minmax(0,1fr)]")}><aside className="min-w-0 rounded-xl border bg-card print:hidden lg:sticky lg:top-20 lg:self-start" aria-label="Opportunity navigation">
 <div className={cn("border-b p-3",collapsed&&"lg:px-2")}><div className="flex items-center justify-between gap-1"><Link href="/bd/pipeline" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5"/> <span className={collapsed?"lg:sr-only":undefined}>Opportunities</span></Link><button type="button" className="hidden rounded p-1 text-muted-foreground hover:bg-muted lg:block" onClick={()=>setCollapsed(v=>!v)} aria-label={collapsed?"Expand navigation":"Collapse navigation"}>{collapsed?<PanelLeftOpen className="h-4 w-4"/>:<PanelLeftClose className="h-4 w-4"/>}</button></div><div className={collapsed?"lg:hidden":undefined}><Link href={base} className="mt-3 block break-words text-sm font-semibold leading-snug">{name}</Link><div className="mt-2 flex flex-wrap gap-1.5 text-[11px]"><span className="rounded-md bg-blue-50 px-2 py-1 text-blue-800 dark:bg-blue-950 dark:text-blue-200">{stage}</span>{mwDc!=null&&<span className="rounded-md bg-muted px-2 py-1">{mwDc.toLocaleString("en-US")} MWdc</span>}</div></div></div>
 <nav className="grid grid-cols-2 gap-1 p-2 sm:grid-cols-4 lg:flex lg:flex-col" aria-label="Bid workspaces">{items.map(({label,href,active,Icon})=><Link key={label} href={href} title={label} aria-label={label} aria-current={active?"page":undefined} className={cn("flex min-w-0 items-center gap-2 rounded-md px-2 py-2.5 text-sm sm:px-3 lg:gap-2.5 font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500",collapsed&&"lg:justify-center lg:px-2",active?"bg-blue-50 text-blue-900 dark:bg-blue-950 dark:text-blue-100":"text-muted-foreground hover:bg-muted hover:text-foreground")}><Icon className="h-4 w-4 shrink-0"/><span className={cn("min-w-0 break-words",collapsed&&"lg:sr-only")}>{label}</span></Link>)}</nav>
 {!collapsed&&<div className="hidden border-t px-4 py-3 text-[11px] text-muted-foreground lg:block">Preconstruction workspace</div>}
 </aside><div className="min-w-0">{children}</div></div>;
}
