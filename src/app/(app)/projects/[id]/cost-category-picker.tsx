"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { cn } from "@/lib/utils";
import { COST_CODE_CATEGORIES, defaultCostCategory, UNCATEGORIZED } from "@/lib/trade-breakdown";
import { updateCostCodeCategory } from "./cost-actions";

type Props = {
  costCodeId: string;
  projectId: string;
  code: string;
  /** What is stored; null means the series default applies. */
  value: string | null;
  /** False until migration 0103 adds the column. */
  ready: boolean;
};

// Which trade a cost code counts under in the cash flow's By trade view. The
// first option is "use the default for this code's series", so a code nobody
// has touched still lands somewhere sensible and clearing a choice is one click.
export function CostCategoryPicker({ costCodeId, projectId, code, value, ready }: Props) {
  const router = useRouter();
  const [current, setCurrent] = useState(value ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [, startTransition] = useTransition();
  const fallback = defaultCostCategory(code) ?? UNCATEGORIZED;

  const onChange = async (next: string) => {
    const before = current;
    setCurrent(next);
    setSaving(true);
    setError(null);
    const res = await updateCostCodeCategory(costCodeId, projectId, next);
    setSaving(false);
    if (!res.ok) {
      setCurrent(before);
      setError(res.error);
      return;
    }
    startTransition(() => router.refresh());
  };

  return (
    <div>
      <select
        value={current}
        disabled={!ready || saving}
        onChange={(e) => onChange(e.target.value)}
        title={ready ? "Trade in the cash flow's By trade view" : "Needs migration 0103"}
        className={cn(
          "h-7 rounded-md border border-input bg-background px-1.5 text-xs",
          "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
          "disabled:cursor-not-allowed disabled:opacity-60",
          !current && "text-muted-foreground",
        )}
      >
        <option value="">{fallback} (default)</option>
        {COST_CODE_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      {error && <div className="mt-1 text-[11px] text-destructive">{error}</div>}
    </div>
  );
}
