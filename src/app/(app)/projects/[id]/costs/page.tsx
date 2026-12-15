import { guardCapability } from "@/lib/roles-server";

import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import Link from "next/link";
import { CostCodesSection } from "../cost-section";
import { CostSuggestionsPanel } from "./cost-suggestions-panel";

type Params = { id: string };

export default async function ProjectCostsPage({ params }: { params: Params }) {
  await guardCapability("viewCosts");
  const {data:handoff}=await bdClient(createClient()).from("bd_project_handoffs").select("project_id").eq("project_id",params.id).maybeSingle();
  return (
    <div className="space-y-6">
      {handoff && <Link href={`/projects/${params.id}/preconstruction-handoff`} className="inline-block rounded-md border px-3 py-2 text-sm underline">Review preconstruction handoff</Link>}
      <CostSuggestionsPanel projectId={params.id} />
      <CostCodesSection projectId={params.id} />
    </div>
  );
}
