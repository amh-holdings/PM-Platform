"use client";

// The opportunity page's forms, in a side panel that opens only when asked.
//
// Before 2026-12-15 every form on the page (log a touch, add a bid, record the
// outcome, edit details) was open at once, and the numbers that matter sat
// under them. Now the page reads first and each form is one click away.
//
// Follows the popup in projects/[id]/schedule/task-records-dialog.tsx: a fixed
// overlay, role="dialog", Escape and the close button shut it. Unlike that
// one, a click on the backdrop does NOT close it - these panels hold typed
// input, and a stray click should not throw it away.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal, useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { LOSS_REASONS, LOSS_REASON_LABEL, todayIso } from "@/lib/bd";
import { cn } from "@/lib/utils";
import { FormPanelContext } from "./action-form";
import { Field, TextArea, controlClass, formGrid } from "./fields";

export type PanelKey = "log" | "bid" | "edit" | "outcome" | "delete";

type PanelDef = { title: string; body: React.ReactNode };

const PanelCtx = createContext<{ open: (key: PanelKey) => void; has: (key: PanelKey) => boolean } | null>(null);

/**
 * Holds the page's panels and which one is open. Server-rendered forms come in
 * as `panels`; anything on the page opens one with PanelButton.
 *
 * Links into the page still land: #outcome on an open job opens Record
 * outcome, #log opens Log touch. On a closed job #outcome is the Outcome card
 * on the page, so the browser's own scroll handles it.
 */
export function PanelProvider({
  panels,
  children,
}: {
  panels: Partial<Record<PanelKey, PanelDef>>;
  children: React.ReactNode;
}) {
  const [current, setCurrent] = useState<PanelKey | null>(null);
  const close = useCallback(() => setCurrent(null), []);
  const has = useCallback((key: PanelKey) => !!panels[key], [panels]);

  useEffect(() => {
    function fromHash() {
      const h = window.location.hash;
      if (h === "#outcome" && panels.outcome) setCurrent("outcome");
      else if (h === "#log" && panels.log) setCurrent("log");
    }
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
    // The panel set is fixed for the life of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ctx = useMemo(() => ({ open: (key: PanelKey) => setCurrent(key), has }), [has]);
  const def = current ? panels[current] : undefined;

  return (
    <PanelCtx.Provider value={ctx}>
      {children}
      {current && def && (
        <SidePanel title={def.title} onClose={close}>
          {def.body}
        </SidePanel>
      )}
    </PanelCtx.Provider>
  );
}

function SidePanel({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea, button[data-autofocus]")?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  // Closing on a successful save drops the #outcome / #log hash too, so a
  // refresh does not open the panel again.
  const panelValue = useMemo(
    () => ({
      onSaved: () => {
        if (window.location.hash) history.replaceState(null, "", window.location.pathname + window.location.search);
        onClose();
      },
      onCancel: onClose,
    }),
    [onClose],
  );

  // Portaled to <body> so nothing in the app shell can offset the overlay.
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex h-full w-full max-w-xl flex-col bg-background shadow-xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-3">
          <h2 className="text-base font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="h-7 w-7 rounded border text-sm text-muted-foreground hover:bg-muted"
            aria-label="Close"
            title="Close (Esc)"
          >
            ×
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <FormPanelContext.Provider value={panelValue}>{children}</FormPanelContext.Provider>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Opens one of the page's panels. Renders nothing if the page has no such panel. */
export function PanelButton({
  panel,
  children,
  variant = "default",
  link,
}: {
  panel: PanelKey;
  children: React.ReactNode;
  variant?: "default" | "outline";
  /** Render as an inline text link instead of a button. */
  link?: boolean;
}) {
  const ctx = useContext(PanelCtx);
  if (!ctx?.has(panel)) return null;
  if (link) {
    return (
      <button
        type="button"
        onClick={() => ctx.open(panel)}
        className="text-sm font-medium text-foreground underline-offset-4 hover:underline"
      >
        {children}
      </button>
    );
  }
  return (
    <Button type="button" size="sm" variant={variant} onClick={() => ctx.open(panel)}>
      {children}
    </Button>
  );
}

/** The "..." menu in the header. Items open panels. */
export function MoreMenu({ items }: { items: { panel: PanelKey; label: string; destructive?: boolean }[] }) {
  const ctx = useContext(PanelCtx);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const shown = items.filter((i) => ctx?.has(i.panel));
  if (!shown.length) return null;

  return (
    <div ref={ref} className="relative">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="More actions"
        onClick={() => setOpen((o) => !o)}
      >
        ...
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-1 min-w-44 rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
          {shown.map((i) => (
            <button
              key={i.panel}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                ctx?.open(i.panel);
              }}
              className={cn(
                "block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-muted",
                i.destructive && "text-destructive",
              )}
            >
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function DeleteSubmit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant="destructive" disabled={pending}>
      {pending ? "Deleting..." : "Delete job"}
    </Button>
  );
}

/** Delete, confirmed inside the page. No browser confirm popup. */
export function DeleteConfirm({ action, name, bidCount }: { action: () => Promise<void>; name: string; bidCount: number }) {
  const panel = useContext(FormPanelContext);
  return (
    <form action={action} className="space-y-4">
      <p className="text-sm">
        Delete <span className="font-medium">{name}</span>
        {bidCount > 0 ? ` and its ${bidCount} bid${bidCount === 1 ? "" : "s"}` : ""}? This cannot be undone.
      </p>
      <p className="text-sm text-muted-foreground">
        If the job closed, Record outcome keeps it in the win rate. Delete is for a job entered by mistake.
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" data-autofocus onClick={panel?.onCancel}>
          Cancel
        </Button>
        <DeleteSubmit />
      </div>
    </form>
  );
}

const OUTCOMES = [
  { value: "won", label: "Won" },
  { value: "lost", label: "Lost" },
  { value: "no_bid", label: "No-bid (we passed)" },
  { value: "dead", label: "Dead (client cancelled)" },
  { value: "retired", label: "Retired (dropped from the portfolio)" },
];

/**
 * Record outcome fields. Loss reason, who won and their price only show for a
 * loss. Hidden fields are removed, not just hidden, so a loss reason picked
 * and then switched to Won is not sent. The server still requires a reason on
 * a loss.
 */
export function OutcomeFields() {
  const [outcome, setOutcome] = useState("");
  const lost = outcome === "lost";
  return (
    <div className={formGrid(true)}>
      <Field label="Result" htmlFor="outcome" required>
        <select
          id="outcome"
          name="outcome"
          required
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
          className={controlClass}
        >
          <option value="">Pick one</option>
          {OUTCOMES.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Decision date" htmlFor="outcome_date">
        <Input id="outcome_date" name="outcome_date" type="date" defaultValue={todayIso()} />
      </Field>
      {lost && (
        <>
          <Field label="Loss reason" htmlFor="loss_reason" required className="sm:col-span-2">
            <select id="loss_reason" name="loss_reason" required defaultValue="" className={controlClass}>
              <option value="">Pick one</option>
              {LOSS_REASONS.map((r) => (
                <option key={r} value={r}>
                  {LOSS_REASON_LABEL[r]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Who won" htmlFor="winner" hint="If known">
            <Input id="winner" name="winner" />
          </Field>
          <Field label="Winning price" htmlFor="winning_price" hint="If known">
            <MoneyInput id="winning_price" name="winning_price" />
          </Field>
        </>
      )}
      <Field label="Notes" htmlFor="outcome_notes" className="sm:col-span-2">
        <TextArea name="outcome_notes" rows={3} />
      </Field>
    </div>
  );
}
