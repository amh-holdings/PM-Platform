"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ArrowLeft, PanelLeftClose, PanelLeftOpen, LayoutDashboard, FileText, Map, Layers3, Calculator, ClipboardCheck, Zap, HardHat, Users, CalendarDays, Wallet, Send, FileCheck, History, Settings } from "lucide-react";
import type { ServiceCode } from "@/lib/service-engagements";
import { cn } from "@/lib/utils";

export default function WorkspaceNavigation({ id, name, stage, pipelineStage, reviewPreview, services, children }: {
  id: string; name: string; stage: string; pipelineStage?:string; reviewPreview?:boolean; services: ServiceCode[]; children: ReactNode;
}) {
  const path = usePathname(), base = `/bd/engagements/${id}`;
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen,setMobileOpen]=useState(false);
  const has = (...codes: ServiceCode[]) => codes.some(code => services.includes(code));
  const groups = [
    { label: "Project", items: [
      { label: "Command center", route: "", Icon: LayoutDashboard, show: true },
      { label: "RFP intake", route: "/intake", Icon: FileText, show: true },
      { label: "Feasibility", route: "/feasibility", Icon: Map, show: has("feasibility") },
      { label: "Scope development", route: "/scope", Icon: Layers3, show: true },
      { label: "Professional fees", route: "/fees", Icon: Calculator, show: has("commercial") },
    ] },
    { label: "Preconstruction", items: [
      { label: "Permitting", route: "/permits", Icon: ClipboardCheck, show: has("permitting") },
      { label: "Interconnection", route: "/interconnection", Icon: Zap, show: has("permitting") },
      { label: "Engineering", route: "/engineering", Icon: HardHat, show: has("engineering", "production") },
      { label: "Procurement & EPC", route: "/preaward-sourcing", Icon: Users, show: has("sourcing") },
      { label: "Integrated schedule", route: "/precon-schedule", Icon: CalendarDays, show: true },
      { label: "Finance", route: "/handoff", Icon: Wallet, show: has("sourcing", "reporting") },
      { label: "Proposal", route: "/proposal", Icon: Send, show: true },
    ] },
    { label: "Award & delivery", items: [
      { label: "Contracted scope", route: "/contract", Icon: FileCheck, show: true },
      { label: "Delivery & reporting", route: "/delivery", Icon: HardHat, show: has("oversight", "reporting") },
      { label: "History", route: "/history", Icon: History, show: true },
      { label: "Settings", route: "/settings", Icon: Settings, show: true },
    ] },
  ];
  return <div className={cn("grid min-w-0 items-start gap-5", collapsed ? "lg:grid-cols-[60px_minmax(0,1fr)]" : "lg:grid-cols-[220px_minmax(0,1fr)]")}>
    <aside aria-label="Rapid Preconstruction navigation" className="rounded-xl border bg-card lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
      <div className="border-b p-3">
        <div className="flex items-center justify-between gap-1"><Link href="/bd/engagements" aria-label="Engagements" className="flex items-center gap-1 text-xs text-muted-foreground"><ArrowLeft className="h-4 w-4"/><span className={collapsed ? "lg:sr-only" : undefined}>Engagements</span></Link><button type="button" onClick={() => setCollapsed(v => !v)} className="hidden rounded p-1 hover:bg-muted lg:block" aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}>{collapsed ? <PanelLeftOpen className="h-4 w-4"/> : <PanelLeftClose className="h-4 w-4"/>}</button><button type="button" className="rounded border px-2 py-1 text-xs lg:hidden" aria-expanded={mobileOpen} onClick={()=>setMobileOpen(v=>!v)}>{mobileOpen?"Hide workspaces":"Show workspaces"}</button></div>
        <div className={cn("mt-3", collapsed && "lg:sr-only")}><Link href={base} className="text-sm font-semibold">{name}</Link><div className="mt-2 text-xs font-medium text-blue-700 dark:text-blue-300">{stage}</div>{pipelineStage&&<div className="mt-1 text-xs text-muted-foreground">Pipeline: {pipelineStage}</div>}</div>
      </div>
      <nav className={cn("space-y-2 p-2 lg:block",mobileOpen?"block":"hidden")}>{groups.map(group => <div key={group.label}><p className={cn("px-2 py-1 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground", collapsed && "lg:sr-only")}>{group.label}</p><div className="grid grid-cols-2 gap-0.5 sm:grid-cols-3 lg:grid-cols-1">{group.items.filter(item => item.show).map(({label,route,Icon}) => {
        const href = base + route, active = path === href || (!!route && path.startsWith(href + "/"));
        return <Link key={route} href={href} onClick={()=>setMobileOpen(false)} title={label} aria-label={label} aria-current={active ? "page" : undefined} className={cn("flex items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium", active ? "bg-blue-50 text-blue-900 dark:bg-blue-950 dark:text-blue-100" : "text-muted-foreground hover:bg-muted hover:text-foreground", collapsed && "lg:justify-center")}><Icon className="h-4 w-4 shrink-0"/><span className={cn("break-words",collapsed && "lg:sr-only")}>{label}</span></Link>;
      })}</div></div>)}</nav>
    </aside>
    <div className="min-w-0">{reviewPreview&&<div role="status" className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">Development preview · connected to existing PM-Platform project records. Synthetic review projects are isolated in QA evidence.</div>}<div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"><span className="font-semibold uppercase tracking-widest">Rapid Preconstruction</span><span>{name} · {stage}</span></div>{children}</div>
  </div>;
}
