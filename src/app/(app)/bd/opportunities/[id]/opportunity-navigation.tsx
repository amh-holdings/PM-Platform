"use client";
import Link from "next/link";
import {usePathname,useSearchParams} from "next/navigation";
import {ArrowLeft,LayoutDashboard,ClipboardList,FileText,CalendarDays,Layers3,Users,Calculator,ShieldAlert,Send,ChevronRight,MessageSquare} from "lucide-react";
import {cn} from "@/lib/utils";

export function OpportunityNavigation({id,name,stage,mwDc,canRunRfp}:{id:string;name:string;stage:string;mwDc:number|null;canRunRfp:boolean}){
 const pathname=usePathname(),params=useSearchParams(),base="/bd/opportunities/"+id;
 const kind=params.get("kind")??"document";
 if(pathname.endsWith("/print"))return null;
 const items=[
 {label:"Overview",href:base,active:pathname===base,Icon:LayoutDashboard},
 {label:"Work plan",href:base+"/work",active:pathname===base+"/work",Icon:ClipboardList},
 {label:"Documents & RFIs",href:base+"/registers?kind=document",active:pathname===base+"/registers"&&["document","rfi"].includes(kind),Icon:FileText},
 {label:"Schedule",href:base+"/registers?kind=milestone",active:pathname===base+"/registers"&&kind==="milestone",Icon:CalendarDays},
 {label:"Takeoff",href:base+"/takeoff",active:pathname===base+"/takeoff",Icon:Layers3},
 ...(canRunRfp?[{label:"Sourcing",href:base+"/sourcing",active:[base+"/sourcing",base+"/quote-import"].includes(pathname),Icon:Users}]:[]),
 {label:"Estimate",href:base+"/bid-sheet",active:[base+"/bid-sheet",base+"/benchmarks"].includes(pathname),Icon:Calculator},
 {label:"Risk & scope",href:base+"/registers?kind=risk",active:pathname===base+"/registers"&&["risk","assumption","exclusion"].includes(kind),Icon:ShieldAlert},
 {label:"Proposals",href:base+"/proposals",active:pathname.startsWith(base+"/proposals"),Icon:Send},
 {label:"Communications",href:base+"#activity",active:false,Icon:MessageSquare},
 ];
 return <section className="overflow-hidden rounded-xl border bg-card shadow-sm print:hidden" aria-label="Opportunity navigation">
 <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-4 py-3 text-xs"><Link href="/bd/opportunities" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5"/> Opportunities</Link><ChevronRight className="h-3.5 w-3.5 text-muted-foreground"/><Link href={base} className="font-semibold">{name}</Link><span className="ml-auto rounded-full bg-muted px-2 py-1 text-muted-foreground">{stage}{mwDc!=null?" / "+mwDc.toLocaleString("en-US")+" MWdc":""}</span></div>
 <nav className="flex flex-wrap gap-1 p-2" aria-label="Bid workspaces">{items.map(({label,href,active,Icon})=><Link key={label} href={href} aria-current={active?"page":undefined} className={cn("flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2.5 text-xs font-medium transition-colors",active?"bg-blue-50 text-blue-900 ring-1 ring-blue-200 dark:bg-blue-950 dark:text-blue-100 dark:ring-blue-900":"text-muted-foreground hover:bg-muted hover:text-foreground")}><Icon className="h-4 w-4"/>{label}</Link>)}</nav>
 </section>;
}
