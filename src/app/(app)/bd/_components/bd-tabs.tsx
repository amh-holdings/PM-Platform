"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

// Dashboard first: BD opens on the overview, and every number there links to
// the list behind it. The site nav and the BD-only home redirect go there too.
const TABS = [
  { href: "/bd/dashboard", label: "Command Center", match: (p: string) => p.startsWith("/bd/dashboard") },
  { href: "/bd", label: "My Work", match: (p: string) => p === "/bd" || p.startsWith("/bd/work") },
  {
    href: "/bd/pipeline",
    label: "Opportunities",
    match: (p: string) => p.startsWith("/bd/pipeline") || p.startsWith("/bd/opportunities") || p.startsWith("/bd/portfolios"),
  },
  { href: "/bd/engagements", label: "Engagements", match: (p: string) => p.startsWith("/bd/engagements"), restricted: true },
  { href: "/bd/clients", label: "Clients", match: (p: string) => p.startsWith("/bd/clients") },
  { href: "/rfp", label: "RFPs & RFQs", match: (p: string) => p.startsWith("/rfp"), restricted: true },
  { href: "/bd/quotes", label: "Bids & Quotes", match: (p: string) => p.startsWith("/bd/quotes"), restricted: true },
  { href: "/bd/estimating", label: "Estimating", match: (p: string) => p.startsWith("/bd/estimating") },
  { href: "/bd/proposals", label: "Proposals", match: (p: string) => p.startsWith("/bd/proposals") },
  { href: "/bd/historical-pricing", label: "Historical Pricing", match: (p: string) => p.startsWith("/bd/historical-pricing"), restricted: true },
  { href: "/bd/weekly", label: "Reports", match: (p: string) => p.startsWith("/bd/weekly") || p.startsWith("/bd/forecast") },
];
// Owners is settings (names, emails, weekly goals), not a place you work, so it
// sits at the end of the bar as a link rather than a tab.

export function BdTabs({ canRunRfp = false }: { canRunRfp?: boolean }) {
  const pathname = usePathname() ?? "";
  if (pathname.startsWith("/bd/opportunities/")) return null;
  return (
    <nav className="-mx-1 flex gap-1 overflow-x-auto border-b pb-px text-sm">
      {TABS.filter((t) => !t.restricted || canRunRfp).map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={cn(
            "whitespace-nowrap border-b-2 px-3 py-2 font-medium transition-colors",
            t.match(pathname)
              ? "border-foreground text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {t.label}
        </Link>
      ))}
      <Link
        href="/bd/owners"
        className={cn(
          "ml-auto whitespace-nowrap border-b-2 px-3 py-2 text-xs transition-colors",
          pathname.startsWith("/bd/owners")
            ? "border-foreground text-foreground"
            : "border-transparent text-muted-foreground hover:text-foreground",
        )}
      >
        Settings
      </Link>
    </nav>
  );
}
