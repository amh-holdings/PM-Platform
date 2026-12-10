"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { createBidSheet } from "./actions";

export function StartBidSheet({ opportunityId }: { opportunityId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    const r = await createBidSheet(opportunityId);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    startTransition(() => router.refresh());
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Starts from the template: sections B through G with every line, the general conditions at the template&apos;s
        starter rates, and the quantities from this bid&apos;s takeoff. Every line starts subcontracted.
      </p>
      <Button type="button" onClick={start} disabled={busy || pending}>
        {busy ? "Starting..." : "Start the bid sheet"}
      </Button>
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">
          {error}
        </p>
      )}
    </div>
  );
}
