import { Fragment } from "react";
import Link from "next/link";

import type { SupabaseClient } from "@supabase/supabase-js";

import { SubmittalCoverSheet } from "@/components/submittal-cover-sheet";
import { guardCapability } from "@/lib/roles-server";
import { loadWeeklyReportCover } from "@/lib/submittal-cover-data";
import { createClient } from "@/lib/supabase/server";
import {
  loadWeeklyReport,
  weeklyDerivedBaseline,
  weeklyProvenance,
  weeklySheet,
} from "@/lib/weekly-report-load";
import {
  filterLookahead,
  lookaheadCount,
} from "@/lib/schedule-lookahead";
import { SCOPE_ORDER, type TaskScope } from "@/lib/schedule-scope";
import { describeBasisShort } from "@/lib/weekly-schedule-basis";
import {
  MILESTONE_FIELDS,
  compareWbs,
  defaultWeekEnding,
  diffWords,
  dimensionDate,
} from "@/lib/weekly-report";

import { PrintButton } from "./print-button";
import { M, ProvenanceShell } from "./provenance";

type Params = { id: string };
type Search = { week?: string; scope?: string };

/**
 * Which discipline the look-ahead prints, from the query string.
 *
 * Anything unrecognised reads as no filter rather than as an empty sheet. A
 * typo in a URL should print the whole look-ahead, not silently print none of
 * it and leave somebody to notice the omission at the owner's end.
 */
function readScope(raw: string | undefined): TaskScope | null {
  if (!raw) return null;
  const hit = SCOPE_ORDER.find((s) => s.toLowerCase() === raw.trim().toLowerCase());
  return hit ?? null;
}

const isIso = (s: string | undefined): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

