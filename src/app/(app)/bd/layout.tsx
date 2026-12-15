import { PageShell } from "@/components/nav/page-shell";
import { getEffectiveRole, guardCapability } from "@/lib/roles-server";
import { canWith } from "@/lib/roles";
import { BdTabs } from "./_components/bd-tabs";

export const metadata = {
  title: "Business Development & Preconstruction - AHC PM Platform",
};

export default async function BdLayout({ children }: { children: React.ReactNode }) {
  await guardCapability("viewBD");
  const { effective, grants } = await getEffectiveRole();
  return (
    <PageShell wide>
      <div className="space-y-6">
        <BdTabs canRunRfp={canWith(effective, grants, "runRfp")} />
        {children}
      </div>
    </PageShell>
  );
}
