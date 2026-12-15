"use client";

import { createContext, useContext, useEffect, useRef } from "react";
import { useFormState, useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import type { BdFormState } from "../form-state";

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending} size="sm">
      {pending ? "Saving..." : label}
    </Button>
  );
}

/**
 * Set by a side panel around the forms it holds. A form inside one closes the
 * panel after a successful save and shows a Cancel button. Outside a panel
 * nothing changes: the form clears itself and stays on the page.
 */
export const FormPanelContext = createContext<{ onSaved: () => void; onCancel: () => void } | null>(null);

/**
 * Every BD form: posts to a server action, shows its error, and clears itself
 * after a save that did not navigate away (log a touch, add a bid, add a
 * contact) by remounting on the action's `saved` counter. A failed save keeps
 * what was typed: the form does not remount on an error.
 */
export function ActionForm({
  action,
  submitLabel,
  children,
  className,
}: {
  action: (prev: BdFormState, formData: FormData) => Promise<BdFormState>;
  submitLabel: string;
  children: React.ReactNode;
  className?: string;
}) {
  const [state, formAction] = useFormState(action, {});
  const panel = useContext(FormPanelContext);
  const seen = useRef(state.saved);
  useEffect(() => {
    if (state.saved && state.saved !== seen.current) {
      seen.current = state.saved;
      panel?.onSaved();
    }
  }, [state.saved, panel]);
  return (
    <form key={state.saved ?? 0} action={formAction} className={className ?? "space-y-4"}>
      {children}
      {state.error && (
        <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {state.error}
        </div>
      )}
      <div className="flex justify-end gap-2">
        {panel && (
          <Button type="button" variant="ghost" size="sm" onClick={panel.onCancel}>
            Cancel
          </Button>
        )}
        <Submit label={submitLabel} />
      </div>
    </form>
  );
}
