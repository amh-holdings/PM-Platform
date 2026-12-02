import type { SupabaseClient } from "@supabase/supabase-js";
import { notFound } from "next/navigation";

import { SubmittalCoverSheet } from "@/components/submittal-cover-sheet";
import { guardCapability } from "@/lib/roles-server";
import { loadSubmittalCover } from "@/lib/submittal-cover-data";
import { createClient } from "@/lib/supabase/server";

import { PrintButton } from "./print-button";

// The AHC submittal cover on its own, for a submittal that is not a weekly
// progress report. The weekly report prints its own cover as page one - see
// reports/weekly-progress/print - so this is the fallback for everything else.
//
// The sheet itself is SubmittalCoverSheet, shared by both, so the two can
// never drift apart.

type Params = { sid: string };

export default async function SubmittalCoverPage({ params }: { params: Params }) {
  await guardCapability("viewDeliverables");
  const supabase = createClient();
  const cover = await loadSubmittalCover(supabase as unknown as SupabaseClient, params.sid);
  if (!cover) notFound();

  return (
    <div className="min-h-screen bg-neutral-100 py-6 print:bg-white print:py-0">
      <div className="mx-auto mb-3 flex max-w-[816px] items-center justify-between px-4 text-sm print:hidden">
        <span className="text-neutral-600">Submittal {cover.number}. Print, then choose Save as PDF.</span>
        <PrintButton />
      </div>
      <SubmittalCoverSheet cover={cover} />
    </div>
  );
}
