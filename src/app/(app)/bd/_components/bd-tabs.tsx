"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

// Dashboard first: BD opens on the overview, and every number there links to
// the list behind it. The site nav and the BD-only home redirect go there too.
const TABS = [
  { href: "/bd/dashboard", label: "Dashboard", match: (p: string) => p.startsWith("/bd/dashboard") },
  { href: "/bd", label: "Follow-ups", match: (p: string) => p === "/bd" },
  {
    href: "/bd/pipeline",
    label: "Pipeline",
    match: (p: string) => p.startsWith("/bd/pipeline") || p.startsWith("/bd/opportunities"),
  },
  { href: "/bd/clients", label: "Clients", match: (p: string) => p.startsWith("/bd/clients") },
  { href: "/bd/weekly", label: "Weekly", match: (p: string) => p.startsWith("/bd/weekly") },
];
// Owners is settings (names, emails, weekly goals), not a place you work, so it
// sits at the end of the bar as a link rather than a tab.

export function BdTabs() {
  const pathname = usePathname() ?? "";
  return (
    <nav className="-mx-1 flex gap-1 overflow-x-auto border-b pb-px text-sm">
      {TABS.map((t) => (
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
        Owners &amp; goals
      </Link>
    </nav>
  );
}
