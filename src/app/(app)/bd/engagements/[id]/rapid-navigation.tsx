"use client";

import Link from "next/link";
import {usePathname} from "next/navigation";
import {useState, type ReactNode} from "react";
import {ArrowLeft, PanelLeftClose, PanelLeftOpen, LayoutDashboard, FileText, Map, Layers3, Calculator, CalendarDays, ShieldCheck, Zap, PenTool, Users, Wallet, Send, History, ClipboardCheck, BriefcaseBusiness} from "lucide-react";
import type {ServiceCode} from "@/lib/service-engagements";
import {cn} from "@/lib/utils";

export function RapidNavigation({id,name,location,stage,services,opportunity,children}:{id:string;name:string;location:string;stage:string;services:ServiceCode[];opportunity:string|null;children:ReactNode}){
  const pathname=usePathname();
  const [collapsed,setCollapsed]=useState(false);
  const base="/bd/engagements/"+id;
  const active=(service:ServiceCode)=>services.includes(service);
  const hasDelivery=active("production")||active("engineering")||active("oversight")||active("reporting");
  const groups=[
    {label:"Project",items:[{label:"Command center",path:"",icon:LayoutDashboard},{label:"RFP intake",path:"/intake",icon:FileText},
      ...(active("feasibility")?[{label:"Feasibility",path:"/feasibility",icon:Map}]:[]),
      {label:"Proposed scope",path:"/scope",icon:Layers3}]},
    {label:"Preconstruction",items:[{label:"Professional fees",path:"/fees",icon:Calculator},
      ...(opportunity&&active("sourcing")?[{label:"EPC estimating",path:"/estimate",icon:Calculator}]:[]),
      ...(active("engineering")||active("production")?[{label:"Engineering & drawings",path:"/engineering",icon:PenTool}]:[]),
      ...(active("permitting")?[{label:"Permitting",path:"/permits",icon:ShieldCheck},{label:"Interconnection",path:"/interconnection",icon:Zap}]:[]),
      ...(active("sourcing")?[{label:"Procurement",path:"/preaward-sourcing",icon:Users}]:[]),
      {label:"Integrated schedule",path:"/precon-schedule",icon:CalendarDays},
      ...(active("sourcing")||active("reporting")?[{label:"Finance & handoff",path:"/handoff",icon:Wallet}]:[])]},
    {label:"Award & delivery",items:[{label:"Proposal",path:"/proposal",icon:Send},{label:"Contracted scope",path:"/contract",icon:ClipboardCheck},
      ...(hasDelivery?[{label:"Delivery & reporting",path:"/delivery",icon:BriefcaseBusiness}]:[]),{label:"History",path:"/history",icon:History}]}
  ];
  return <div className={cn("grid min-w-0 items-start gap-5",collapsed?"lg:grid-cols-[60px_minmax(0,1fr)]":"lg:grid-cols-[224px_minmax(0,1fr)]")}>
    <aside className="rounded-xl border bg-card lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto" aria-label="Rapid Preconstruction navigation">
      <div className="border-b p-3">
        <div className="flex items-center justify-between"><Link href="/bd/engagements" className="flex items-center gap-1 text-xs text-muted-foreground"><ArrowLeft className="h-4 w-4"/><span className={collapsed?"lg:sr-only":""}>Engagements</span></Link><button type="button" onClick={()=>setCollapsed(v=>!v)} aria-label={collapsed?"Expand navigation":"Collapse navigation"} className="rounded p-1 hover:bg-muted hidden lg:block">{collapsed?<PanelLeftOpen className="h-4 w-4"/>:<PanelLeftClose className="h-4 w-4"/>}</button></div>
        <div className={cn("mt-3",collapsed&&"lg:sr-only")}><Link href={base} className="font-semibold text-sm">{name}</Link><p className="text-xs text-muted-foreground">{location}</p><span className="mt-2 inline-block rounded bg-blue-50 px-2 py-1 text-xs font-medium text-blue-900 dark:bg-blue-950 dark:text-blue-100">{stage}</span></div>
      </div>
      <nav className="p-2 space-y-3" aria-label="Project lifecycle">{groups.map(group=><div key={group.label}><p className={cn("px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground",collapsed&&"lg:sr-only")}>{group.label}</p><div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-col gap-0.5">{group.items.map(({label,path,icon:Icon})=><Link key={path} href={base+path} title={label} aria-current={pathname===base+path?"page":undefined} className={cn("flex items-center gap-2 rounded-md px-2 py-2 text-sm font-medium",collapsed&&"lg:justify-center",pathname===base+path?"bg-blue-50 text-blue-900 dark:bg-blue-950 dark:text-blue-100":"text-muted-foreground hover:bg-muted hover:text-foreground")}><Icon className="h-4 w-4 shrink-0"/><span className={collapsed?"lg:sr-only":""}>{label}</span></Link>)}</div></div>)}</nav>
    </aside>
    <div className="min-w-0 space-y-4"><div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3 text-sm"><div><span className="font-semibold">{name}</span><span className="ml-2 text-muted-foreground">{location}</span></div><span className="rounded-md border px-2 py-1 text-xs font-medium">{stage}</span></div>{children}</div>
  </div>;
}