// The sheet that goes to Dimension.
//
// Laid out to match their spreadsheet section for section - Overview, Site
// Resources, Environment and Security, Progress - so the person receiving it
// can read it without relearning where anything is. Deliberately black on
// white with hard borders rather than the app's theme: this is printed, and a
// muted-foreground grey that reads fine on screen prints as illegible.
//
// The look-ahead is printed in its own box on this page rather than on a page
// of its own. The platform builds it from the schedule now, so there is nothing
// left to point somebody at: a box that says "see the following page" is a box
// that made sense when a human was pasting a Primavera export in behind.
//
// An ISSUED report prints from its frozen payload, not from a live derivation -
// see `weeklySheet`. What was sent has to stay what was sent.
//
// On screen the boxes that are Phil's to fill in are red and the derived ones
// are black, so "what is still mine to do on this report" is answered by
// looking at it. First sheet only - the photo page has nothing to fill in. See
// `weeklyProvenance` for what counts and globals.css for why none of it can
// reach paper.
export default async function WeeklyProgressPrintPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  await guardCapability("viewDailyProduction");

  const today = new Date().toISOString().slice(0, 10);
  const weekEnding = isIso(searchParams.week) ? searchParams.week : defaultWeekEnding(today);
  const view = await loadWeeklyReport(params.id, weekEnding);
  const r = weeklySheet(view);
  const prov = weeklyProvenance(view);
  const derived = weeklyDerivedBaseline(view);

  const milestones = MILESTONE_FIELDS.map((f) => ({
    label: f.label,
    date: r.milestones[f.key] ?? null,
    manual: prov.milestones[f.key] ?? false,
  }));
  // Filtered HERE, at render, never in the stored payload. An issued report
  // prints from a frozen look-ahead and what was sent has to stay what was
  // sent; narrowing the printed sheet to one discipline is a choice about this
  // printout, not an edit to the record.
  const scope = readScope(searchParams.scope);
  const lookahead = filterLookahead(r.lookahead, scope);
  const lookaheadTotal = lookaheadCount(lookahead);
  const lookaheadFullTotal = lookaheadCount(r.lookahead);

  // Zarina: "How about if when we export to pdf the weekly progress report,
  // the cover will automatically appear to the report with the right
  // information and Sus number."
  //
  // So it does. The cover is page one of this sheet when this week's report
  // is on a submittal, which means Print then Save as PDF produces the whole
  // package in one go - no second document to print, no merging afterwards,
  // and the SUS number comes from the submittal rather than being typed.
  //
  // Null when the week has not been put on a submittal yet, and the report
  // then prints exactly as it did before. Never a blank cover: a cover with
  // no number on it is worse than no cover.
  const { cover, reason: noCover } = await loadWeeklyReportCover(
    createClient() as unknown as SupabaseClient,
    params.id,
    weekEnding,
  );

  return (
    <ProvenanceShell manualCount={prov.manualCount}>
    <div className="mx-auto max-w-4xl bg-white p-2 text-black [print-color-adjust:exact] print:p-0">
      <div className="mb-3 flex items-center justify-between print:hidden">
        <Link
          href={`/projects/${params.id}/reports/weekly-progress?week=${weekEnding}`}
          className="text-sm text-blue-700 underline"
        >
          ← Back to the editor
        </Link>
        <PrintButton />
      </div>

      {cover && (
        <>
          {/* break-after so the report starts on a fresh sheet of paper, the
              way it would if the two had been merged. */}
          <div className="break-after-page">
            <SubmittalCoverSheet cover={cover} />
          </div>
          <p className="mb-3 text-xs text-muted-foreground print:hidden">
            Cover for {cover.number} is page one. It comes from the submittal,
            so the number, date and recipient follow whatever is recorded
            there. Print, then Save as PDF, and the cover and report come out
            as one file.
          </p>
        </>
      )}

      {/* Say WHY there is no cover. Zarina: "I dont see the cover page to
          weekly progress report generated." Nothing appeared and nothing
          explained it, so a working page and a broken one looked the same.
          On screen only - it must never reach Dimension's copy. */}
      {!cover && (
        <p className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 print:hidden">
          <span className="font-medium">No cover sheet on this one.</span>{" "}
          {noCover === "not-submitted" ? (
            <>
              This week&apos;s report is filed on{" "}
              <Link href={`/projects/${params.id}/deliverables`} className="font-medium underline">
                Exhibit S
              </Link>{" "}
              but is not on a submittal yet, so it has no SUS number to print.
              Open the Progress Reporting tab, tick the row, and the Create
              submittal button appears at the top of the list.
            </>
          ) : (
            <>
              No weekly progress report is filed for the week ending{" "}
              {dimensionDate(weekEnding)}. On{" "}
              <Link href={`/projects/${params.id}/deliverables`} className="font-medium underline">
                Exhibit S
              </Link>
              , Progress Reporting tab: press &ldquo;Log this week&apos;s
              report&rdquo;, then tick the new row and press Create submittal.
            </>
          )}{" "}
          Then come back here and print - the cover is picked up live, so an
          already-issued report does not need re-issuing for it. The report
          below prints on its own in the meantime.
        </p>
      )}

      {/* Discipline picker for the look-ahead. On screen only: pick, then
          print. Nothing else on the sheet is filtered - the progress figures,
          milestones and at-risk list still answer for the whole job, because
          a weekly report that silently reported on a quarter of the project
          would be a worse document than a long look-ahead. */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[11px] print:hidden">
        <span className="text-neutral-600">Look-ahead scope:</span>
        {([null, ...SCOPE_ORDER] as (TaskScope | null)[]).map((s) => {
          const on = scope === s;
          const qs = new URLSearchParams({ week: weekEnding });
          if (s) qs.set("scope", s);
          return (
            <Link
              key={s ?? "all"}
              href={`/projects/${params.id}/reports/weekly-progress/print?${qs.toString()}`}
              className={
                on
                  ? "rounded-full bg-neutral-900 px-2 py-0.5 text-white"
                  : "rounded-full border border-neutral-400 px-2 py-0.5 hover:bg-neutral-100"
              }
            >
              {s ?? "All"}
              {s ? ` (${lookaheadCount(filterLookahead(r.lookahead, s))})` : ` (${lookaheadFullTotal})`}
            </Link>
          );
        })}
      </div>

      {view.status !== "issued" ? (
        <p className="mb-2 border border-amber-500 bg-amber-50 px-2 py-1 text-[11px] print:hidden">
          This is a draft, derived live. Issue it from the editor to freeze the
          figures as sent.
        </p>
      ) : (
        <p className="mb-2 border border-neutral-400 bg-neutral-50 px-2 py-1 text-[11px] print:hidden">
          Issued copy. Every figure below is read back from the snapshot taken
          when this was issued, so it reproduces exactly what Dimension was
          sent - even if a field report has been corrected since.
        </p>
      )}

      <div className="border border-neutral-400 text-[11px] leading-snug">
        <h1 className="border-b border-neutral-400 py-1 text-center text-sm font-bold">
          {view.projectName} Weekly Report
        </h1>

        <Band>Overview</Band>
        <Row label="Week Ending" value={dimensionDate(view.weekEnding)} boxed>
          <RowPair
            label="Dimension Construction Manager"
            value={r.header.dimensionCm}
            manual={prov.dimensionCm}
          />
        </Row>
        <Row label="Period covered" value={`${dimensionDate(view.period.start)} to ${dimensionDate(view.period.end)}`}>
          <RowPair
            label="EPC Reporting Manager"
            value={r.header.epcReportingManager}
            manual={prov.epcReportingManager}
          />
        </Row>
        <Row
          label="EPC Team Members and roles"
          value={r.header.epcTeam}
          wide
          manual={prov.epcTeam}
        />

        <Band>Site Resources</Band>
        <div className="flex border-b border-neutral-400">
          <Cell head>Contractors:</Cell>
          <div className="flex-1 p-1">
            <table className="w-full text-[10px]">
              <thead>
                <tr className="text-center font-bold">
                  <th className="px-1 py-0.5">Contractor Name</th>
                  <th className="px-1 py-0.5">Scope</th>
                  <th className="px-1 py-0.5">Headcount This Week</th>
                  <th className="px-1 py-0.5">Last Date Onsite</th>
                  <th className="px-1 py-0.5">End Date</th>
                </tr>
              </thead>
              <tbody>
                {r.contractors.map((c) => {
                  // Per cell, not per row: a headcount read off the field
                  // reports sits next to an end date only we can know.
                  const typed = prov.contractors[c.key] ?? [];
                  return (
                    <tr key={c.key} className="text-center">
                      <td className="px-1 py-0.5 text-left">
                        <M on={typed.includes("name")}>{c.name}</M>
                      </td>
                      <td className="px-1 py-0.5">
                        <M on={typed.includes("scope")}>{c.scope || "N/A"}</M>
                      </td>
                      <td className="border border-neutral-400 px-1 py-0.5">
                        <M on={typed.includes("headcount")}>{c.headcount ?? "N/A"}</M>
                      </td>
                      <td className="border border-neutral-400 px-1 py-0.5">
                        <M on={typed.includes("lastOnsite")}>
                          {c.lastOnsite ? dimensionDate(c.lastOnsite) : "N/A"}
                        </M>
                      </td>
                      <td className="border border-neutral-400 px-1 py-0.5">
                        <M on={typed.includes("endDate")}>
                          {c.endDate ? dimensionDate(c.endDate) : "N/A"}
                        </M>
                      </td>
                    </tr>
                  );
                })}
                {r.contractors.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-1 py-0.5 text-left">
                      N/A
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <p className="mt-0.5 text-[8.5px] text-neutral-600">
              Headcount is the peak day on site during the period. Total effort
              for the week is reported as man-hours below.
            </p>
          </div>
        </div>

        <div className="flex border-b border-neutral-400">
          <Cell head>Equipment:</Cell>
          <div className="flex-1 p-1">
            <table className="w-[60%] text-[10px]">
              <thead>
                <tr className="text-center font-bold">
                  <th className="px-1 py-0.5">Equipment Type</th>
                  <th className="px-1 py-0.5">Quantity</th>
                </tr>
              </thead>
              <tbody>
                {r.equipment.map((e) => {
                  const typed = prov.equipment[e.key] ?? [];
                  return (
                    <tr key={e.key} className="text-center">
                      <td className="px-1 py-0.5 text-left">
                        <M on={typed.includes("name")}>{e.name}</M>
                      </td>
                      <td className="border border-neutral-400 px-1 py-0.5">
                        <M on={typed.includes("quantity")}>{e.quantity ?? "N/A"}</M>
                      </td>
                    </tr>
                  );
                })}
                {r.equipment.length === 0 && (
                  <tr>
                    <td colSpan={2} className="px-1 py-0.5 text-left">
                      N/A
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <Row
          label="Man-hours"
          value={`${r.manHours.week.toLocaleString()} this week`}
          boxed
        >
          <RowPair
            label="Man-hours to Date"
            value={r.manHours.cumulative ? r.manHours.cumulative.toLocaleString() : "N/A"}
          />
        </Row>

        <Band>Environment, Security and Safety</Band>
        <Row
          label="Environment Concerns"
          value={r.environment || "N/A"}
          wide
          multiline
          against={derived.environment}
        />
        <Row
          label="Security Concerns"
          value={r.security || "N/A"}
          wide
          multiline
          against={derived.security}
        />
        <Row label="Safety" value={r.safety || "N/A"} wide multiline against={derived.safety} />
        <Row
          label="Date of Most Recent SWPPP Inspection"
          // Never "N/A": on a permit inspection that reads as "not required",
          // and a blank that slipped through should say what it is.
          value={r.swppp ? dimensionDate(r.swppp) : "Date not entered"}
          boxed
          manual={prov.swppp}
        >
          <RowPair
            label="Weather This Week"
            value={r.weather || "N/A"}
            against={derived.weather}
          />
        </Row>

        <Band>Progress</Band>
        {/* Provenance, on a backdated report only. Everything in this section -
            position, milestones, look-ahead - is read from one copy of the
            schedule, and a report reconstructed from the copy saved that week
            is a different claim from one written that week. Said once, at the
            top, rather than repeated against each box. */}
        {describeBasisShort(r.scheduleBasis) && (
          <div className="border-b border-neutral-400 px-2 py-0.5 text-[9px] text-neutral-600">
            {describeBasisShort(r.scheduleBasis)}
          </div>
        )}
        <Row
          label="Project Position"
          value={r.position || "N/A"}
          wide
          multiline
          against={derived.position}
        />
        <div className="flex border-b border-neutral-400">
          <Cell head>Milestone Tracking:</Cell>
          <div className="flex-1 p-1">
            <table className="text-[10px]">
              <tbody>
                {milestones.map((m) => (
                  <tr key={m.label}>
                    <td className="px-1 py-0.5 text-right">{m.label}</td>
                    <td className="px-2 py-0.5">Date expected by EPC:</td>
                    <td className="border border-neutral-400 px-2 py-0.5 text-center">
                      <M on={m.manual}>{m.date ? dimensionDate(m.date) : "N/A"}</M>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <Row
          label="Work This Week"
          value={r.workThisWeek || "N/A"}
          wide
          multiline
          against={derived.workThisWeek}
        />

        <div className="border-b border-neutral-400">
          <div className="flex">
            <Cell head>
              3 Week Look Ahead{scope ? ` - ${scope} only` : ""}:
            </Cell>
            <div className="flex-1 px-2 py-1">
              {r.lookaheadNote ? (
                <p className="wr-manual whitespace-pre-wrap">{r.lookaheadNote}</p>
              ) : (
                <p className="text-neutral-600">
                  Activities scheduled for the three weeks following this
                  reporting period, from the project schedule.
                  {/* Said on the printed sheet, not just on screen. A sheet
                      that quietly leaves out mechanical and electrical reads
                      as the whole look-ahead to whoever receives it. */}
                  {scope
                    ? ` ${scope} scope only; ${lookaheadFullTotal - lookaheadTotal} ${
                        lookaheadFullTotal - lookaheadTotal === 1
                          ? "activity in other disciplines is"
                          : "activities in other disciplines are"
                      } not shown.`
                    : ""}
                </p>
              )}
            </div>
          </div>

          {lookaheadTotal === 0 ? (
            <p className="px-2 pb-1 text-[10px]">
              {scope && lookaheadFullTotal > 0
                ? `No ${scope.toLowerCase()} work is projected in the three weeks after this period. ${lookaheadFullTotal} ${lookaheadFullTotal === 1 ? "activity is" : "activities are"} scheduled in other disciplines.`
                : "No work is projected in the three weeks after this period."}
            </p>
          ) : (
            <div className="px-2 pb-2">
              {/* No Status column, on purpose. Zarina, 2026-12-02: "I dont
                  want dimension to see what is in progress and not. Please
                  remove them in the print out." The look-ahead is what we
                  intend to do over the next three weeks, and a per-activity
                  Complete / In Progress / Not Started turned that into a
                  running commentary on how far behind each line is.

                  Dropped at RENDER, not in the payload, the same way the
                  discipline filter above works: the stored look-ahead still
                  carries each task's status, the schedule page still shows it,
                  and an issued report's frozen copy is untouched. What changes
                  is only what the sheet prints. Put it back by restoring the
                  Th, the Td, and the colSpans below (5 -> 6, 4 -> 5). */}
              <table className="w-full border-collapse text-[9.5px]">
                <thead>
                  <tr className="bg-[#1f4e79] text-white [print-color-adjust:exact]">
                    <Th className="w-14">WBS</Th>
                    <Th>Activity</Th>
                    <Th className="w-40">Responsible</Th>
                    <Th className="w-20">Start</Th>
                    <Th className="w-20">Finish</Th>
                  </tr>
                </thead>
                <tbody>
                  {lookahead.map((w) => (
                    <Fragment key={w.weekStart}>
                      <tr className="bg-[#bdd7ee] [print-color-adjust:exact]">
                        <td
                          colSpan={5}
                          className="border border-neutral-500 px-1 py-0.5 font-bold uppercase tracking-wide"
                        >
                          {w.label}
                        </td>
                      </tr>
                      {w.tasks.length === 0 ? (
                        <tr>
                          <td
                            colSpan={5}
                            className="border border-neutral-500 px-1 py-0.5 italic"
                          >
                            No scheduled work.
                          </td>
                        </tr>
                      ) : (
                        groupByParent(w.tasks).map((g) => (
                          <Fragment key={g.parent ?? `-${g.tasks[0].wbs}`}>
                            {/* The parent as a summary row, the way the
                                schedule reads. Week three said "Delivery"
                                with nothing to say delivery of what - the
                                branch above it is what names it. */}
                            {g.parent && (
                              <tr className="bg-neutral-100 [print-color-adjust:exact]">
                                <Td className="font-bold">{g.parentWbs}</Td>
                                <td
                                  colSpan={4}
                                  className="border border-neutral-500 px-1 py-0.5 text-left font-bold"
                                >
                                  {g.parentName}
                                </td>
                              </tr>
                            )}
                            {g.tasks.map((t) => (
                              <tr key={t.wbs} className="align-top">
                                <Td>{t.wbs}</Td>
                                <Td className={`text-left ${g.parent ? "pl-4" : ""}`}>{t.name}</Td>
                                <Td className="text-left">{t.assignedTo ?? "-"}</Td>
                                <Td>{dimensionDate(t.start)}</Td>
                                <Td>{dimensionDate(t.end)}</Td>
                              </tr>
                            ))}
                          </Fragment>
                        ))
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <Row
          label="Open Schedule Risks"
          value={r.risks || "N/A"}
          wide
          multiline
          against={derived.risks}
        />
      </div>

      <p className="mt-1 text-[10px]">
        {view.photos.length > 0
          ? `Photos on the following page${view.photos.length > 6 ? "s" : ""}. Complete all fields above. Put N/A as needed.`
          : "Complete all fields above. Put N/A as needed."}
      </p>

      {/* ---- Photos, from the period's approved field reports ---- */}
      {view.photos.length > 0 && (
        <div className="mt-6 break-before-page border border-neutral-400 print:mt-0">
          <h2 className="border-b border-neutral-400 py-1 text-center text-sm font-bold">
            {view.projectName} - Progress Photos
          </h2>
          {r.photoNote && (
            <p className="border-b border-neutral-400 px-2 py-1 text-[11px] whitespace-pre-wrap">
              {r.photoNote}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2 p-2">
            {view.photos.map((ph) => (
              <figure key={ph.key} className="break-inside-avoid border border-neutral-300">
                {ph.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={ph.url}
                    alt={ph.caption ?? `Site photo ${dimensionDate(ph.day)}`}
                    className="h-56 w-full object-cover"
                  />
                ) : (
                  <div className="flex h-56 w-full items-center justify-center text-[10px]">
                    Photo unavailable
                  </div>
                )}
                <figcaption className="border-t border-neutral-300 px-1 py-0.5 text-[9px]">
                  {dimensionDate(ph.day)} - {ph.who}
                  {ph.caption ? ` - ${ph.caption}` : ""}
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      )}

      <footer className="mt-2 text-[9px] text-neutral-500">
        {view.projectName}
        {view.client ? ` - ${view.client}` : ""} - week ending{" "}
        {dimensionDate(view.weekEnding)} - generated by the AHC PM Platform
        {view.status === "issued" && view.issuedAt
          ? ` - issued ${new Date(view.issuedAt).toLocaleDateString()}`
          : " - DRAFT"}
      </footer>
    </div>
    </ProvenanceShell>
  );
}

// ---------------------------------------------------------------------------
// Layout primitives. Dimension's form is a label column against a value
// column, banded by section, so that is what these are - kept local because
// nothing else in the app has this shape.

function Band({ children }: { children: React.ReactNode }) {
  return (
    <div className="border-b border-neutral-400 bg-[#bdd7ee] py-0.5 text-center text-[11px] font-bold uppercase [print-color-adjust:exact]">
      {children}
    </div>
  );
}

function Cell({ head, children }: { head?: boolean; children: React.ReactNode }) {
  return (
    <div
      className={
        head
          ? "w-44 shrink-0 px-2 py-1 text-right font-bold"
          : "flex-1 px-2 py-1"
      }
    >
      {children}
    </div>
  );
}

function Row({
  label,
  value,
  children,
  wide,
  boxed,
  multiline,
  manual,
  against,
}: {
  label: string;
  value: string;
  children?: React.ReactNode;
  wide?: boolean;
  boxed?: boolean;
  multiline?: boolean;
  /** True when a person typed this value rather than the platform deriving it. */
  manual?: boolean;
  /**
   * The text the platform generated. When given, the value is rendered as a
   * word diff against it and only the words we added or changed are marked,
   * instead of the whole box.
   */
  against?: string;
}) {
  return (
    <div className="flex border-b border-neutral-400">
      <Cell head>{label}:</Cell>
      <div
        className={
          wide
            ? "flex-1 whitespace-pre-wrap px-2 py-1"
            : boxed
              ? "w-52 border border-neutral-400 px-2 py-1 text-center font-bold"
              : "w-52 px-2 py-1 text-center"
        }
      >
        {against !== undefined ? (
          <Edits base={against} text={multiline ? value : value || "N/A"} />
        ) : (
          <M on={manual === true}>{multiline ? value : value || "N/A"}</M>
        )}
      </div>
      {children}
    </div>
  );
}

// A look-ahead week in schedule order: activities sorted by WBS and gathered
// under the branch they sit in, so the owner reads it the way the schedule
// reads rather than as a flat list of "Delivery" and "Lead Time" rows.
// `parent` arrives as "<wbs> <name>" from parentLabel.
type LookaheadRow = { wbs: string; parent?: string | null };
function groupByParent<T extends LookaheadRow>(tasks: T[]) {
  const groups: {
    parent: string | null;
    parentWbs: string;
    parentName: string;
    tasks: T[];
  }[] = [];
  const sorted = [...tasks].sort((a, b) => compareWbs(a.wbs, b.wbs));
  for (const t of sorted) {
    const parent = t.parent ?? null;
    const last = groups[groups.length - 1];
    if (last && last.parent === parent) {
      last.tasks.push(t);
      continue;
    }
    const space = parent ? parent.indexOf(" ") : -1;
    groups.push({
      parent,
      parentWbs: parent && space > 0 ? parent.slice(0, space) : "",
      parentName: parent && space > 0 ? parent.slice(space + 1) : (parent ?? ""),
      tasks: [t],
    });
  }
  return groups;
}

function Th({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <th
      className={`border border-neutral-500 px-1 py-0.5 text-center font-bold ${className ?? ""}`}
    >
      {children}
    </th>
  );
}

function Td({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    // Centred by default. A caller asking for text-left or its own left
    // padding gets it - with both classes on the cell, Tailwind's stylesheet
    // order decided, and text-center won, so every "text-left" here was
    // silently ignored.
    <td
      className={`border border-neutral-500 py-0.5 ${
        /\btext-left\b/.test(className ?? "") ? "" : "text-center"
      } ${/\bpl-/.test(className ?? "") ? "pr-1" : "px-1"} ${className ?? ""}`}
    >
      {children}
    </td>
  );
}

function RowPair({
  label,
  value,
  manual,
  against,
}: {
  label: string;
  value: string;
  manual?: boolean;
  against?: string;
}) {
  return (
    <>
      <div className="w-52 shrink-0 px-2 py-1 text-right font-bold">{label}:</div>
      <div className="flex-1 border border-neutral-400 px-2 py-1 text-center">
        {against !== undefined ? (
          <Edits base={against} text={value || "N/A"} />
        ) : (
          <M on={manual === true}>{value || "N/A"}</M>
        )}
      </div>
    </>
  );
}

/**
 * A box the platform wrote, with our edits marked word by word. Unchanged
 * sentences stay black, so the sheet says which parts of the summary are still
 * the platform's rather than reddening a paragraph because one line moved.
 */
function Edits({ base, text }: { base: string; text: string }) {
  const segments = diffWords(base, text);
  if (segments.length === 0) return <>{text}</>;
  return (
    <>
      {segments.map((seg, i) =>
        seg.added ? (
          <span key={i} className="wr-manual">
            {seg.text}
          </span>
        ) : (
          <Fragment key={i}>{seg.text}</Fragment>
        ),
      )}
    </>
  );
}

