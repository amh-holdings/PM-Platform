"use client";

// The schedule, on one screen.
//
// This replaces three tabs - Table, Edit and Gantt - that between them made
// the schedule hard to read and harder to adjust. The columns that told you a
// task's float were on one tab, the cells that let you change its dates were
// on a second, and the bar that showed you when it ran was on a third. So
// every adjustment was: read the float here, switch, type there, save, switch
// again to see whether it worked. Nothing about that is the schedule's fault.
//
// Now there is one grid, editable, with the derived columns in it, and the
// bars beside it on the same rows. Everything the three tabs did survives:
// the six filters and the weighted progress roll-up came from Table, the
// draft-and-save editing and structural moves from Edit, the draggable bars
// from Gantt.
//
// Two things are new and are the point of the exercise. The outline collapses,
// because 71 tasks becomes 200 when electrical lands and a flat list that long
// is a schedule you scroll rather than read. And the forecast recalculates
// over the unsaved draft, so you see what an edit does to float and to the
// finish date before you commit it rather than after.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  addWorkingDays,
  durationInWorkingDays,
  parseIso,
  snapBack,
  snapForward,
  toIso,
  workingDaysBetween,
  type CalendarLike,
} from "@/lib/schedule-calendar";
import { parsePredecessors, type CpmOutput, type RelType } from "@/lib/schedule-cpm";
import { headDirection, linkPoints, toPath } from "@/lib/schedule-links";
import {
  durationFromDates,
  nextChildCode,
  nextTopLevelCode,
  parentCodeOf,
  planDrop,
  buildRowIndex,
  describeDraftReplaced,
  describeHiddenRows,
  describeSavedCells,
  pendingDraftFields,
  withoutTaskDraft,
  nearbyPredecessors,
  rowRefsAreSafe,
  planChainLink,
  planIndent,
  planMove,
  planOutdent,
  planSortByWbs,
  outOfWbsOrder,
  planUnlink,
  toRowRefs,
  toWbsRefs,
  type LinkPlan,
  type RowIndex,
  reconcileDates,
  scheduleOrder,
  shiftDates,
  type DateField,
  type DropPlan,
  type EditTask,
  type StructurePlan,
  type TaskDraft,
} from "@/lib/schedule-edit";
import { buildProgress, type Progress } from "@/lib/schedule-rollup";
import { buildSummaryStatus } from "@/lib/schedule-summary-status";
import {
  collapseToLevel,
  outlineDepth,
  revealTask,
  summaryCodes,
  toggleBranch,
  visibleRows,
} from "@/lib/schedule-tree";
import type { TaskConstraintState } from "@/lib/schedule-constraints";
import {
  applyStructurePlan,
  bulkUpdateScheduleTasks,
  deleteScheduleTasks,
  describeTaskDeletion,
  setTaskProgressByHand,
  type TaskPatch,
} from "../schedule-actions";
import {
  BarRow,
  DAY_MS,
  HEADER_H,
  Legend,
  GUTTER_W,
  ROW_H,
  TimelineGrid,
  TimelineHeader,
  ZOOMS,
  shortDate,
  useGanttGeometry,
} from "./schedule-bars";
import {
  datesTheForecastWillReplace,
  describeForecastOverwrite,
} from "@/lib/schedule-sync";
import { InsertRowMenu } from "./insert-row-menu";
import { TaskRecordsDialog, type RecordsTab } from "./task-records-dialog";
import { attachDocumentToTask } from "../schedule-task-records-actions";
import { uploadProjectDocument } from "../upload-document";
import {
  describeRecordCounts,
  hasRecords,
  type TaskRecordCounts,
} from "@/lib/schedule-task-records";
import { TaskEditDialog, TaskEditForm } from "./task-edit-dialog";
import { hasLinkErrors } from "./predecessor-editor";
import type { ScheduleTaskRow } from "./schedule-types";
import {
  TASK_TYPES,
  TASK_TYPE_HELP,
  TASK_TYPE_LABELS,
  completionNeedsAType,
  progressCanBeSetByHand,
} from "@/lib/schedule-task-type";
import {
  STATUS_TONE,
  progressBarTone,
  statusDotLabel,
  statusDotTone,
  rowTone,
} from "@/lib/schedule-status-tone";
import { scheduleProgressHint } from "@/lib/schedule-progress-hint";

// Fields the grid edits in place. Anything not here is either derived (float,
// projected dates), owned by another workflow (progress comes from approved
// field reports, baselines from the baseline action), or too structured for a
// cell (date constraints, the risk flags) and lives in the task dialog.
const FIELDS = [
  "task_name",
  "assigned_to",
  "phase",
  "status",
  "duration_days",
  "start_date",
  "end_date",
  "predecessors",
  "task_type",
] as const;

type Field = (typeof FIELDS)[number];

// The three cells that are really one fact. Editing any of them settles the
// other two.
const DATE_FIELDS: readonly Field[] = ["start_date", "end_date", "duration_days"];

type ColumnKey =
  | "row"
  | "code"
  | "task"
  | "assigned"
  | "phase"
  | "status"
  | "type"
  | "progress"
  | "dur"
  | "start"
  | "finish"
  | "projected"
  | "float"
  | "variance"
  | "predecessors"
  | "records";

type Column = {
  key: ColumnKey;
  label: string;
  width: number;
  /** Read-only columns are derived; editing them would be editing an output. */
  derived?: boolean;
  title?: string;
  /**
   * Absorb the leftover width instead of taking a fixed one.
   *
   * Set on Task when the chart is hidden. Without it, hiding the chart left the
   * task name truncated at its old width with several hundred pixels of empty
   * grid beside it - which is the opposite of what someone hiding the chart
   * asked for.
   */
  flex?: boolean;
  /**
   * Which edge the values sit against. Numbers go right so the units line up
   * and a 6 reads against a 365 at a glance; everything else goes left.
   *
   * It is on the COLUMN rather than in each cell because the header has to
   * match. "#" sat left above right-aligned row numbers, which is what made
   * the first two columns look out of true.
   */
  align?: "left" | "right";
  /**
   * Draws a rule down the right edge of this column.
   *
   * On "#" only. A right-aligned row number ending 6px from a left-aligned
   * WBS code reads as one value with a space in it: "3 4.2" looks like a
   * number, not like row 3, code 4.2.
   */
  divider?: boolean;
};

// Widths are fixed rather than fluid so the grid and the bars keep the same
// row height when a name wraps - which it must not, or the two halves drift
// apart by a pixel per row and by row 60 they are a whole row out.
const ALL_COLUMNS: Column[] = [
  {
    key: "row",
    label: "#",
    width: 48,
    derived: true,
    align: "right",
    divider: true,
    title: "Row number, the way Smartsheet numbers a sheet. Type one of these into a Predecessors cell instead of a WBS code. Numbers come from the whole schedule, so filtering leaves gaps rather than renumbering.",
  },
  { key: "code", label: "Code", width: 70 },
  { key: "task", label: "Task", width: 232 },
  { key: "status", label: "Status", width: 106 },
  { key: "type", label: "Type", width: 104, title: TASK_TYPE_HELP },
  { key: "assigned", label: "Assigned", width: 110 },
  { key: "phase", label: "Phase", width: 104 },
  { key: "progress", label: "Progress", width: 108, derived: true, title: "The dot is the status: filled green finished, filled blue in progress, hollow not started. The bar is percent complete - green from an approved field report, amber set by hand, grey rolled up from the leaves below. Hover either for detail." },
  { key: "dur", label: "Dur", width: 44, align: "right" },
  { key: "start", label: "Start", width: 120 },
  { key: "finish", label: "Finish", width: 120 },
  {
    key: "projected",
    label: "Projected",
    width: 104,
    derived: true,
    title: "Where the dependency network puts this task, as of the data date. Read-only - it is a result, not a setting.",
  },
  {
    key: "float",
    label: "Float",
    width: 72,
    derived: true,
    align: "right",
    title: "Total float over free float. Total is how far the project can absorb; free is how far this task can move without touching a successor.",
  },
  { key: "variance", label: "vs Base", width: 72, derived: true, align: "right" },
  { key: "predecessors", label: "Predecessors", width: 170 },
  {
    key: "records",
    label: "Records",
    width: 86,
    derived: true,
    align: "right",
    title: "Photos and documents on this task. Click to open everything the platform knows about the row - approved inspections and their pictures, the report history, logic both ways, constraints and attachments.",
  },
];

// The point of sourcing progress from daily reports is a schedule that answers
// "when does this actually finish" without anyone republishing it. That answer
// lives in two derived columns, and neither of them used to be on by default:
// the grid opened on Start and Finish, which are the static plan and do not
// move when the field reports anything. A CM looking at Sweet Springs saw
// planned dates from August and concluded the reports were not reaching the
// schedule, when the projection had been live the whole time and simply was not
// on screen.
//
// Progress is therefore a default column. Status is not: the progress bar
// carries the same state with a number attached, and the column picker puts it
// back in one click for anyone who wants both.
//
// Projected is no longer a default either. Since 2026-09-17 Start and Finish
// ARE the live forecast (schedule-sync.ts), so a Projected column beside them
// repeated Finish. It stays in the picker: while an edit is unsaved it is the
// one column that shows what the edit would do.
// Records is a default column, for the same reason Progress is. The evidence
// behind a billed percent has always existed and has never been visible from
// here; a badge nobody turns on would leave it exactly as unfindable as it was.
//
// Type is NOT a default. Zarina, on the Permitting section: "It will say under
// permitting at the top without the type column." She is right - every row
// under Permitting reads Deliverable, so the column repeats the section header
// twenty times and costs width that Start and Finish want.
//
// The column stays in the picker rather than being deleted, because the field
// is not decoration: it decides whether a percent can be typed in at all, and
// a row typed wrongly goes green on Complete while its progress stays on "No
// report". That is worth being able to see when checking a schedule over, and
// one click is the right price for a column you look at twice a project.
const DEFAULT_COLUMNS: ColumnKey[] = [
  "row", "code", "task", "progress", "dur", "start", "finish", "float",
  "records",
];

// Below this a header label is unreadable and a date input collapses to its
// picker icon. Resizing is for making a column fit its content, not for hiding
// it - the Columns menu is how you hide one.
const MIN_COL_W = 44;
const MAX_COL_W = 620;

/**
 * How wide the grid pane opens, so the default columns actually fit in it.
 *
 * Derived rather than typed, because a hardcoded number here silently hides
 * columns. It was 1009 with a comment carrying the arithmetic by hand, and that
 * arithmetic had gone stale: it never counted the gutter or the action column,
 * so the default set was already overflowing before Records was added and by
 * 107px after. The pane scrolls horizontally, so nothing looked broken - the
 * Records badge simply rendered off the right edge where nobody would find it,
 * and the only visible symptom was a Float column cut slightly short.
 *
 * Deriving it means adding a default column can no longer hide one.
 */
const DEFAULT_GRID_WIDTH =
  ALL_COLUMNS.filter((c) => DEFAULT_COLUMNS.includes(c.key)).reduce(
    (n, c) => n + c.width,
    0,
  ) + GUTTER_W;

/**
 * The widest the splitter can be dragged.
 *
 * Floored at the default width for the same reason. This was a flat 1100,
 * which is BELOW the 1116 the default columns need - so once Records landed,
 * dragging the splitter as far as it would go still could not reveal it. A cap
 * that cannot reach the default layout is not a cap, it is a bug.
 */
const MAX_GRID_WIDTH = Math.max(1200, DEFAULT_GRID_WIDTH);

function widthStorageKey(projectId: string): string {
  return `schedule-col-widths:${projectId}`;
}

function chartStorageKey(projectId: string): string {
  return `schedule-show-chart:${projectId}`;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "-";
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "2-digit",
    timeZone: "UTC",
  });
}

function asEdit(t: ScheduleTaskRow): EditTask {
  return {
    id: t.id,
    wbs_code: t.wbs_code,
    task_name: t.task_name,
    predecessors: t.predecessors,
    sort_order: t.sort_order,
    level_code: t.level_code,
    duration_days: t.duration_days,
    start_date: t.start_date,
    end_date: t.end_date,
    phase: t.phase,
    assigned_to: t.assigned_to,
    status: t.status,
    is_milestone: t.is_milestone,
  };
}

function raw(t: ScheduleTaskRow, f: Field): string {
  const v = (t as unknown as Record<string, unknown>)[f];
  return v === null || v === undefined ? "" : String(v);
}

type Props = {
  projectId: string;
  /** Scoped by the workspace filter - what this view shows. */
  tasks: ScheduleTaskRow[];
  /** Every task on the project, for link validation and structural planning. */
  allTasks: ScheduleTaskRow[];
  /** CPM over the committed schedule. */
  cpm: CpmOutput;
  /** CPM over the schedule with the unsaved draft applied. Same when clean. */
  previewCpm: CpmOutput;
  calendar: CalendarLike;
  dataDate: string;
  today: string;
  phaseOptions: string[];
  statusOptions: string[];
  phase1Available: boolean;
  /** Migration 0051 applied. Without it the Type column is not offered. */
  typeAvailable: boolean;
  constraintState: Map<string, TaskConstraintState>;
  /**
   * The workspace's discipline filter. It slices the task list before this
   * view sees it, so without being told, the grid cannot say why it is short.
   */
  scopeFilter?: string | null;
  /**
   * Photo and document counts per task id, loaded once for the whole project.
   * Absent for a task with nothing on it, which is most of them.
   */
  recordCounts?: Map<string, TaskRecordCounts>;
  draft: TaskDraft;
  setDraft: React.Dispatch<React.SetStateAction<TaskDraft>>;
};

type DragState = {
  id: string;
  mode: "move" | "resize";
  startX: number;
  origStart: string;
  origEnd: string;
};

export function ScheduleSplitView({
  projectId,
  tasks,
  allTasks,
  cpm,
  previewCpm,
  calendar,
  dataDate,
  today,
  phaseOptions,
  statusOptions,
  phase1Available,
  typeAvailable,
  constraintState,
  scopeFilter = null,
  recordCounts,
  draft,
  setDraft,
}: Props) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  // Which row's records popup is open, by task id. Null is closed.
  const [recordsFor, setRecordsFor] = useState<string | null>(null);

  // The tab the popup should land on, when something more specific than the
  // default asked for it. The paperclip on a row opens Documents, because the
  // paperclip is what was clicked - landing on Evidence and making somebody
  // find the tab defeats the point of putting the clip on the line.
  //
  // Cleared when arrowing to the next task, which is the dialog's own rule: an
  // opening tab chosen for one row is not a choice about the next one.
  const [recordsTab, setRecordsTab] = useState<RecordsTab | null>(null);

  const openRecords = useCallback((taskId: string, tab: RecordsTab | null = null) => {
    setRecordsFor(taskId);
    setRecordsTab(tab);
  }, []);
  const closeRecords = useCallback(() => {
    setRecordsFor(null);
    setRecordsTab(null);
  }, []);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [msg, setMsg] = useState<{ tone: "good" | "bad" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // The mirror of the last saved edit. One step, held in memory: an undo stack
  // that survives a refresh is a different feature with a table behind it.
  const [undoPatch, setUndoPatch] = useState<{ patches: TaskPatch[]; what: string } | null>(null);
  const [zoom, setZoom] = useState(2);
  // Wide enough that the default columns all fit without horizontal scrolling.
  // A finish date you have to scroll to is the problem this view exists to fix.
  // See DEFAULT_GRID_WIDTH for why this is derived and not a number.
  const [gridWidth, setGridWidth] = useState(DEFAULT_GRID_WIDTH);
  const [query, setQuery] = useState("");
  const [columns, setColumns] = useState<ColumnKey[]>(DEFAULT_COLUMNS);
  // Arrows default to the focused task's own logic rather than all of it.
  // Every relationship at once on a 200-task schedule is a ball of wool; the
  // question people actually have is "what drives THIS task".
  const [linkMode, setLinkMode] = useState<"off" | "focus" | "all">("focus");
  const [focus, setFocus] = useState<string | null>(null);
  const [showColumnMenu, setShowColumnMenu] = useState(false);

  // Column widths, overriding the defaults in ALL_COLUMNS. Kept per project
  // and per browser: how wide "Task" needs to be depends on how long the task
  // names on THIS job are, and Sweet Springs civil names run far longer than
  // the mechanical ones.
  const [colW, setColW] = useState<Partial<Record<ColumnKey, number>>>({});
  const [resizing, setResizing] = useState<ColumnKey | null>(null);

  // Hiding the bars turns this back into a plain grid, which is what you want
  // when the job is typing dates or reading assignments down a column rather
  // than looking at when anything runs. The grid takes the whole width, so the
  // columns that were a horizontal scroll away are simply there.
  const [showChart, setShowChart] = useState(true);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(widthStorageKey(projectId));
      if (saved) setColW(JSON.parse(saved));
      // Only an explicit "false" hides it. A missing key means a first visit,
      // and the chart is the reason this view exists.
      setShowChart(window.localStorage.getItem(chartStorageKey(projectId)) !== "false");
    } catch {
      // A corrupt or unavailable store is not worth failing the page over.
      // The defaults are perfectly usable.
    }
  }, [projectId]);

  function toggleChart() {
    setShowChart((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(chartStorageKey(projectId), String(next));
      } catch {
        // Preference is not worth failing over; it just will not stick.
      }
      return next;
    });
  }

  const persistWidths = useCallback(
    (next: Partial<Record<ColumnKey, number>>) => {
      try {
        window.localStorage.setItem(widthStorageKey(projectId), JSON.stringify(next));
      } catch {
        // Private browsing, quota, whatever. The widths still apply this session.
      }
    },
    [projectId],
  );

  const widthOf = useCallback(
    (c: Column) => colW[c.key] ?? c.width,
    [colW],
  );

  const anyBaseline = useMemo(() => tasks.some((t) => t.baseline_end), [tasks]);

  const shownColumns = useMemo(
    () =>
      ALL_COLUMNS.filter(
        (c) =>
          columns.includes(c.key) &&
          (c.key !== "variance" || anyBaseline) &&
          (c.key !== "type" || typeAvailable),
      ),
    [columns, anyBaseline, typeAvailable],
  );
  // The columns as drawn: the definitions with any user width folded in, so
  // the header, the rows and the width arithmetic cannot disagree.
  const resolvedColumns = useMemo(
    () =>
      shownColumns.map((c) => ({
        ...c,
        width: widthOf(c),
        // Only Task flexes, and only with the chart hidden. Sharing the
        // leftover between every column would push the dates apart for no
        // reason; the name is the thing that runs long.
        flex: !showChart && c.key === "task",
      })),
    [shownColumns, widthOf, showChart],
  );
  const gridInnerWidth =
    resolvedColumns.reduce((n, c) => n + c.width, 0) + GUTTER_W;

  // Filters, carried over from the old Table view.
  const [phaseFilter, setPhaseFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [hideComplete, setHideComplete] = useState(false);
  const [hideInternal, setHideInternal] = useState(false);
  const [reportedOnly, setReportedOnly] = useState(false);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [unlinkedOnly, setUnlinkedOnly] = useState(false);
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [slippingOnly, setSlippingOnly] = useState(false);
  const [blockedOnly, setBlockedOnly] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState<null | Awaited<
    ReturnType<typeof describeTaskDeletion>
  >>(null);
  const [shiftBy, setShiftBy] = useState("5");
  // Row numbers or WBS codes in the Predecessors cell. Only ever a way of
  // writing and reading - see toRowRefs/toWbsRefs.
  //
  // On by default, because typing "12" is the whole point - but OFF on a
  // schedule whose WBS codes are bare integers, where "2" could mean row 2 or
  // code 2 and nothing can tell them apart. Guessing there silently repoints
  // predecessors at the wrong task.
  const [predAsRows, setPredAsRows] = useState(() => rowRefsAreSafe(tasks));
  const [linkType, setLinkType] = useState<RelType>("FS");
  const [linkLag, setLinkLag] = useState("0");
  const [dragging, setDragging] = useState<string[] | null>(null);
  const [dropAt, setDropAt] = useState<{ wbs: string; position: "before" | "after" } | null>(null);

  // A file dragged in from outside, and the row it is currently over. Separate
  // from `dragging`, which is a row being reordered inside the grid: the two
  // gestures look identical to the browser and mean opposite things, so the
  // handlers below tell them apart by whether the drag carries files.
  const [fileOverWbs, setFileOverWbs] = useState<string | null>(null);
  const [fileBusyId, setFileBusyId] = useState<string | null>(null);
  const [pendingDrop, setPendingDrop] = useState<{ plan: DropPlan; parent: string | null } | null>(null);

  // Bars dragged but not saved, held here rather than written on mouse-up so a
  // drag can be looked at, corrected or thrown away before it becomes the plan.
  const [barMoves, setBarMoves] = useState<Map<string, { start: string; end: string }>>(new Map());
  const [barDrag, setBarDrag] = useState<DragState | null>(null);
  const [ghost, setGhost] = useState<{ id: string; start: string; end: string } | null>(null);

  const cellRefs = useRef(new Map<string, HTMLElement>());
  const scrollerRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const [timelineWidth, setTimelineWidth] = useState(900);

  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const ordered = useMemo(() => scheduleOrder(tasks.map(asEdit)), [tasks]);
  const allRows = useMemo(
    () => ordered.map((o) => byId.get(o.id)!).filter(Boolean),
    [ordered, byId],
  );

  // Numbered off the full schedule, never off the filtered view, so hiding
  // completed work does not renumber every predecessor on screen.
  const rowIndex = useMemo(() => buildRowIndex(allRows), [allRows]);
  // Measured against the whole project, not the filtered view: a branch can be
  // out of order while every row on screen looks fine.
  const wbsOrder = useMemo(() => outOfWbsOrder(allTasks.map(asEdit)), [allTasks]);
  // Built once rather than per row: Insert needs every task on the project to
  // work out the next free code and the sort order of the slot.
  const editTasks = useMemo(() => allTasks.map(asEdit), [allTasks]);

  // The trace panel and the grid have to agree. Reading "waits on 5.1.1.2" next
  // to a Predecessors column showing "12" is how you end up trusting neither.
  const refOf = useCallback(
    (wbs: string) => (predAsRows ? String(rowIndex.byWbs.get(wbs) ?? wbs) : wbs),
    [predAsRows, rowIndex],
  );

  // Measured against the whole project, not the rows on screen. A scope filter
  // can show a parent without the work underneath it, and a branch that looks
  // childless here would hand someone an editable status the server then drops
  // - an edit refused invisibly, which is worse than one refused out loud.
  const summaries = useMemo(() => new Set(summaryCodes(allTasks)), [allTasks]);
  const progress = useMemo(() => buildProgress(tasks), [tasks]);

  /**
   * The Edit task dialog just saved this row.
   *
   * The grid prefers an unsaved cell over what is stored, which is right while
   * you are typing and wrong the moment the same row is written from the
   * dialog: the database moves, the page refreshes, and the cell keeps showing
   * a figure the dialog superseded. Zarina: "I made changes to dates through
   * open task in schedule but the schedules not showing the update."
   *
   * So the row's draft goes, and anything it was actually holding is named.
   * Dropping it silently would be the same bug wearing the other hat.
   */
  const onDialogSaved = useCallback(
    (taskId: string) => {
      const task = byId.get(taskId);
      const pending = pendingDraftFields(draft, taskId, task as unknown as Record<string, unknown>);
      setDraft((prev) => withoutTaskDraft(prev, taskId));
      const note = describeDraftReplaced(
        pending,
        task ? `${task.wbs_code} ${task.task_name}` : "That row",
        (f) => COLUMN_LABEL[f] ?? f,
      );
      if (note) setMsg({ tone: "warn", text: note });
    },
    [byId, draft, setDraft],
  );

  const valueOf = useCallback(
    (t: ScheduleTaskRow, f: Field) => draft[t.id]?.[f] ?? raw(t, f),
    [draft],
  );
  const isDirty = useCallback(
    (t: ScheduleTaskRow, f: Field) =>
      draft[t.id]?.[f] !== undefined && draft[t.id]?.[f] !== raw(t, f),
    [draft],
  );

  // Built from the DRAFT statuses, not the saved ones, so a parent follows the
  // children as they are being typed rather than only after a save. The server
  // writes the same answer when the save lands - see schedule-summary-sync.
  const summaryStatus = useMemo(
    () =>
      buildSummaryStatus(
        allTasks.map((t) => ({ wbs_code: t.wbs_code, status: valueOf(t, "status") })),
      ),
    [allTasks, valueOf],
  );

  // A row counts as changed only when a cell actually differs from the
  // database. Reconciling a date triple writes all three cells into the draft,
  // two of which usually come back identical.
  const dirtyIds = useMemo(
    () =>
      Object.keys(draft).filter((id) => {
        const t = byId.get(id);
        if (!t) return false;
        return Object.entries(draft[id] ?? {}).some(
          ([f, v]) => v !== undefined && v !== raw(t, f as Field),
        );
      }),
    [draft, byId],
  );
  const dirtyCount = dirtyIds.length;

  // ---- what to show -------------------------------------------------------
  const matchesFilters = useCallback(
    (t: ScheduleTaskRow) => {
      const c = cpm.byWbs.get(t.wbs_code);
      if (phaseFilter && t.phase !== phaseFilter) return false;
      if (statusFilter && t.status !== statusFilter) return false;
      if (hideComplete && t.status === "Complete") return false;
      if (hideInternal && t.is_internal) return false;
      if (reportedOnly && t.status_source !== "dpr") return false;
      if (criticalOnly && !c?.critical) return false;
      if (slippingOnly && !(c && c.slipDays > 0)) return false;
      if (blockedOnly && !(constraintState.get(t.wbs_code)?.open ?? 0)) return false;
      if (overdueOnly && !(c && c.daysOverdue > 0)) return false;
      if (unlinkedOnly && !c?.isolated) return false;
      if (query.trim()) {
        const q = query.trim().toLowerCase();
        const hay = `${t.wbs_code} ${t.task_name} ${t.assigned_to ?? ""} ${t.phase ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    },
    [
      cpm, phaseFilter, statusFilter, hideComplete, hideInternal, reportedOnly,
      criticalOnly, slippingOnly, blockedOnly, overdueOnly, unlinkedOnly,
      constraintState, query,
    ],
  );

  const anyFilter =
    !!phaseFilter || !!statusFilter || hideComplete || hideInternal ||
    reportedOnly || criticalOnly || slippingOnly || blockedOnly || overdueOnly ||
    unlinkedOnly || !!query.trim();

  const filterCount = [
    !!phaseFilter, !!statusFilter, hideComplete, hideInternal, reportedOnly,
    criticalOnly, slippingOnly, blockedOnly, overdueOnly, unlinkedOnly,
    !!query.trim(),
  ].filter(Boolean).length;

  // Filtering a tree is not filtering a list. Dropping a summary because its
  // own name does not match would orphan every matching task beneath it, so a
  // summary survives when anything under it survives. Without this, "critical
  // only" showed a flat list of tasks with no indication of what they belonged
  // to, which is most of why the old Table view read as a spreadsheet dump.
  const filtered = useMemo(() => {
    if (!anyFilter) return allRows;
    const keep = new Set<string>();
    for (const t of allRows) {
      if (!matchesFilters(t)) continue;
      keep.add(t.wbs_code);
      let dot = t.wbs_code.lastIndexOf(".");
      while (dot !== -1) {
        const ancestor = t.wbs_code.slice(0, dot);
        keep.add(ancestor);
        dot = ancestor.lastIndexOf(".");
      }
    }
    return allRows.filter((t) => keep.has(t.wbs_code));
  }, [allRows, anyFilter, matchesFilters]);

  const rows = useMemo(() => visibleRows(filtered, collapsed), [filtered, collapsed]);

  const maxLevel = useMemo(() => outlineDepth(allRows), [allRows]);

  // Counted against every task on the PROJECT, not against this view's slice,
  // so the scope filter shows up in the number rather than hiding inside it.
  const hiddenNote = describeHiddenRows({
    shown: rows.length,
    total: allTasks.length,
    scope: scopeFilter,
    filterCount,
    collapsed: filtered.length - rows.length,
  });

  const rowIndexOf = useMemo(() => {
    const m = new Map<string, number>();
    rows.forEach((t, i) => m.set(t.wbs_code, i));
    return m;
  }, [rows]);

  // The open popup's row, its position in what is on screen, and the CPM
  // results for it. Resolved here rather than held in state so that a row
  // edited or re-filtered underneath the popup updates it, instead of the
  // popup showing a stale copy of a task the grid has already changed.
  //
  // Reads the COMMITTED cpm, not previewCpm. An unsaved draft is a proposal;
  // the records popup is a record of what happened, and float figures drawn
  // from a pending edit would not match the evidence beside them.
  const recordsPopup = useMemo(() => {
    if (!recordsFor) return null;
    const index = rows.findIndex((r) => r.id === recordsFor);
    // The row left the view - a filter changed, or its branch collapsed. The
    // popup closes on the next interaction rather than stranding arrows that
    // point nowhere.
    if (index < 0) return null;
    const row = rows[index];
    const c = cpm.byWbs.get(row.wbs_code);
    return {
      index,
      row,
      task: {
        id: row.id,
        wbs_code: row.wbs_code,
        task_name: row.task_name,
        task_type: row.task_type ?? null,
        status: valueOf(row, "status") || row.status,
        assigned_to: row.assigned_to,
        phase: row.phase,
        duration_days: row.duration_days,
        start_date: row.start_date,
        end_date: row.end_date,
        baseline_end: row.baseline_end ?? null,
        pct_complete: row.pct_complete,
        status_source: row.status_source,
        last_report_date: row.last_report_date ?? row.last_dpr_at ?? null,
        is_milestone: row.is_milestone,
        isSummary: summaries.has(row.wbs_code),
        critical: !!c?.critical,
        totalFloat: c?.totalFloat ?? null,
        freeFloat: c?.freeFloat ?? null,
        isolated: !!c?.isolated,
      },
    };
  }, [recordsFor, rows, cpm, summaries, valueOf]);

  // ---- geometry -----------------------------------------------------------
  const barDatesOf = useCallback(
    (t: ScheduleTaskRow): { start: string | null; end: string | null } => {
      if (ghost?.id === t.id) return { start: ghost.start, end: ghost.end };
      const m = barMoves.get(t.id);
      if (m) return { start: m.start, end: m.end };
      // An unsaved cell edit moves the bar too. The grid and the chart are the
      // same schedule; a date typed on the left that did not move the bar on
      // the right would be two views disagreeing on screen at once.
      const d = draft[t.id];
      if (d?.start_date !== undefined || d?.end_date !== undefined) {
        return {
          start: (d.start_date ?? raw(t, "start_date")) || null,
          end: (d.end_date ?? raw(t, "end_date")) || null,
        };
      }
      return { start: t.start_date, end: t.end_date };
    },
    [ghost, barMoves, draft],
  );

  const spanDates = useMemo(() => {
    const out: (string | null | undefined)[] = [today, dataDate];
    for (const t of rows) {
      const d = barDatesOf(t);
      out.push(d.start, d.end, t.baseline_start, t.baseline_end);
      const c = previewCpm.byWbs.get(t.wbs_code);
      if (c) { out.push(c.projectedStart); out.push(c.projectedEnd); }
    }
    return out;
  }, [rows, barDatesOf, previewCpm, today, dataDate]);

  const geo = useGanttGeometry(spanDates, zoom, timelineWidth);

  useLayoutEffect(() => {
    const el = timelineRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTimelineWidth(el.clientWidth));
    ro.observe(el);
    setTimelineWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Open on the as-of line rather than the far left of the span. Sweet Springs
  // runs Jul 2026 to May 2027, so the old behaviour put this week off screen on
  // every load. Runs once per zoom, not on every geometry change, or scrolling
  // away from today would snap back while you read.
  const scrollToAsOf = useCallback(
    (behavior: ScrollBehavior = "auto") => {
      const el = timelineRef.current;
      if (!el) return;
      const x = ((parseIso(dataDate) - geo.min) / DAY_MS) * geo.dayPx;
      el.scrollTo({ left: Math.max(0, x - el.clientWidth * 0.3), behavior });
    },
    [dataDate, geo.min, geo.dayPx],
  );
  // Deliberately keyed to the zoom alone. Re-running whenever the geometry
  // changed would snap the timeline back to the data date while you were
  // scrolled somewhere else reading it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { scrollToAsOf("auto"); }, [zoom]);

  // ---- dependency arrows --------------------------------------------------
  // The schedule has always carried its logic as text in a cell. The August
  // civil review found thirteen tasks starting before their own predecessor
  // allowed, one backwards link and one missing permit gate, all by reading
  // those strings by hand. None of it needed judgement to detect. It needed
  // the links to be visible.
  //
  // A link whose other end is collapsed, filtered out or in another scope is
  // dropped rather than drawn to nowhere - but it is counted and reported,
  // because "three predecessors, one of them on screen" is a different
  // statement from "one predecessor".
  const arrows = useMemo(() => {
    if (linkMode === "off" || !showChart) return { paths: [], hidden: 0 };
    const out: {
      key: string;
      d: string;
      head: { x: number; y: number; dir: 1 | -1 };
      type: RelType;
      driving: boolean;
    }[] = [];
    let hidden = 0;

    const boxOf = (t: ScheduleTaskRow) => {
      const d = barDatesOf(t);
      if (!d.start || !d.end) return null;
      const i = rowIndexOf.get(t.wbs_code);
      if (i === undefined) return null;
      const x1 = geo.xOf(d.start);
      return { x1, x2: x1 + geo.wOf(d.start, d.end), y: i * ROW_H + 13.5 };
    };
    const byCode = new Map(rows.map((r) => [r.wbs_code, r]));

    for (const t of rows) {
      const links = parsePredecessors(t.predecessors);
      if (!links.length) continue;

      // In focus mode only the focused task's own logic is drawn, in both
      // directions: what drives it, and what waits on it.
      const relevant =
        linkMode === "all" ||
        (focus !== null && (t.wbs_code === focus || links.some((l) => l.pred === focus)));
      if (!relevant) continue;

      const succBox = boxOf(t);
      if (!succBox) continue;
      const c = previewCpm.byWbs.get(t.wbs_code);

      for (const l of links) {
        if (linkMode === "focus" && focus !== null && t.wbs_code !== focus && l.pred !== focus) continue;
        const pred = byCode.get(l.pred);
        if (!pred) { hidden++; continue; }
        const predBox = boxOf(pred);
        if (!predBox) { hidden++; continue; }
        const pts = linkPoints(predBox, succBox, l.type);
        const last = pts[pts.length - 1];
        out.push({
          key: `${l.pred}->${t.wbs_code}`,
          d: toPath(pts),
          head: { x: last.x, y: last.y, dir: headDirection(pts) },
          type: l.type,
          // The driving predecessor is the one holding the task where it is.
          // Everything else is slack, and drawing them at the same weight is
          // why a full network view tells you nothing.
          driving: c?.drivenBy === l.pred,
        });
      }
    }
    return { paths: out, hidden };
  }, [linkMode, showChart, focus, rows, rowIndexOf, geo, barDatesOf, previewCpm]);

  // What holds the focused task where it is, and what waits on it. The
  // schedule could say a task had two days of float; it could not say why its
  // dates were what they were.
  const trace = useMemo(() => {
    if (!focus) return null;
    const t = allRows.find((r) => r.wbs_code === focus);
    if (!t) return null;
    const c = previewCpm.byWbs.get(focus);
    const nameOf = (code: string) =>
      allTasks.find((x) => x.wbs_code === code)?.task_name ?? code;
    return {
      task: t,
      cpm: c,
      predecessors: parsePredecessors(t.predecessors).map((l) => ({
        ...l,
        name: nameOf(l.pred),
        driving: c?.drivenBy === l.pred,
        onScreen: rowIndexOf.has(l.pred),
      })),
      successors: allTasks
        .filter((x) => parsePredecessors(x.predecessors).some((l) => l.pred === focus))
        .map((x) => {
          const l = parsePredecessors(x.predecessors).find((y) => y.pred === focus)!;
          return { wbs: x.wbs_code, name: x.task_name, type: l.type, lag: l.lag };
        }),
    };
  }, [focus, allRows, allTasks, previewCpm, rowIndexOf]);

  // ---- editing ------------------------------------------------------------
  function setCell(id: string, f: Field, v: string) {
    setDraft((prev) => {
      const row = { ...(prev[id] ?? {}), [f]: v };
      if (!DATE_FIELDS.includes(f)) return { ...prev, [id]: row };

      const t = byId.get(id);
      if (!t) return { ...prev, [id]: row };

      // A half-typed date is a keystroke on the way to a real one. Reconciling
      // it would rewrite the other cells from a value not yet finished.
      if ((f === "start_date" || f === "end_date") && v !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
        return { ...prev, [id]: row };
      }
      if (f === "duration_days" && v.trim() !== "") {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0) return { ...prev, [id]: row };
      }

      const cur = (field: Field): string => row[field] ?? raw(t, field);
      const durRaw = cur("duration_days").trim();
      const settled = reconcileDates(
        {
          start_date: cur("start_date") || null,
          end_date: cur("end_date") || null,
          duration_days: durRaw === "" ? null : Math.round(Number(durRaw)),
        },
        f as DateField,
        calendar,
        { isMilestone: !!t.is_milestone },
      );
      return {
        ...prev,
        [id]: {
          ...row,
          start_date: settled.start_date ?? "",
          end_date: settled.end_date ?? "",
          duration_days: settled.duration_days == null ? "" : String(settled.duration_days),
        },
      };
    });
  }

  function discard() {
    setDraft({});
    setBarMoves(new Map());
    setMsg(null);
  }

  const key = (r: number, c: number) => `${r}:${c}`;
  const setCellRef = (k: string, el: HTMLElement | null) => {
    if (el) cellRefs.current.set(k, el);
    else cellRefs.current.delete(k);
  };

  function onCellKeyDown(
    e: React.KeyboardEvent,
    r: number,
    c: number,
    t: ScheduleTaskRow,
    f: Field,
  ) {
    const go = (dr: number, dc: number) => {
      const el = cellRefs.current.get(key(r + dr, c + dc));
      if (el) {
        e.preventDefault();
        el.focus();
        if (el instanceof HTMLInputElement) el.select();
      }
    };
    if (e.key === "Escape") {
      setDraft((prev) => {
        const next = { ...prev };
        if (next[t.id]) {
          const row = { ...next[t.id] };
          delete row[f];
          next[t.id] = row;
        }
        return next;
      });
      return;
    }
    if (e.key === "Enter") { go(1, 0); return; }
    if (e.key === "ArrowDown" && !e.shiftKey) { go(1, 0); return; }
    if (e.key === "ArrowUp" && !e.shiftKey) { go(-1, 0); return; }
    // Left and right only jump cells from the ends of the text, so arrowing
    // through a task name still works the way typing expects.
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const el = e.target as HTMLInputElement;
      if (el.type === "date" || el.tagName === "SELECT") return;
      const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
      const atEnd =
        el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
      if (e.key === "ArrowRight" && atEnd) go(0, 1);
      if (e.key === "ArrowLeft" && atStart) go(0, -1);
    }
  }

  async function save() {
    const patches: TaskPatch[] = [];
    const problems: string[] = [];

    for (const id of dirtyIds) {
      const t = byId.get(id);
      if (!t) continue;
      const d = draft[id]!;
      const patch: TaskPatch = { id };

      for (const f of FIELDS) {
        const v = d[f];
        if (v === undefined || v === raw(t, f)) continue;
        if (f === "duration_days") {
          if (v.trim() === "") { patch.duration_days = null; continue; }
          const n = Number(v);
          if (!Number.isFinite(n) || n < 0) {
            problems.push(`${t.wbs_code}: duration "${v}" is not a number of days.`);
            continue;
          }
          patch.duration_days = Math.round(n);
        } else if (f === "predecessors") {
          const linkError = hasLinkErrors(allTasks, t.wbs_code, v.trim() || null);
          if (linkError) {
            problems.push(`${t.wbs_code}: ${linkError}`);
            continue;
          }
          patch.predecessors = v.trim() || null;
        } else {
          patch[f] = v.trim() === "" ? null : v.trim();
        }
      }

      // A start after its own finish is not a schedule, and the CPM engine
      // will take it literally rather than reject it.
      const s = patch.start_date ?? t.start_date;
      const e = patch.end_date ?? t.end_date;
      if (typeof s === "string" && typeof e === "string" && s > e) {
        problems.push(`${t.wbs_code}: start ${s} is after finish ${e}.`);
      }

      if (Object.keys(patch).length > 1) patches.push(patch);
    }

    // Dragged bars save in the same gesture as typed cells. They are the same
    // edit made two ways, and two separate Save buttons is how you end up with
    // half a change written.
    for (const [id, v] of Array.from(barMoves.entries())) {
      const t = byId.get(id);
      if (!t) continue;
      const existing = patches.find((p) => p.id === id);
      const target = existing ?? ({ id } as TaskPatch);
      target.start_date = v.start;
      target.end_date = v.end;
      target.duration_days = durationFromDates(
        { start_date: v.start, end_date: v.end, is_milestone: t.is_milestone },
        calendar,
      );
      if (!existing) patches.push(target);
    }

    if (problems.length) {
      setMsg({ tone: "bad", text: `Nothing saved. ${problems.join(" ")}` });
      return;
    }
    if (!patches.length) { discard(); return; }

    setBusy(true);
    const res = await bulkUpdateScheduleTasks(projectId, patches);
    setBusy(false);
    if (!res.ok) { setMsg({ tone: "bad", text: res.error }); return; }
    setDraft({});
    setBarMoves(new Map());
    setUndoPatch({
      patches: res.inverse,
      what: `${res.count} task${res.count === 1 ? "" : "s"}`,
    });
    // A date written on a task that takes its dates from its logic will be put
    // back by the sync the schedule page runs on every load. Saying so here is
    // the difference between "it reverted" and "here is why, and here is what
    // would hold it". See datesTheForecastWillReplace.
    const touchedWbs = patches
      .filter((p) => "start_date" in p || "end_date" in p)
      .map((p) => byId.get(p.id)?.wbs_code)
      .filter((w): w is string => !!w);
    const saved = new Map(patches.map((p) => [p.id, p]));
    const afterSave = allTasks.map((t) => {
      const p = saved.get(t.id);
      return p ? ({ ...t, ...p } as typeof t) : t;
    });
    const willRevert = describeForecastOverwrite(
      datesTheForecastWillReplace({
        allTasks: afterSave.map(asEdit) as never,
        touchedWbs,
        calendar,
        dataDate,
      }),
      fmtDate,
    );

    setMsg({
      tone: willRevert ? "warn" : "good",
      // The delivery note is what says whether completing a procurement row
      // actually reached the AFP, which is the whole point of doing it here
      // rather than twice. It leads, because it is the part that moves money.
      //
      // Then the figures. "1 task saved" on its own made a save that wrote the
      // value somebody was trying to get RID of look identical to one that
      // wrote the value they wanted. Neither surface recalculates a date on
      // save, so whichever saved last is what is stored, and the only way to
      // tell which that was is to read it back.
      text: [
        res.deliveryNote,
        `${res.count} task${res.count === 1 ? "" : "s"} saved. Float and the projection have been recalculated. The baseline is untouched, so the variance is still visible.`,
        describeSavedCells(
          patches,
          (id) => byId.get(id) as unknown as Record<string, unknown> | undefined,
          (f) => COLUMN_LABEL[f] ?? f,
          (f, v) =>
            v === null || v === undefined || v === ""
              ? "cleared"
              : f === "start_date" || f === "end_date"
                ? fmtDate(String(v))
                : String(v),
        ),
        willRevert,
      ]
        .filter(Boolean)
        .join(" "),
    });
    startTransition(() => router.refresh());
  }

  async function undoLast() {
    if (!undoPatch) return;
    setBusy(true);
    const res = await bulkUpdateScheduleTasks(projectId, undoPatch.patches);
    setBusy(false);
    if (!res.ok) { setMsg({ tone: "bad", text: res.error }); return; }
    // The undo is itself undoable, so a mis-click is recoverable in both
    // directions rather than one.
    setUndoPatch({ patches: res.inverse, what: undoPatch.what });
    setMsg({ tone: "good", text: `Put ${undoPatch.what} back. Redo is on the same button.` });
    startTransition(() => router.refresh());
  }

  // ---- linking ------------------------------------------------------------
  //
  // Both actions write into the same draft as a typed cell, so the chain is
  // recalculated through CPM and shown - float, critical path, projected finish
  // - before anything is saved. Linking is the edit most likely to be wrong in
  // a way you only notice three weeks later, so it gets previewed like the rest.
  function applyLinkPlan(plan: LinkPlan, verb: string) {
    if (plan.updates.size) {
      setDraft((prev) => {
        const next = { ...prev };
        for (const [wbs, value] of Array.from(plan.updates.entries())) {
          const t = allTasks.find((x) => x.wbs_code === wbs);
          if (!t) continue;
          next[t.id] = { ...(next[t.id] ?? {}), predecessors: value ?? "" };
        }
        return next;
      });
    }

    const parts: string[] = [];
    if (plan.updates.size) {
      parts.push(
        `${verb} ${plan.updates.size} task${plan.updates.size === 1 ? "" : "s"}, not yet saved.`,
      );
    }
    parts.push(...plan.warnings);
    setMsg({
      tone: plan.updates.size ? "warn" : "bad",
      text: parts.join(" ") || "Nothing changed.",
    });
  }

  function selectedCodes(): string[] {
    return Array.from(selected)
      .map((id) => byId.get(id)?.wbs_code)
      .filter(Boolean) as string[];
  }

  function linkSelected() {
    const codes = selectedCodes();
    if (codes.length < 2) {
      setMsg({ tone: "warn", text: "Tick at least two rows, then Link." });
      return;
    }
    const lag = Number(linkLag) || 0;
    applyLinkPlan(planChainLink(allTasks.map(asEdit), codes, linkType, lag), "Linked");
  }

  function unlinkSelected() {
    const codes = selectedCodes();
    if (!codes.length) {
      setMsg({ tone: "warn", text: "Tick the rows whose links you want cut." });
      return;
    }
    applyLinkPlan(planUnlink(allTasks.map(asEdit), codes), "Unlinked");
  }

  // Ctrl+L to link, Ctrl+Shift+L to unlink - the shortcut every scheduler
  // already has in their fingers from Project and P6. It fires while a cell has
  // focus too, because linking the rows you just typed is the next thing you do.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "l") return;
      if (!selected.size) return;
      e.preventDefault();
      if (e.shiftKey) unlinkSelected();
      else linkSelected();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ---- bulk edits ---------------------------------------------------------
  function bulkSet(f: Field, v: string) {
    if (!selected.size) return;
    // A summary's status is not its own to set, so "Set status" on a selection
    // that includes branches touches the work rows and leaves the branches to
    // follow. Silently writing it would be overwritten by the next save
    // anyway, which reads as the grid losing the edit.
    const ids = Array.from(selected).filter((id) => {
      if (f !== "status") return true;
      const t = byId.get(id);
      return !t || !summaries.has(t.wbs_code);
    });
    const skipped = selected.size - ids.length;
    if (!ids.length) {
      setMsg({
        tone: "warn",
        text: "Summary rows take their status from the tasks underneath. Nothing to set.",
      });
      return;
    }
    setDraft((prev) => {
      const next = { ...prev };
      for (const id of ids) next[id] = { ...(next[id] ?? {}), [f]: v };
      return next;
    });
    setMsg({
      tone: "warn",
      text:
        `${ids.length} row${ids.length === 1 ? "" : "s"} changed but not yet saved.` +
        (skipped
          ? ` ${skipped} summary row${skipped === 1 ? "" : "s"} skipped - they follow their children.`
          : ""),
    });
  }

  function bulkShift() {
    const days = Number(shiftBy);
    if (!Number.isFinite(days) || days === 0 || !selected.size) return;
    setDraft((prev) => {
      const next = { ...prev };
      for (const id of Array.from(selected)) {
        const t = byId.get(id);
        if (!t) continue;
        const cur = {
          start_date: next[id]?.start_date ?? t.start_date,
          end_date: next[id]?.end_date ?? t.end_date,
        };
        const moved = shiftDates(cur, days, calendar);
        if (!moved) continue;
        next[id] = {
          ...(next[id] ?? {}),
          start_date: moved.start_date ?? "",
          end_date: moved.end_date ?? "",
        };
      }
      return next;
    });
    setMsg({
      tone: "warn",
      text: `${selected.size} row${selected.size === 1 ? "" : "s"} moved ${Math.abs(days)} working day${Math.abs(days) === 1 ? "" : "s"} ${days > 0 ? "later" : "earlier"}, not yet saved. Weekends, holidays and calendar exceptions were skipped.`,
    });
  }

  // ---- structural edits ---------------------------------------------------
  async function runStructure(plan: StructurePlan, label: string) {
    if (!plan.ok) { setMsg({ tone: "bad", text: plan.error ?? "Cannot do that." }); return; }
    if (!plan.renames.length && !plan.sortUpdates.length) {
      setMsg({ tone: "warn", text: "Nothing to move." });
      return;
    }
    setBusy(true);
    const res = await applyStructurePlan(projectId, plan);
    setBusy(false);
    if (!res.ok) { setMsg({ tone: "bad", text: res.error }); return; }
    setMsg({
      tone: "good",
      text: [
        label,
        plan.renames.length
          ? `${plan.renames.length} code${plan.renames.length === 1 ? "" : "s"} renumbered.`
          : "",
        ...plan.warnings,
      ].filter(Boolean).join(" "),
    });
    startTransition(() => router.refresh());
  }

  const structureBlocked = dirtyCount > 0 || barMoves.size > 0;

  function structure(kind: "indent" | "outdent" | "up" | "down") {
    if (structureBlocked) {
      setMsg({
        tone: "warn",
        text: "Save or discard your edits first - moving a task renumbers WBS codes and the two would fight.",
      });
      return;
    }
    const all = allTasks.map(asEdit);
    const codes = Array.from(selected).map((id) => byId.get(id)?.wbs_code).filter(Boolean) as string[];
    if (!codes.length) { setMsg({ tone: "warn", text: "Select a row first." }); return; }

    if (kind === "indent") runStructure(planIndent(all, codes), "Indented.");
    else if (kind === "outdent") runStructure(planOutdent(all, codes), "Outdented.");
    else runStructure(planMove(all, codes, kind === "up" ? "up" : "down"), "Moved.");
  }

  // Sorting acts on the whole sheet rather than the ticked rows, so it does
  // not go through structure(). It is still blocked while there are unsaved
  // edits, because a re-sort and a pending edit would fight the same rows.
  function sortByWbs() {
    if (structureBlocked) {
      setMsg({
        tone: "warn",
        text: "Save or discard your edits first - sorting reorders every row and the two would fight.",
      });
      return;
    }
    runStructure(planSortByWbs(allTasks.map(asEdit)), "Sorted into WBS order.");
  }

  function onDragStart(e: React.DragEvent, t: ScheduleTaskRow) {
    if (structureBlocked) {
      e.preventDefault();
      setMsg({
        tone: "warn",
        text: "Save or discard your edits first - reordering can renumber WBS codes and the two would fight.",
      });
      return;
    }
    const codes =
      selected.has(t.id) && selected.size > 1
        ? rows.filter((r) => selected.has(r.id)).map((r) => r.wbs_code)
        : [t.wbs_code];
    setDragging(codes);
    setMsg(null);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", codes.join(","));
  }

  /**
   * A drag carrying files from the desktop, rather than a row being reordered.
   *
   * `types` is the only thing readable during dragover - `files` is empty until
   * the drop event, by design, so the browser cannot be interrogated about what
   * is on somebody's clipboard while they are still deciding.
   */
  function isFileDrag(e: React.DragEvent): boolean {
    return Array.from(e.dataTransfer?.types ?? []).includes("Files");
  }

  /**
   * Upload each dropped file and attach it to the row it landed on.
   *
   * Sequential, not parallel: six drawings dropped at once would otherwise open
   * six uploads and six inserts, and the failure that matters here is the fifth
   * one, which needs to be reportable by name.
   *
   * Category is "other". The grid has no way to know whether a file dropped on
   * a Subcontracts line is the subcontract or a transmittal about it, and
   * guessing would file it wrong silently. It can be recategorised on the
   * Documents page.
   */
  async function attachDroppedFiles(t: ScheduleTaskRow, files: File[]) {
    setFileBusyId(t.id);
    setMsg({
      tone: "warn",
      text: `Uploading ${files.length} ${files.length === 1 ? "file" : "files"} to ${t.wbs_code} ${t.task_name}...`,
    });

    const failures: string[] = [];
    let attached = 0;

    for (const file of files) {
      const up = await uploadProjectDocument({ projectId, file, category: "other" });
      if (!up.ok) {
        failures.push(`${file.name}: ${up.error}`);
        continue;
      }
      const link = await attachDocumentToTask(projectId, t.id, up.id);
      if (!link.ok) {
        // The file IS on the Documents page. Only the link to this row failed,
        // and saying "failed" flat would send somebody to upload it again.
        failures.push(`${file.name} is on the Documents page but not attached: ${link.error}`);
        continue;
      }
      attached += 1;
    }

    setFileBusyId(null);

    if (!attached) {
      setMsg({ tone: "bad", text: failures.join(" ") || "Nothing uploaded." });
      return;
    }
    setMsg({
      tone: failures.length ? "warn" : "good",
      text:
        `${attached} ${attached === 1 ? "file" : "files"} on ${t.wbs_code} ${t.task_name}` +
        `, and on the Documents page.` +
        (failures.length ? ` ${failures.join(" ")}` : ""),
    });
    startTransition(() => router.refresh());
  }

  function onDragOverRow(e: React.DragEvent, t: ScheduleTaskRow) {
    if (isFileDrag(e)) {
      // preventDefault twice over: without it on dragover the browser refuses
      // the drop, and without it the drop itself navigates to the file.
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (fileOverWbs !== t.wbs_code) setFileOverWbs(t.wbs_code);
      return;
    }
    if (!dragging) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const before = e.clientY < rect.top + rect.height / 2;
    setDropAt({ wbs: t.wbs_code, position: before ? "before" : "after" });
  }

  function onDragLeaveRow(e: React.DragEvent, t: ScheduleTaskRow) {
    if (!isFileDrag(e)) return;
    // dragleave fires when the pointer crosses into a child element too. Only
    // a move that actually left the row clears the highlight, or the outline
    // flickers off every time the cursor passes over a cell.
    const to = e.relatedTarget as Node | null;
    if (to && (e.currentTarget as HTMLElement).contains(to)) return;
    if (fileOverWbs === t.wbs_code) setFileOverWbs(null);
  }

  function onDropRow(e: React.DragEvent, t?: ScheduleTaskRow) {
    if (isFileDrag(e)) {
      e.preventDefault();
      setFileOverWbs(null);
      const files = Array.from(e.dataTransfer.files ?? []);
      if (!t || !files.length) return;
      void attachDroppedFiles(t, files);
      return;
    }
    e.preventDefault();
    const moving = dragging;
    const at = dropAt;
    setDragging(null);
    setDropAt(null);
    if (!moving || !at) return;

    const plan = planDrop(allTasks.map(asEdit), moving, at.wbs, at.position);
    if (!plan.ok) { setMsg({ tone: "bad", text: plan.error ?? "Cannot drop there." }); return; }
    if (!plan.sortUpdates.length && !plan.renames.length) return;
    if (plan.reparents) {
      setPendingDrop({ plan, parent: parentCodeOf(at.wbs) });
      return;
    }
    runStructure(plan, "Reordered.");
  }

  async function askDelete() {
    const codes = Array.from(selected).map((id) => byId.get(id)?.wbs_code).filter(Boolean) as string[];
    if (!codes.length) return;
    setConfirmDelete(null);
    setBusy(true);
    const res = await describeTaskDeletion(projectId, codes);
    setBusy(false);
    setConfirmDelete(res);
  }

  async function doDelete() {
    setBusy(true);
    const res = await deleteScheduleTasks(projectId, Array.from(selected));
    setBusy(false);
    setConfirmDelete(null);
    if (!res.ok) { setMsg({ tone: "bad", text: res.error }); return; }
    setSelected(new Set());
    setMsg({
      tone: "good",
      text: `${res.count} task${res.count === 1 ? "" : "s"} deleted. Predecessor references to them were removed so nothing is left free-floating.`,
    });
    startTransition(() => router.refresh());
  }

  // ---- bar dragging -------------------------------------------------------
  useEffect(() => {
    if (!barDrag) return;
    const onMove = (e: MouseEvent) => {
      const delta = Math.round((e.clientX - barDrag.startX) / geo.dayPx);
      if (barDrag.mode === "move") {
        const dur = durationInWorkingDays(barDrag.origStart, barDrag.origEnd, calendar);
        const rawStart = toIso(parseIso(barDrag.origStart) + delta * DAY_MS);
        const start = snapForward(rawStart, calendar);
        setGhost({ id: barDrag.id, start, end: addWorkingDays(start, dur, calendar) });
      } else {
        const rawEnd = toIso(parseIso(barDrag.origEnd) + delta * DAY_MS);
        let end = snapBack(rawEnd, calendar);
        if (parseIso(end) < parseIso(barDrag.origStart)) end = snapForward(barDrag.origStart, calendar);
        setGhost({ id: barDrag.id, start: barDrag.origStart, end });
      }
    };
    const onUp = () => {
      setGhost((g) => {
        if (g && (g.start !== barDrag.origStart || g.end !== barDrag.origEnd)) {
          setBarMoves((prev) => {
            const next = new Map(prev);
            next.set(g.id, { start: g.start, end: g.end });
            return next;
          });
        }
        return null;
      });
      setBarDrag(null);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [barDrag, geo.dayPx, calendar]);

  function beginBarDrag(e: React.MouseEvent, t: ScheduleTaskRow, mode: "move" | "resize") {
    const d = barDatesOf(t);
    if (!d.start || !d.end) return;
    e.preventDefault();
    e.stopPropagation();
    setBarDrag({ id: t.id, mode, startX: e.clientX, origStart: d.start, origEnd: d.end });
  }

  // ---- column resizing ----------------------------------------------------
  const colDrag = useRef<{ key: ColumnKey; startX: number; startW: number } | null>(null);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = colDrag.current;
      if (!d) return;
      const w = Math.max(MIN_COL_W, Math.min(MAX_COL_W, d.startW + (e.clientX - d.startX)));
      setColW((prev) => ({ ...prev, [d.key]: w }));
    };
    const onUp = () => {
      if (!colDrag.current) return;
      colDrag.current = null;
      setResizing(null);
      // Persist on release rather than per mousemove, so a drag is one write
      // instead of two hundred.
      setColW((prev) => { persistWidths(prev); return prev; });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [persistWidths]);

  /**
   * Widen a column to fit its longest value, on a double-click of the handle.
   *
   * Measured with a canvas rather than by rendering and reading back, because
   * the cells are inputs - an input does not grow to its content, so there is
   * nothing to measure in the DOM. Only the rows currently visible are
   * considered: fitting to a task name hidden inside a collapsed branch would
   * widen the column for something you cannot see.
   */
  const autoFit = useCallback(
    (col: Column) => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.font = getComputedStyle(document.body).font || "14px system-ui";

      let widest = ctx.measureText(col.label).width;
      for (const t of rows) {
        let text = "";
        switch (col.key) {
          case "code": text = t.wbs_code; break;
          case "task": text = valueOf(t, "task_name"); break;
          case "assigned": text = valueOf(t, "assigned_to"); break;
          case "phase": text = valueOf(t, "phase"); break;
          case "status": text = valueOf(t, "status"); break;
          case "type": text = TASK_TYPE_LABELS[valueOf(t, "task_type") as keyof typeof TASK_TYPE_LABELS] ?? ""; break;
          case "dur": text = valueOf(t, "duration_days"); break;
          case "predecessors": text = valueOf(t, "predecessors"); break;
          // Dates render in a native input of a fixed size, and the derived
          // columns hold short numbers. Their defaults already fit.
          default: continue;
        }
        const w = ctx.measureText(text).width;
        if (w > widest) widest = w;
      }

      // Padding, the indent of the deepest visible row, and the chevron and
      // badges that share the task cell.
      const chrome =
        col.key === "task"
          ? 30 + Math.max(0, ...rows.map((t) => ((t.level_code ?? 1) - 1) * 10)) + 70
          : 24;
      const next = Math.max(MIN_COL_W, Math.min(MAX_COL_W, Math.ceil(widest + chrome)));

      setColW((prev) => {
        const merged = { ...prev, [col.key]: next };
        persistWidths(merged);
        return merged;
      });

      // A double-click means "let me read this", so give the pane the room to
      // honour it rather than leaving the column wide but scrolled out of view.
      //
      // Never past two thirds of the split, though. Fitting a long task name
      // should not cost the bars the room to show a bar - the two halves being
      // on screen together is the point of the view, and a grid that has eaten
      // the chart is the old Table tab with extra steps.
      const total =
        shownColumns.reduce((n, c) => n + (c.key === col.key ? next : (colW[c.key] ?? c.width)), 0) + 60;
      const available = scrollerRef.current?.clientWidth ?? 1200;
      setGridWidth((w) => (total > w ? Math.min(total, Math.round(available * 0.66)) : w));
    },
    [rows, valueOf, persistWidths, shownColumns, colW],
  );

  // ---- splitter -----------------------------------------------------------
  const splitDrag = useRef<{ startX: number; startW: number } | null>(null);
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!splitDrag.current) return;
      const w = splitDrag.current.startW + (e.clientX - splitDrag.current.startX);
      setGridWidth(Math.max(240, Math.min(MAX_GRID_WIDTH, w)));
    };
    const onUp = () => { splitDrag.current = null; };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  // ---- forecast delta -----------------------------------------------------
  // What the pending edit would do, computed rather than promised. This is the
  // whole reason the draft is recalculated: an edit whose effect you cannot see
  // is an edit you have to save to evaluate.
  const forecastDelta = useMemo(() => {
    if (!dirtyCount && !barMoves.size) return null;
    const before = cpm.projectedFinish;
    const after = previewCpm.projectedFinish;
    if (!before || !after) return null;
    const days = workingDaysBetween(before, after, calendar);
    return { before, after, days };
  }, [dirtyCount, barMoves.size, cpm, previewCpm, calendar]);


  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const suggestedWbs = useMemo(() => {
    const all = allTasks.map(asEdit);
    const anchor = Array.from(selected).map((id) => byId.get(id)).filter(Boolean)[0];
    if (anchor) {
      const parent = anchor.wbs_code.includes(".")
        ? anchor.wbs_code.slice(0, anchor.wbs_code.lastIndexOf("."))
        : null;
      return nextChildCode(all, parent);
    }
    return nextTopLevelCode(all);
  }, [allTasks, selected, byId]);

  const counts = useMemo(() => {
    let critical = 0, nearCritical = 0, slipping = 0, blocked = 0, overdue = 0, unlinked = 0;
    for (const t of tasks) {
      const c = cpm.byWbs.get(t.wbs_code);
      if (c?.critical) critical++;
      if (c?.nearCritical) nearCritical++;
      if (c && c.slipDays > 0) slipping++;
      if (c && c.daysOverdue > 0) overdue++;
      if (c?.isolated) unlinked++;
      if (constraintState.get(t.wbs_code)?.open) blocked++;
    }
    return { total: tasks.length, critical, nearCritical, slipping, blocked, overdue, unlinked };
  }, [tasks, cpm, constraintState]);

  // A find that jumps to the first match, expanding whatever hides it.
  function jumpTo(code: string) {
    setCollapsed((prev) => revealTask(prev, code));
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-wbs="${CSS.escape(code)}"]`);
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }

  return (
    <div className="space-y-3">
      {/* ---- view controls ------------------------------------------------ */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2.5">
        <div className="flex items-center gap-1">
          <span className="text-[11px] uppercase tracking-wide text-muted-foreground">Outline</span>
          <div className="flex items-center gap-0.5 rounded-md border p-0.5">
            {Array.from({ length: Math.min(maxLevel, 5) }, (_, i) => i + 1).map((lvl) => (
              <button
                key={lvl}
                onClick={() => setCollapsed(collapseToLevel(allRows, lvl))}
                className="rounded px-2 py-0.5 text-xs font-medium text-muted-foreground hover:bg-muted"
                title={`Show ${lvl} level${lvl === 1 ? "" : "s"} of the outline`}
              >
                L{lvl}
              </button>
            ))}
            <button
              onClick={() => setCollapsed(new Set())}
              className="rounded px-2 py-0.5 text-xs font-medium text-muted-foreground hover:bg-muted"
              title="Expand everything"
            >
              All
            </button>
          </div>
        </div>

        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && rows.length) jumpTo(rows[0].wbs_code);
          }}
          placeholder="Find task or code"
          className="h-8 w-44"
        />

        <span className="mx-1 h-6 w-px bg-border" />

        <Button
          variant={showChart ? "outline" : "default"}
          size="sm"
          className="h-8"
          onClick={toggleChart}
          title={
            showChart
              ? "Hide the bars and give the whole width to the grid"
              : "Show the bars beside the grid again"
          }
        >
          {showChart ? "Hide chart" : "Show chart"}
        </Button>

        {showChart && (
          <>
            <div className="flex items-center gap-0.5 rounded-md border p-0.5">
              {ZOOMS.map((z, i) => (
                <button
                  key={z.label}
                  onClick={() => setZoom(i)}
                  className={cn(
                    "rounded px-2 py-0.5 text-xs font-medium",
                    zoom === i ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
                  )}
                >
                  {z.label}
                </button>
              ))}
            </div>
            <Button variant="outline" size="sm" className="h-8" onClick={() => scrollToAsOf("smooth")}>
              {dataDate !== today ? "Data date" : "Today"}
            </Button>

            <div className="flex items-center gap-0.5 rounded-md border p-0.5" title="Dependency arrows">
              {([["off", "No links"], ["focus", "Selected"], ["all", "All links"]] as const).map(([m, label]) => (
                <button
                  key={m}
                  onClick={() => setLinkMode(m)}
                  className={cn(
                    "rounded px-2 py-0.5 text-xs font-medium",
                    linkMode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="relative">
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            onClick={() => setShowColumnMenu((v) => !v)}
          >
            Columns
          </Button>
          {showColumnMenu && (
            <div className="absolute left-0 top-9 z-40 w-52 rounded-md border bg-popover p-2 shadow-md">
              <div className="mb-1 flex items-center justify-between border-b px-1 pb-1">
                <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  Columns
                </span>
                {Object.keys(colW).length > 0 && (
                  <button
                    onClick={() => { setColW({}); persistWidths({}); }}
                    className="text-[10px] text-primary hover:underline"
                    title="Put every column back to its default width"
                  >
                    Reset widths
                  </button>
                )}
              </div>
              {ALL_COLUMNS.filter((c) => c.key !== "type" || typeAvailable).map((c) => (
                <label key={c.key} className="flex items-center gap-2 rounded px-1 py-1 text-xs hover:bg-muted">
                  <input
                    type="checkbox"
                    checked={columns.includes(c.key)}
                    disabled={c.key === "task"}
                    onChange={(e) =>
                      setColumns((prev) =>
                        e.target.checked
                          ? ALL_COLUMNS.filter((x) => prev.includes(x.key) || x.key === c.key).map((x) => x.key)
                          : prev.filter((k) => k !== c.key),
                      )
                    }
                  />
                  {c.label}
                  {c.derived && <span className="ml-auto text-[10px] text-muted-foreground">derived</span>}
                </label>
              ))}
            </div>
          )}
        </div>

        <span className="mx-1 h-6 w-px bg-border" />

        {/* Counts as a line rather than five more cards. The forecast banner
            directly above already spends a row on headline numbers, and two
            banks of cards pushed the first task halfway down the screen. */}
        <span className="text-[11px] text-muted-foreground">
          <span className="font-medium text-foreground">{rows.length}</span>
          {rows.length !== allRows.length && ` of ${allRows.length}`} rows
          {counts.critical > 0 && (
            <> &middot; <span className="font-medium text-destructive">{counts.critical}</span> critical</>
          )}
          {counts.nearCritical > 0 && (
            <> &middot; <span className="font-medium text-amber-700">{counts.nearCritical}</span> near</>
          )}
          {counts.slipping > 0 && (
            <> &middot; <span className="font-medium text-amber-700">{counts.slipping}</span> late</>
          )}
          {counts.blocked > 0 && (
            <> &middot; <span className="font-medium text-destructive">{counts.blocked}</span> blocked</>
          )}
          {counts.overdue > 0 && (
            <> &middot; <span className="font-medium text-destructive" title="Deliverables past the date they were committed to">{counts.overdue}</span> overdue</>
          )}
          {counts.unlinked > 0 && (
            <> &middot; <span className="font-medium text-amber-700" title="No predecessor and no successor. They are left out of the finish date and the critical path. Tick Unlinked to see only these.">{counts.unlinked}</span> unlinked</>
          )}
        </span>
      </div>

      {/* ---- filters ------------------------------------------------------ */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card px-3 py-2 text-sm">
        <select
          value={phaseFilter}
          onChange={(e) => setPhaseFilter(e.target.value)}
          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
        >
          <option value="">All phases</option>
          {phaseOptions.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
        >
          <option value="">All statuses</option>
          {statusOptions.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <Check label="Critical" checked={criticalOnly} onChange={setCriticalOnly} />
        <Check label="Slipping" checked={slippingOnly} onChange={setSlippingOnly} />
        <Check label="Blocked" checked={blockedOnly} onChange={setBlockedOnly} />
        <Check label="Overdue" checked={overdueOnly} onChange={setOverdueOnly} />
        <Check label="Unlinked" checked={unlinkedOnly} onChange={setUnlinkedOnly} />
        <Check label="Field-reported" checked={reportedOnly} onChange={setReportedOnly} />
        <Check label="Hide complete" checked={hideComplete} onChange={setHideComplete} />
        <Check label="Hide internal" checked={hideInternal} onChange={setHideInternal} />
        <span className="mx-1 h-6 w-px bg-border" />
        <label className="flex items-center gap-1.5 text-xs" title="How the Predecessors column reads and accepts references. Either way the schedule stores WBS codes - a row number is a position, and positions move when rows are added or dragged.">
          <span className="text-muted-foreground">Predecessors as</span>
          <select
            value={predAsRows ? "rows" : "wbs"}
            onChange={(e) => setPredAsRows(e.target.value === "rows")}
            className="h-7 rounded-md border border-input bg-background px-1 text-xs"
          >
            <option value="rows">Row #</option>
            <option value="wbs">WBS code</option>
          </select>
          {predAsRows && rowIndex.ambiguous && (
            <span
              className="rounded bg-amber-100 px-1 text-[10px] font-medium text-amber-900"
              title="This schedule has WBS codes that are bare numbers, so a typed number could mean either a row or a code. Codes win. Use WBS mode here if that is confusing."
            >
              codes win
            </span>
          )}
        </label>
        {anyFilter && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={() => {
              setPhaseFilter(""); setStatusFilter(""); setHideComplete(false);
              setHideInternal(false); setReportedOnly(false); setCriticalOnly(false);
              setSlippingOnly(false); setBlockedOnly(false); setQuery("");
            }}
          >
            Clear filters
          </Button>
        )}
        {/* Rows on the project but not on this screen, and why.
            "Mark says he is not seeing the DEQ inspection and corrections in
            the schedule on his end." Nothing hides a row from one person and
            not another - there is no role filter on the schedule and the
            policies are per project, not per row - so a row missing on one
            screen is a filter on that screen. The grid could not say so,
            because the scope filter lives a level up and slices the list
            before this view ever sees it. */}
        {hiddenNote && (
          <span
            className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900"
            title="Every task on this project is loaded. These are hidden by the filters above, not missing."
          >
            {hiddenNote}
          </span>
        )}
        {showChart && <Legend />}
      </div>

      {/* ---- edit actions -------------------------------------------------- */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2">
        <TaskEditDialog
          projectId={projectId}
          mode="create"
          suggestedWbs={suggestedWbs}
          phaseOptions={phaseOptions}
          statusOptions={statusOptions}
          allTasks={allTasks}
          phase1Available={phase1Available}
          typeAvailable={typeAvailable}
          calendar={calendar}
          trigger={<Button size="sm" className="h-8">Add task</Button>}
        />
        {wbsOrder.count > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            disabled={busy}
            onClick={sortByWbs}
            title={`${wbsOrder.count} rows are not in WBS order${wbsOrder.firstMoved ? `, starting with ${wbsOrder.firstMoved.wbs_code} ${wbsOrder.firstMoved.task_name}` : ""}. Sorting changes the order only - no codes, dates or logic.`}
          >
            Sort by WBS{" "}
            <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-medium text-amber-900">
              {wbsOrder.count}
            </span>
          </Button>
        )}
        <span className="mx-1 h-6 w-px bg-border" />
        <span className="text-xs text-muted-foreground">
          {selected.size ? `${selected.size} selected` : "Tick rows to edit in bulk, move or delete them"}
        </span>
        {selected.size > 0 && (
          <>
        <Button variant="outline" size="sm" className="h-8" disabled={!selected.size || busy} onClick={() => structure("up")}>↑</Button>
        <Button variant="outline" size="sm" className="h-8" disabled={!selected.size || busy} onClick={() => structure("down")}>↓</Button>
        <Button variant="outline" size="sm" className="h-8" disabled={!selected.size || busy} onClick={() => structure("indent")}>→ Indent</Button>
        <Button variant="outline" size="sm" className="h-8" disabled={!selected.size || busy} onClick={() => structure("outdent")}>← Outdent</Button>
        <span className="mx-1 h-6 w-px bg-border" />
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            disabled={selected.size < 2 || busy}
            onClick={linkSelected}
            title="Chain the ticked rows in schedule order, each one a predecessor of the next. Ctrl+L"
          >
            🔗 Link
          </Button>
          <select
            value={linkType}
            onChange={(e) => setLinkType(e.target.value as RelType)}
            className="h-8 rounded-md border border-input bg-background px-1 text-xs"
            title="The relationship every link in the chain gets"
          >
            <option value="FS">FS</option>
            <option value="SS">SS</option>
            <option value="FF">FF</option>
            <option value="SF">SF</option>
          </select>
          <Input
            value={linkLag}
            onChange={(e) => setLinkLag(e.target.value)}
            className="h-8 w-12"
            title="Lag in working days on every link. Negative overlaps the tasks."
          />
          <Button
            variant="ghost"
            size="sm"
            className="h-8"
            disabled={!selected.size || busy}
            onClick={unlinkSelected}
            title="Cut the links between the ticked rows, leaving their links to everything else alone. Ctrl+Shift+L"
          >
            Unlink
          </Button>
        </div>
        <span className="mx-1 h-6 w-px bg-border" />
        <div className="flex items-center gap-1">
          <Input
            value={shiftBy}
            onChange={(e) => setShiftBy(e.target.value)}
            className="h-8 w-14"
            title="Working days. Negative pulls the work earlier."
          />
          <Button variant="outline" size="sm" className="h-8" disabled={!selected.size} onClick={bulkShift}>
            Shift
          </Button>
        </div>
        <select
          value=""
          disabled={!selected.size}
          onChange={(e) => e.target.value && bulkSet("assigned_to", e.target.value)}
          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
        >
          <option value="">Set assigned...</option>
          {Array.from(new Set(allTasks.map((t) => t.assigned_to).filter(Boolean))).map((a) => (
            <option key={a as string} value={a as string}>{a as string}</option>
          ))}
        </select>
        <select
          value=""
          disabled={!selected.size}
          onChange={(e) => e.target.value && bulkSet("phase", e.target.value)}
          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
        >
          <option value="">Set phase...</option>
          {phaseOptions.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <select
          value=""
          disabled={!selected.size}
          onChange={(e) => e.target.value && bulkSet("status", e.target.value)}
          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
        >
          <option value="">Set status...</option>
          {statusOptions.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        {typeAvailable && (
          <select
            value=""
            disabled={!selected.size}
            onChange={(e) => e.target.value && bulkSet("task_type", e.target.value === "none" ? "" : e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            title={TASK_TYPE_HELP}
          >
            <option value="">Set type...</option>
            {TASK_TYPES.map((k) => <option key={k} value={k}>{TASK_TYPE_LABELS[k]}</option>)}
            <option value="none">Not classified</option>
          </select>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="h-8 text-destructive hover:text-destructive"
          disabled={!selected.size || busy}
          onClick={askDelete}
        >
          Delete
        </Button>
          </>
        )}
      </div>

      {/* ---- unsaved bar --------------------------------------------------- */}
      {(dirtyCount > 0 || barMoves.size > 0) && (
        <div className="sticky top-2 z-40 flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 shadow-sm">
          <span className="font-medium">
            {dirtyCount > 0 && `${dirtyCount} row${dirtyCount === 1 ? "" : "s"} edited`}
            {dirtyCount > 0 && barMoves.size > 0 && ", "}
            {barMoves.size > 0 && `${barMoves.size} bar${barMoves.size === 1 ? "" : "s"} moved`}
            {" "}and not yet saved
          </span>
          {forecastDelta ? (
            <span className="text-xs">
              Finish would move {shortDate(forecastDelta.before)} &rarr;{" "}
              <span className="font-semibold">{shortDate(forecastDelta.after)}</span>
              {forecastDelta.days !== 0 && (
                <> ({forecastDelta.days > 0 ? "+" : ""}{forecastDelta.days} working days)</>
              )}
            </span>
          ) : (
            <span className="text-xs">The finish date does not move.</span>
          )}
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="ghost" onClick={discard} disabled={busy}>Discard</Button>
            <Button size="sm" onClick={save} disabled={busy}>
              {busy ? "Saving..." : "Save"}
            </Button>
          </div>
        </div>
      )}

      {msg && (
        <div className={cn(
          "flex flex-wrap items-center gap-3 rounded-md border p-3 text-sm",
          msg.tone === "bad" && "border-destructive/40 bg-destructive/10 text-destructive",
          msg.tone === "warn" && "border-amber-300 bg-amber-50 text-amber-900",
          msg.tone === "good" && "border-emerald-300 bg-emerald-50 text-emerald-900",
        )}>
          <span>{msg.text}</span>
          {undoPatch && undoPatch.patches.length > 0 && msg.tone === "good" && (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto h-7 text-xs"
              disabled={busy}
              onClick={undoLast}
            >
              {busy ? "Working..." : "Undo"}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className={cn("h-7 text-xs", !(undoPatch && msg.tone === "good") && "ml-auto")}
            onClick={() => setMsg(null)}
          >
            Dismiss
          </Button>
        </div>
      )}

      {pendingDrop && (
        <div className="space-y-2 rounded-md border border-blue-300 bg-blue-50 p-3 text-sm text-blue-900">
          <p className="font-medium">Move under {pendingDrop.parent ?? "the top level"}?</p>
          <p className="text-xs">
            This drop changes the parent, not just the order, so the moved branch
            is renumbered. Dropping between rows that already share its parent
            would only change the order and rename nothing.
          </p>
          <ul className="space-y-0.5 font-mono text-xs">
            {pendingDrop.plan.renames.slice(0, 12).map((r) => (
              <li key={r.from}>{r.from} &rarr; {r.to}</li>
            ))}
            {pendingDrop.plan.renames.length > 12 && (
              <li>...and {pendingDrop.plan.renames.length - 12} more</li>
            )}
          </ul>
          {pendingDrop.plan.predecessorRewrites.length > 0 && (
            <p className="text-xs">
              {pendingDrop.plan.predecessorRewrites.length} predecessor reference
              {pendingDrop.plan.predecessorRewrites.length === 1 ? "" : "s"} will be repointed to follow it.
            </p>
          )}
          <p className="text-xs">
            Billing lines and cost codes hold WBS codes as plain text and will not follow this rename.
          </p>
          <div className="flex gap-2 pt-1">
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                const p = pendingDrop.plan;
                setPendingDrop(null);
                runStructure(p, "Moved and renumbered.");
              }}
            >
              {busy ? "Moving..." : "Move and renumber"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPendingDrop(null)}>Cancel</Button>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <p className="font-medium text-destructive">
            Delete {selected.size} task{selected.size === 1 ? "" : "s"}?
          </p>
          {confirmDelete.ok ? (
            <ul className="space-y-1 text-xs text-muted-foreground">
              {confirmDelete.children > 0 && (
                <li className="text-destructive">
                  {confirmDelete.children} subtask{confirmDelete.children === 1 ? "" : "s"} sit
                  beneath the selection and are NOT included. They would be orphaned - select them
                  too, or outdent them first.
                </li>
              )}
              <li>{confirmDelete.dprUpdates} field-report task update{confirmDelete.dprUpdates === 1 ? "" : "s"} destroyed.</li>
              <li>{confirmDelete.inspections} inspection{confirmDelete.inspections === 1 ? "" : "s"} lose their WBS link and stop feeding progress.</li>
              <li>
                {confirmDelete.successors.length
                  ? `${confirmDelete.successors.length} successor${confirmDelete.successors.length === 1 ? "" : "s"} (${confirmDelete.successors.slice(0, 8).map((s) => s.wbs_code).join(", ")}${confirmDelete.successors.length > 8 ? ", ..." : ""}) have the reference removed.`
                  : "Nothing depends on the selection."}
              </li>
              <li>Billing lines and cost codes hold WBS codes as plain text and will not be updated.</li>
            </ul>
          ) : (
            <p className="text-xs text-destructive">{confirmDelete.error}</p>
          )}
          <div className="flex gap-2 pt-1">
            <Button size="sm" variant="destructive" onClick={doDelete} disabled={busy}>
              {busy ? "Deleting..." : "Delete"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>Keep them</Button>
          </div>
        </div>
      )}

      {/* ---- the records popup ---------------------------------------------
          Walks `rows`, the list as filtered and collapsed on screen, so the
          arrows follow what you are actually looking at rather than the whole
          project. Filtering to Blocked and arrowing down should visit the
          blocked rows, not every row between them. */}
      {recordsPopup && (
        <TaskRecordsDialog
          projectId={projectId}
          dataDate={dataDate}
          task={recordsPopup.task}
          position={{ index: recordsPopup.index, total: rows.length }}
          onClose={closeRecords}
          onPrev={
            recordsPopup.index > 0
              ? () => openRecords(rows[recordsPopup.index - 1].id)
              : null
          }
          onNext={
            recordsPopup.index < rows.length - 1
              ? () => openRecords(rows[recordsPopup.index + 1].id)
              : null
          }
          hasAnyRecords={hasRecords(recordCounts?.get(recordsPopup.row.id))}
          openTab={recordsTab ?? undefined}
          details={
            <TaskEditForm
              projectId={projectId}
              task={recordsPopup.row}
              phaseOptions={phaseOptions}
              statusOptions={statusOptions}
              allTasks={allTasks}
              phase1Available={phase1Available}
              typeAvailable={typeAvailable}
              calendar={calendar}
              rowIndex={rowIndex}
              variant="embedded"
              onDone={() => onDialogSaved(recordsPopup.row.id)}
              // Saving or deleting closes the whole popup: the row it was
              // describing has either moved or gone.
              onClose={closeRecords}
            />
          }
        />
      )}

      {/* ---- the split ----------------------------------------------------- */}
      <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
        <div
          ref={scrollerRef}
          data-schedule-split
          className="flex max-h-[calc(100vh-11rem)] min-h-[28rem] overflow-y-auto"
        >
          {/* Grid pane */}
          <div
            className={cn("overflow-x-auto", showChart ? "shrink-0" : "flex-1")}
            style={showChart ? { width: gridWidth } : undefined}
          >
            <div style={{ minWidth: showChart ? Math.max(gridInnerWidth, gridWidth) : gridInnerWidth }}>
              <div
                className="sticky top-0 z-30 flex items-center border-b bg-muted/60 text-[11px] font-medium uppercase tracking-wide text-muted-foreground backdrop-blur"
                style={{ height: HEADER_H }}
              >
                <div
                  className="flex shrink-0 items-center gap-0.5 px-1"
                  style={{ width: GUTTER_W }}
                >
                  {/* Stands in for the drag handle, so the select-all box sits
                      over the row boxes rather than half a control left. */}
                  <span className="w-3 shrink-0" />
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={(e) =>
                      setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())
                    }
                    title="Select all visible rows"
                  />
                </div>
                {resolvedColumns.map((c) => (
                  <div
                    key={c.key}
                    className={cn(
                      "relative px-1.5",
                      !c.flex && "shrink-0",
                      c.derived && "text-muted-foreground/70",
                      // The header has to sit over its own values or the
                      // column reads crooked however well the cells line up.
                      c.align === "right" && "text-right",
                      c.divider && "border-r",
                    )}
                    style={
                      c.flex
                        ? { flexGrow: 1, flexShrink: 1, flexBasis: c.width, minWidth: c.width }
                        : { width: c.width }
                    }
                    title={c.title}
                  >
                    <span className="block truncate">{c.label}</span>
                    {/* Drag to resize, double-click to fit the longest value.
                        The handle is wider than the line it draws, because a
                        1px target is a 1px target. */}
                    <span
                      onMouseDown={(e) => {
                        e.preventDefault();
                        colDrag.current = { key: c.key, startX: e.clientX, startW: c.width };
                        setResizing(c.key);
                      }}
                      onDoubleClick={(e) => { e.preventDefault(); autoFit(c); }}
                      className={cn(
                        "absolute -right-1 top-0 z-10 flex h-full w-2 cursor-col-resize items-center justify-center",
                        "before:h-3/5 before:w-px before:bg-border hover:before:bg-primary hover:before:w-0.5",
                        resizing === c.key && "before:bg-primary before:w-0.5",
                      )}
                      title={`Drag to resize ${c.label}. Double-click to fit the longest value.`}
                    />
                  </div>
                ))}
              </div>

              {rows.length === 0 ? (
                <div className="px-3 py-10 text-center text-sm text-muted-foreground">
                  {allRows.length === 0
                    ? "No tasks in this scope yet. Use Add task, or Import rows to paste a sheet."
                    : "No tasks match the current filters."}
                </div>
              ) : (
                rows.map((t, r) => (
                  <GridRow
                    key={t.id}
                    t={t}
                    r={r}
                    dataDate={dataDate}
                    editTasks={editTasks}
                    columns={resolvedColumns}
                    cpm={previewCpm.byWbs.get(t.wbs_code)}
                    progress={progress.get(t.wbs_code) ?? { kind: "none" }}
                    isSummary={summaries.has(t.wbs_code)}
                    rolledStatus={summaryStatus.get(t.wbs_code) ?? null}
                    collapsed={collapsed.has(t.wbs_code)}
                    onToggleCollapse={() =>
                      setCollapsed((prev) => toggleBranch(prev, t.wbs_code, allRows))
                    }
                    focused={focus === t.wbs_code}
                    onFocusRow={() => setFocus((f) => (f === t.wbs_code ? null : t.wbs_code))}
                    selected={selected.has(t.id)}
                    onSelect={(on) =>
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (on) next.add(t.id); else next.delete(t.id);
                        return next;
                      })
                    }
                    valueOf={valueOf}
                    isDirty={isDirty}
                    setCell={setCell}
                    onCellKeyDown={onCellKeyDown}
                    setCellRef={setCellRef}
                    statusOptions={statusOptions}
                    calendar={calendar}
                    constraint={constraintState.get(t.wbs_code)}
                    dragging={dragging?.includes(t.wbs_code) ?? false}
                    dropAt={dropAt?.wbs === t.wbs_code ? dropAt.position : null}
                    onDragStart={(e) => onDragStart(e, t)}
                    onDragEnd={() => { setDragging(null); setDropAt(null); }}
                    onDragOver={(e) => onDragOverRow(e, t)}
                    onDragLeave={(e) => onDragLeaveRow(e, t)}
                    onDrop={(e) => onDropRow(e, t)}
                    fileOver={fileOverWbs === t.wbs_code}
                    fileBusy={fileBusyId === t.id}
                    rowIndex={rowIndex}
                    predAsRows={predAsRows}
                    counts={recordCounts?.get(t.id)}
                    onOpenRecords={(tab) => openRecords(t.id, tab ?? null)}
                    projectId={projectId}
                    phaseOptions={phaseOptions}
                    allTasks={allTasks}
                    phase1Available={phase1Available}
                    typeAvailable={typeAvailable}
                    onDialogSaved={onDialogSaved}
                  />
                ))
              )}
            </div>
          </div>

          {/* Splitter */}
          {showChart && (
            <div
              onMouseDown={(e) => {
                splitDrag.current = { startX: e.clientX, startW: gridWidth };
                e.preventDefault();
              }}
              className="w-1.5 shrink-0 cursor-col-resize border-x bg-muted/40 hover:bg-primary/40"
              title="Drag to resize the grid"
            />
          )}

          {/* Timeline pane */}
          {showChart && (
          <div ref={timelineRef} className="flex-1 overflow-x-auto">
            <div className="relative" style={{ width: geo.width }}>
              <TimelineHeader geo={geo} />
              <div className={cn("relative", barDrag && "select-none")}>
                <TimelineGrid geo={geo} today={today} dataDate={dataDate} />

                {/* Arrows sit under the bars: a relationship line that hides a
                    bar has obscured the thing it was drawn to explain. */}
                {arrows.paths.length > 0 && (
                  <svg
                    className="pointer-events-none absolute inset-0 z-0 overflow-visible"
                    width={geo.width}
                    height={rows.length * ROW_H}
                  >
                    {arrows.paths.map((a) => (
                      <g key={a.key}>
                        <path
                          d={a.d}
                          fill="none"
                          className={
                            a.driving ? "stroke-destructive/80" : "stroke-foreground/30"
                          }
                          strokeWidth={a.driving ? 1.6 : 1}
                          strokeDasharray={a.type === "FS" ? undefined : "3 2"}
                        />
                        <polygon
                          points={`${a.head.x},${a.head.y} ${a.head.x - a.head.dir * 5},${a.head.y - 3} ${a.head.x - a.head.dir * 5},${a.head.y + 3}`}
                          className={a.driving ? "fill-destructive/80" : "fill-foreground/30"}
                        />
                      </g>
                    ))}
                  </svg>
                )}
                {rows.map((t) => {
                  const d = barDatesOf(t);
                  const c = previewCpm.byWbs.get(t.wbs_code);
                  const moved =
                    barMoves.has(t.id) ||
                    ghost?.id === t.id ||
                    draft[t.id]?.start_date !== undefined ||
                    draft[t.id]?.end_date !== undefined;
                  return (
                    <div
                      key={t.id}
                      data-bar-wbs={t.wbs_code}
                      className="relative border-b border-border/40"
                      style={{ height: ROW_H }}
                    >
                      <BarRow
                        task={t}
                        cpm={c}
                        geo={geo}
                        start={d.start}
                        end={d.end}
                        moved={moved}
                        editable
                        collapsed={collapsed.has(t.wbs_code)}
                        onBeginDrag={(e, mode) => beginBarDrag(e, t, mode)}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          )}
        </div>
      </div>

      {/* ---- why is this task here ---------------------------------------- */}
      {trace && (
        <div className="rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-xs text-muted-foreground">{trace.task.wbs_code}</span>
            <span className="font-medium">{trace.task.task_name}</span>
            {trace.cpm && (
              <span className="text-xs text-muted-foreground">
                {trace.cpm.isolated
                  ? "unlinked - no logic on either side, so it floats free of the finish date and the critical path"
                  : trace.cpm.critical
                    ? "on the critical path - zero float"
                    : `${trace.cpm.totalFloat} working days of float, ${trace.cpm.freeFloat} before it moves a successor`}
              </span>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto h-6 text-xs"
              onClick={() => setFocus(null)}
            >
              Close
            </Button>
          </div>

          <div className="mt-2 grid gap-3 md:grid-cols-2">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                Waits on
              </div>
              {trace.predecessors.length === 0 ? (
                <p className="mt-1 text-xs text-amber-800">
                  Nothing. It starts on its own date, so no delay upstream can move
                  it and it cannot be the reason anything else is late.
                </p>
              ) : (
                <ul className="mt-1 space-y-0.5 text-xs">
                  {trace.predecessors.map((l) => (
                    <li key={l.pred} className="flex items-baseline gap-1.5">
                      <button
                        onClick={() => { setFocus(l.pred); jumpTo(l.pred); }}
                        className="font-mono text-[11px] text-primary hover:underline"
                        title={l.pred}
                      >
                        {refOf(l.pred)}
                      </button>
                      <span className="truncate">{l.name}</span>
                      <span className="shrink-0 rounded bg-muted px-1 text-[10px] font-medium">
                        {l.type}{l.lag ? (l.lag > 0 ? `+${l.lag}` : l.lag) : ""}
                      </span>
                      {l.driving && (
                        <span
                          className="shrink-0 rounded bg-destructive/10 px-1 text-[10px] font-medium text-destructive"
                          title="This is the link holding the task where it is. The others have slack."
                        >
                          DRIVING
                        </span>
                      )}
                      {!l.onScreen && (
                        <span className="shrink-0 text-[10px] text-muted-foreground" title="Collapsed, filtered out, or in another scope">
                          off screen
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                Holds up
              </div>
              {trace.successors.length === 0 ? (
                <p className="mt-1 text-xs text-amber-800">
                  Nothing waits on this. If it slips, the schedule will not show
                  it - which is usually a missing link rather than a task that
                  genuinely matters to nobody.
                </p>
              ) : (
                <ul className="mt-1 space-y-0.5 text-xs">
                  {trace.successors.map((sx) => (
                    <li key={sx.wbs} className="flex items-baseline gap-1.5">
                      <button
                        onClick={() => { setFocus(sx.wbs); jumpTo(sx.wbs); }}
                        className="font-mono text-[11px] text-primary hover:underline"
                        title={sx.wbs}
                      >
                        {refOf(sx.wbs)}
                      </button>
                      <span className="truncate">{sx.name}</span>
                      <span className="shrink-0 rounded bg-muted px-1 text-[10px] font-medium">
                        {sx.type}{sx.lag ? (sx.lag > 0 ? `+${sx.lag}` : sx.lag) : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {arrows.hidden > 0 && (
            <p className="mt-2 text-[11px] text-muted-foreground">
              {arrows.hidden} link{arrows.hidden === 1 ? "" : "s"} could not be drawn
              because the task at the other end is collapsed, filtered out or in
              another scope.
            </p>
          )}
        </div>
      )}

      <datalist id="phase-options">
        {phaseOptions.map((p) => <option key={p} value={p} />)}
      </datalist>

      <p className="text-xs text-muted-foreground">
        Drag the edge of any column header to resize it, or double-click that
        edge to fit the longest value on screen. Widths are remembered per
        project, as is whether the chart is showing. The grid and the bars are the same rows: edit a date on the left and the
        bar moves, drag a bar and the cells follow. Nothing is written until you
        save, and the forecast above the grid is recalculated over the pending
        edit, so what it says is what saving would do. Progress is not editable
        here - it comes from approved field reports, and a schedule you can type
        a percentage into is a schedule nobody believes. Dragging changes the
        planned dates only: it does not touch the baseline, so the variance
        stays visible, and it does not move successors, which the projection
        does on its own. Summary rows have no dates of their own and cannot be
        dragged. Indent and outdent renumber the moved branch only, leaving a
        gap in the sibling numbering on purpose, because a WBS code is an
        identifier other records point at and row order is kept separately.
      </p>
    </div>
  );
}

// ============================================================================
// One row of the grid
// ============================================================================

type GridRowProps = {
  /** The Edit task dialog saved this row, so its unsaved cells are stale. */
  onDialogSaved: (taskId: string) => void;
  /** Every task in edit shape, so Insert can work out the code and the slot. */
  editTasks: EditTask[];
  t: ScheduleTaskRow;
  r: number;
  columns: Column[];
  cpm: ReturnType<CpmOutput["byWbs"]["get"]>;
  progress: Progress;
  isSummary: boolean;
  /** For a summary row, the status its children add up to. Null on a leaf. */
  rolledStatus: string | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  focused: boolean;
  onFocusRow: () => void;
  selected: boolean;
  onSelect: (on: boolean) => void;
  valueOf: (t: ScheduleTaskRow, f: Field) => string;
  isDirty: (t: ScheduleTaskRow, f: Field) => boolean;
  setCell: (id: string, f: Field, v: string) => void;
  onCellKeyDown: (e: React.KeyboardEvent, r: number, c: number, t: ScheduleTaskRow, f: Field) => void;
  setCellRef: (k: string, el: HTMLElement | null) => void;
  statusOptions: string[];
  calendar: CalendarLike;
  constraint: TaskConstraintState | undefined;
  dragging: boolean;
  dropAt: "before" | "after" | null;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  /** A file is being dragged over this row right now. */
  fileOver: boolean;
  /** A dropped file is uploading onto this row. */
  fileBusy: boolean;
  projectId: string;
  phaseOptions: string[];
  allTasks: ScheduleTaskRow[];
  phase1Available: boolean;
  typeAvailable: boolean;
  rowIndex: RowIndex;
  predAsRows: boolean;
  /** Photo and document counts, or undefined for a row with neither. */
  counts: TaskRecordCounts | undefined;
  /** Opens the records popup on this row, optionally on a named tab. */
  onOpenRecords: (tab?: RecordsTab) => void;
  /** The date the schedule is being read as of, for the in-progress hint. */
  dataDate: string;
};

/**
 * Three states in 8 pixels: filled green finished, filled blue moving, hollow
 * ring not started. Shrink-0 so a long task name never squeezes it away.
 */
function StatusDot({ status }: { status: string | null }) {
  const tone = statusDotTone(status);
  if (!tone) return null;
  return (
    <span
      aria-label={statusDotLabel(status)}
      title={statusDotLabel(status)}
      className={cn("inline-block h-2 w-2 shrink-0 rounded-full border", tone)}
    />
  );
}

function GridRow({
  t, r, columns, cpm: c, progress: p, isSummary, rolledStatus,
  collapsed, onToggleCollapse,
  focused, onFocusRow, selected, onSelect, valueOf, isDirty, setCell, onCellKeyDown, setCellRef,
  statusOptions, calendar, constraint, dragging, dropAt,
  onDragStart, onDragEnd, onDragOver, onDragLeave, onDrop, fileOver, fileBusy,
  projectId, phaseOptions, allTasks, phase1Available, typeAvailable, rowIndex, predAsRows,
  onDialogSaved, editTasks, counts, onOpenRecords, dataDate,
}: GridRowProps) {
  const indent = Math.max(0, (t.level_code ?? 1) - 1) * 10;
  const rowDirty = columns.some((col) => {
    const f = FIELD_OF[col.key];
    return f ? isDirty(t, f) : false;
  });
  const variance =
    t.baseline_end && t.end_date
      ? workingDaysBetween(t.baseline_end, t.end_date, calendar)
      : null;

  // Column index for keyboard navigation counts only editable columns, so
  // arrowing right from Start reaches Finish rather than stopping on Projected.
  let editableIndex = -1;

  return (
    <div
      data-wbs={t.wbs_code}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={cn(
        "group flex items-center border-b text-sm",
        focused && "ring-1 ring-inset ring-primary/60",
        selected && "bg-blue-50/60",
        rowDirty && "bg-amber-50/60",
        // Selection and unsaved edits are about what YOU just did, so they win.
        // Under that, status and the critical path argue it out in rowTone.
        !selected &&
          !rowDirty &&
          rowTone({
            // A summary's status is its children's, so the tint has to come
            // from the same place the cell does. Reading the stored value left
            // a branch whose every task was Complete sitting plain white next
            // to its own green children until somebody saved the schedule.
            // Zarina: "the child task is complete, the parent task is complete
            // as well but not higlight as green. It might be confusing."
            status: isSummary ? rolledStatus : valueOf(t, "status"),
            critical: !!c?.critical,
            nearCritical: !!c?.nearCritical,
          }),
        dragging && "opacity-40",
        // A file hovering over the row outlines the row, so there is never a
        // question about which line it is about to land on.
        fileOver && "ring-2 ring-inset ring-primary bg-primary/10",
      )}
      style={{
        height: ROW_H,
        boxShadow:
          dropAt === "before" ? "inset 0 2px 0 0 #2563eb"
            : dropAt === "after" ? "inset 0 -2px 0 0 #2563eb"
            : undefined,
      }}
    >
      <div
        className="flex shrink-0 items-center gap-0.5 px-1"
        style={{ width: GUTTER_W }}
      >
        <span
          draggable
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          className="cursor-grab text-xs text-muted-foreground active:cursor-grabbing"
          title="Drag to reorder"
        >
          ⠿
        </span>
        <input type="checkbox" checked={selected} onChange={(e) => onSelect(e.target.checked)} />
        {/* The third way into the records popup, for anyone who does not think
            to click the row number or the Records badge. Hover-revealed, in the
            gutter where the eye already is. */}
        <button
          onClick={() => onOpenRecords()}
          className="shrink-0 text-[10px] text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100 focus:opacity-100"
          title="Open this task's records"
        >
          ❯
        </button>
        {/* Hover to reveal. Next to the handle and the tick box, where the eye
            already is, rather than at the far right of a grid this wide. */}
        <InsertRowMenu
          projectId={projectId}
          anchorWbs={t.wbs_code}
          editTasks={editTasks}
          phaseOptions={phaseOptions}
          statusOptions={statusOptions}
          allTasks={allTasks}
          phase1Available={phase1Available}
          typeAvailable={typeAvailable}
          calendar={calendar}
          rowIndex={rowIndex}
          align="left"
          className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
          onDone={() => onDialogSaved(t.id)}
        />
      </div>

      {columns.map((col) => {
        const f = FIELD_OF[col.key];
        if (f) editableIndex++;
        const ci = editableIndex;
        return (
          <div
            key={col.key}
            className={cn(
              // Same padding as the header. They were px-1 against px-1.5,
              // which put every value half a step left of its own heading.
              "px-1.5",
              !col.flex && "shrink-0",
              col.align === "right" && "text-right",
              col.divider && "border-r",
            )}
            style={
              col.flex
                ? { flexGrow: 1, flexShrink: 1, flexBasis: col.width, minWidth: col.width }
                : { width: col.width }
            }
          >
            {renderCell(col.key)}
          </div>
        );

        function renderCell(k: ColumnKey) {
          switch (k) {
            case "row":
              // One of the two ways into the records popup. This column is
              // derived and read-only, so turning it into a button costs
              // nothing - unlike the row body, where a click belongs to
              // inline editing and the drag handle.
              return (
                <button
                  onClick={() => onOpenRecords()}
                  className="block w-full truncate text-right text-[11px] tabular-nums text-muted-foreground hover:font-medium hover:text-foreground"
                  title={`Row ${rowIndex.byWbs.get(t.wbs_code) ?? "-"} - ${t.wbs_code}. Click to open this task's records.`}
                >
                  {rowIndex.byWbs.get(t.wbs_code) ?? "-"}
                </button>
              );

            case "records":
              return (
                <button
                  onClick={() => onOpenRecords("documents")}
                  className={cn(
                    "flex w-full items-center justify-end gap-1 text-[10px] tabular-nums",
                    hasRecords(counts)
                      ? "text-muted-foreground hover:text-foreground"
                      : "text-muted-foreground/40 hover:text-foreground",
                  )}
                  title={`${describeRecordCounts(counts)}. Click to open everything on this task.`}
                >
                  {hasRecords(counts) ? (
                    <>
                      {!!counts?.photos && (
                        <span className="rounded-full border bg-muted px-1.5">
                          {/* A glyph rather than an icon import: the grid draws
                              288 of these and the row height is 30px. */}
                          ▣ {counts.photos}
                        </span>
                      )}
                      {!!counts?.documents && (
                        <span className="rounded-full border bg-muted px-1.5">
                          ▤ {counts.documents}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="px-1.5">-</span>
                  )}
                </button>
              );

            case "code":
              return (
                <button
                  onClick={onFocusRow}
                  className={cn(
                    "block w-full truncate text-left font-mono text-[11px]",
                    focused ? "font-semibold text-primary" : "text-muted-foreground hover:text-foreground",
                  )}
                  title="Show what drives this task"
                >
                  {t.wbs_code}
                </button>
              );

            case "task":
              return (
                <div className="flex items-center gap-1" style={{ paddingLeft: indent }}>
                  {isSummary ? (
                    <button
                      onClick={onToggleCollapse}
                      className="w-3.5 shrink-0 text-[10px] text-muted-foreground hover:text-foreground"
                      title={collapsed ? "Expand" : "Collapse"}
                    >
                      {collapsed ? "▶" : "▼"}
                    </button>
                  ) : (
                    <span className="w-3.5 shrink-0" />
                  )}
                  {c?.isMilestone && (
                    <span className="shrink-0 text-[10px] text-foreground/70" title="Milestone">◆</span>
                  )}
                  <input
                    className={cn(
                      cellCls(isDirty(t, "task_name")),
                      isSummary && "font-medium",
                    )}
                    value={valueOf(t, "task_name")}
                    onChange={(e) => setCell(t.id, "task_name", e.target.value)}
                    onKeyDown={(e) => onCellKeyDown(e, r, ci, t, "task_name")}
                    ref={(el) => setCellRef(`${r}:${ci}`, el)}
                  />
                  {/* The clip sits on the line, beside the name, because the
                      Records column it used to be the only sign of is the
                      fourteenth column of a grid 1116px wide and off the right
                      edge of every screen the schedule is read on. Zarina: "I
                      need like an attachment logo appears if there are files
                      attached to the line."

                      Documents only. Photographs reach a task through an
                      approved inspection or a field report, which nobody
                      attached and nobody would look for under a paperclip. */}
                  {fileOver && (
                    <span className="shrink-0 whitespace-nowrap rounded bg-primary px-1.5 py-0.5 text-[9px] font-semibold text-primary-foreground">
                      DROP TO ATTACH
                    </span>
                  )}
                  {fileBusy && (
                    <span className="shrink-0 whitespace-nowrap rounded bg-muted px-1.5 py-0.5 text-[9px] font-semibold text-muted-foreground">
                      UPLOADING...
                    </span>
                  )}
                  {!!counts?.documents && (
                    <button
                      onClick={() => onOpenRecords("documents")}
                      className="shrink-0 text-[11px] leading-none text-muted-foreground hover:text-foreground"
                      title={`${counts.documents} ${counts.documents === 1 ? "file" : "files"} attached. Click to open them.`}
                      aria-label={`${counts.documents} attached ${counts.documents === 1 ? "file" : "files"}`}
                    >
                      &#128206;
                      {counts.documents > 1 && (
                        <span className="ml-0.5 text-[9px] tabular-nums">{counts.documents}</span>
                      )}
                    </button>
                  )}
                  <RowBadges t={t} c={c} constraint={constraint} collapsed={collapsed} />
                </div>
              );

            case "assigned":
              return (
                <input
                  className={cellCls(isDirty(t, "assigned_to"))}
                  value={valueOf(t, "assigned_to")}
                  onChange={(e) => setCell(t.id, "assigned_to", e.target.value)}
                  onKeyDown={(e) => onCellKeyDown(e, r, ci, t, "assigned_to")}
                  ref={(el) => setCellRef(`${r}:${ci}`, el)}
                />
              );

            case "phase":
              return (
                <input
                  list="phase-options"
                  className={cellCls(isDirty(t, "phase"))}
                  value={valueOf(t, "phase")}
                  onChange={(e) => setCell(t.id, "phase", e.target.value)}
                  onKeyDown={(e) => onCellKeyDown(e, r, ci, t, "phase")}
                  ref={(el) => setCellRef(`${r}:${ci}`, el)}
                />
              );

            case "status":
              // A summary's status is its children's, the same way its percent
              // already is. Read-only rather than a dropdown that agrees with
              // the work underneath only until somebody changes one of them.
              if (isSummary) {
                return (
                  <div
                    className={cn(
                      "flex h-full w-full items-center px-1 text-xs",
                      STATUS_TONE[rolledStatus ?? ""] ?? "",
                      !rolledStatus && "text-muted-foreground",
                    )}
                    title={
                      rolledStatus
                        ? "Rolled up from the tasks underneath. Complete once they all are."
                        : "Nothing underneath this has been reported on yet."
                    }
                  >
                    {rolledStatus ?? "-"}
                  </div>
                );
              }
              return (
                <select
                  className={cn(
                    cellCls(isDirty(t, "status")),
                    "text-xs",
                    STATUS_TONE[valueOf(t, "status")] ?? "",
                  )}
                  value={valueOf(t, "status")}
                  onChange={(e) => setCell(t.id, "status", e.target.value)}
                  onKeyDown={(e) => onCellKeyDown(e, r, ci, t, "status")}
                  ref={(el) => setCellRef(`${r}:${ci}`, el)}
                >
                  <option value="">-</option>
                  {statusOptions.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              );

            case "type":
              return (
                <select
                  className={cn(
                    cellCls(isDirty(t, "task_type")),
                    "text-xs",
                    !valueOf(t, "task_type") && "text-muted-foreground",
                  )}
                  value={valueOf(t, "task_type")}
                  onChange={(e) => setCell(t.id, "task_type", e.target.value)}
                  onKeyDown={(e) => onCellKeyDown(e, r, ci, t, "task_type")}
                  ref={(el) => setCellRef(`${r}:${ci}`, el)}
                  title={TASK_TYPE_HELP}
                >
                  <option value="">-</option>
                  {TASK_TYPES.map((k) => <option key={k} value={k}>{TASK_TYPE_LABELS[k]}</option>)}
                </select>
              );

            case "progress":
              return (
                <ProgressCell
                  progress={p}
                  taskId={t.id}
                  projectId={projectId}
                  savedType={t.task_type ?? null}
                  draftType={valueOf(t, "task_type") || null}
                  status={isSummary ? rolledStatus : valueOf(t, "status")}
                  isSummary={isSummary}
                  start={valueOf(t, "start_date")}
                  end={valueOf(t, "end_date")}
                  today={dataDate}
                />
              );

            case "dur":
              return (
                <input
                  className={cn(cellCls(isDirty(t, "duration_days")), "tabular-nums")}
                  value={valueOf(t, "duration_days")}
                  onChange={(e) => setCell(t.id, "duration_days", e.target.value)}
                  onKeyDown={(e) => onCellKeyDown(e, r, ci, t, "duration_days")}
                  ref={(el) => setCellRef(`${r}:${ci}`, el)}
                />
              );

            case "start":
              return (
                <input
                  type="date"
                  className={cellCls(isDirty(t, "start_date"))}
                  value={valueOf(t, "start_date")}
                  onChange={(e) => setCell(t.id, "start_date", e.target.value)}
                  onKeyDown={(e) => onCellKeyDown(e, r, ci, t, "start_date")}
                  ref={(el) => setCellRef(`${r}:${ci}`, el)}
                />
              );

            case "finish":
              return (
                <input
                  type="date"
                  className={cellCls(isDirty(t, "end_date"))}
                  value={valueOf(t, "end_date")}
                  onChange={(e) => setCell(t.id, "end_date", e.target.value)}
                  onKeyDown={(e) => onCellKeyDown(e, r, ci, t, "end_date")}
                  ref={(el) => setCellRef(`${r}:${ci}`, el)}
                />
              );

            case "projected":
              if (!c) return <span className="text-xs text-muted-foreground">-</span>;
              return (
                <span className={cn("text-xs", c.slipDays > 0 && "font-medium text-amber-700")}>
                  {fmtDate(c.projectedEnd)}
                  {c.slipDays > 0 && <span className="ml-1 text-[10px]">+{c.slipDays}d</span>}
                </span>
              );

            case "float":
              if (!c) return <span className="text-xs text-muted-foreground">-</span>;
              return (
                <span
                  className={cn(
                    "text-xs tabular-nums",
                    c.isolated ? "font-medium italic text-amber-700"
                      : c.totalFloat <= 0 ? "font-medium text-destructive"
                      : c.nearCritical ? "text-amber-700"
                      : "text-muted-foreground",
                  )}
                  title={
                    c.isolated
                      ? "No predecessor and no successor. Nothing drives this task and nothing waits on it, so it has no float to measure - it is left out of the finish date and the critical path."
                      : `${c.totalFloat} working days of total float - how far this can slip before the project finish moves.\n` +
                        `${c.freeFloat} of free float - how far it can slip before it moves a successor.`
                  }
                >
                  {c.isolated ? "floats" : `${c.totalFloat}d`}
                </span>
              );

            case "variance":
              if (variance == null) return <span className="text-[10px] text-muted-foreground">no base</span>;
              return (
                <span className={cn(
                  "text-xs tabular-nums",
                  variance > 0 ? "font-medium text-destructive"
                    : variance < 0 ? "text-emerald-700"
                    : "text-muted-foreground",
                )}>
                  {variance > 0 ? `+${variance}d` : variance < 0 ? `${variance}d` : "on"}
                </span>
              );

            case "predecessors":
              return (
                <PredecessorCell
                  value={valueOf(t, "predecessors")}
                  dirty={isDirty(t, "predecessors")}
                  allTasks={allTasks}
                  currentWbs={t.wbs_code}
                  rowIndex={rowIndex}
                  asRows={predAsRows}
                  onChange={(v) => setCell(t.id, "predecessors", v)}
                  onKeyDown={(e) => onCellKeyDown(e, r, ci, t, "predecessors")}
                  inputRef={(el) => setCellRef(`${r}:${ci}`, el)}
                />
              );
          }
        }
      })}

    </div>
  );
}

/** Field names as the column headers read, for messages about cells. */
const COLUMN_LABEL: Record<string, string> = {
  task_name: "Task",
  status: "Status",
  task_type: "Type",
  assigned_to: "Assigned",
  phase: "Phase",
  duration_days: "Duration",
  start_date: "Start",
  end_date: "Finish",
  predecessors: "Predecessors",
  pct_complete: "% complete",
  wbs_code: "Code",
};

const FIELD_OF: Partial<Record<ColumnKey, Field>> = {
  task: "task_name",
  assigned: "assigned_to",
  phase: "phase",
  status: "status",
  type: "task_type",
  dur: "duration_days",
  start: "start_date",
  finish: "end_date",
  predecessors: "predecessors",
};

function RowBadges({
  t, c, constraint, collapsed,
}: {
  t: ScheduleTaskRow;
  c: ReturnType<CpmOutput["byWbs"]["get"]>;
  constraint: TaskConstraintState | undefined;
  collapsed: boolean;
}) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      {collapsed && (
        <span className="rounded bg-muted px-1 text-[9px] font-medium text-muted-foreground" title="Collapsed">
          &hellip;
        </span>
      )}
      {!!c?.daysOverdue && (
        <span
          className="rounded bg-destructive px-1 text-[9px] font-medium text-destructive-foreground"
          title={`Committed to ${t.end_date}. Not received, so it is ${c.daysOverdue} working day${c.daysOverdue === 1 ? "" : "s"} late. The date stays as the commitment; the forecast moves a day at a time until the task is closed out.`}
        >
          LATE {c.daysOverdue}d
        </span>
      )}
      {c?.critical && (
        <span className="rounded bg-destructive/10 px-1 text-[9px] font-medium text-destructive">CP</span>
      )}
      {!c?.critical && c?.nearCritical && (
        <span
          className="rounded bg-amber-100 px-1 text-[9px] font-medium text-amber-900"
          title={`${c.totalFloat} working days of float - this becomes critical next`}
        >
          NEAR
        </span>
      )}
      {c?.isolated && (
        <span
          className="rounded border border-dashed border-amber-500 bg-amber-50 px-1 text-[9px] font-medium text-amber-900"
          title="No predecessor and no successor. Nothing drives this task and nothing waits on it, so it floats free: it is left out of the finish date and the critical path, and a slip on it moves nothing. Add logic on Edit to tie it into the job."
        >
          UNLINKED
        </span>
      )}
      {t.date_constraint_type && (
        <span
          className="rounded bg-blue-100 px-1 text-[9px] font-medium text-blue-900"
          title={`${t.date_constraint_type} ${t.date_constraint_date}`}
        >
          {t.date_constraint_type}
        </span>
      )}
      {c?.constraintViolation && (
        <span
          className="rounded bg-destructive/10 px-1 text-[9px] font-medium text-destructive"
          title={c.constraintViolation}
        >
          CONFLICT
        </span>
      )}
      {constraint && constraint.open > 0 && (
        <span
          className={cn(
            "rounded px-1 text-[9px] font-medium",
            constraint.overdue > 0 ? "bg-destructive/10 text-destructive" : "bg-amber-100 text-amber-900",
          )}
          title={
            constraint.overdue > 0
              ? `${constraint.open} open constraint${constraint.open === 1 ? "" : "s"}, ${constraint.overdue} past need-by`
              : `${constraint.open} open constraint${constraint.open === 1 ? "" : "s"}${constraint.nextNeedBy ? `, next due ${constraint.nextNeedBy}` : ""}`
          }
        >
          BLOCKED {constraint.open}
        </span>
      )}
    </span>
  );
}

/**
 * Progress, and on the two kinds of task no field report will ever cover, a
 * box to type it in.
 *
 * Construction keeps reading "No report" until one is approved, which is the
 * rule the whole schedule is built on. A permit or a transformer has no report
 * to wait for, so the row would sit on "No report" forever - Sweet Springs has
 * 30-odd procurement rows doing exactly that, equipment already on site.
 */
function ProgressCell({
  progress,
  taskId,
  projectId,
  savedType,
  draftType,
  status,
  isSummary,
  start,
  end,
  today,
}: {
  progress: Progress;
  taskId: string;
  projectId: string;
  savedType: string | null;
  draftType: string | null;
  status: string | null;
  isSummary: boolean;
  start: string | null;
  end: string | null;
  today: string;
}) {
  const router = useRouter();
  // One marker on every row, whatever the rest of the cell turns out to be:
  // a typed box, a rolled-up bar, or a prompt to set a Type. Without it the
  // only legible state is Complete, and a row at 0% looks like a row at 40%.
  const dot = <StatusDot status={status} />;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [, startProgressTransition] = useTransition();

  // The SAVED type decides, because the server checks the saved row. A type
  // picked in the grid and not yet saved gets a hint instead of a box that
  // would be refused.
  const editable = !isSummary && progressCanBeSetByHand(savedType);
  const pendingType =
    !isSummary && !editable && progressCanBeSetByHand(draftType);

  async function save(pct: number | null) {
    setBusy(true);
    setErr(null);
    const res = await setTaskProgressByHand(taskId, projectId, pct);
    setBusy(false);
    if (!res.ok) {
      setErr(res.error);
      return;
    }
    startProgressTransition(() => router.refresh());
  }

  if (editable) {
    const current = progress.kind === "none" ? null : Math.round(progress.pct);
    // A running row with nothing typed in it. The box is the only place a
    // part-way percent can come from on these types, and until now it sat
    // blank and silent, so the column only ever carried the 100 that the
    // Complete status writes. Show what the dates suggest as a placeholder
    // and ring the box, so an in-progress row asks for the number instead of
    // looking broken. The hint is never saved - see schedule-progress-hint.
    const hint = current == null ? scheduleProgressHint({ status, start, end, today }) : null;
    const wants = current == null && (status ?? "").trim() === "In Progress";
    // Committed on blur or Enter rather than on every keystroke, or typing
    // "100" would write 1, then 10, then 100 - three round trips and two wrong
    // numbers briefly on the forecast.
    const commit = (raw: string) => {
      const trimmed = raw.trim();
      const next = trimmed === "" ? null : Number(trimmed);
      if (next !== null && !Number.isFinite(next)) return;
      if (next === current) return;
      void save(next);
    };
    return (
      <span
        className="flex items-center gap-1"
        title={
          err ??
          hint?.why ??
          (wants
            ? "In progress with no percent entered. Type one here - these rows have no field report to take it from."
            : "Typed in - there is no field report for this kind of task")
        }
      >
        {dot}
        <input
          key={current ?? "blank"}
          type="number"
          min={0}
          max={100}
          defaultValue={current ?? ""}
          disabled={busy}
          placeholder={hint ? String(hint.pct) : wants ? "?" : "-"}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            }
          }}
          className={cn(
            "h-6 w-11 rounded border bg-background px-1 text-right text-[11px]",
            // Amber ring, not an amber value: the box is empty and wants a
            // number, which is a different thing from a number being low.
            wants && !err && "border-amber-500 placeholder:text-amber-600",
            err && "border-destructive",
          )}
        />
        {/* No Done button beside it. Status = Complete is the same fact said
            twice, and the server now derives the percent from it. Zarina:
            "I should set the status complete and it will automatically update
            that it is done. This is an overkill." The box stays for the rows
            that are genuinely part way, like a lead time half run down. */}
        <span className="text-[10px] text-muted-foreground">%</span>
      </span>
    );
  }

  if (pendingType) {
    return (
      <span className="flex items-center gap-1 text-[11px] text-amber-700" title="Save the row and the percent box appears here">
        {dot}
        Save row first
      </span>
    );
  }

  // Marked finished with nowhere to record it. The row tints green off the
  // status while the progress stays "No report", which is two answers to one
  // question. Say which dropdown closes the gap.
  if (!isSummary && completionNeedsAType(status, savedType)) {
    return (
      <span
        className="flex items-center gap-1 text-[11px] text-amber-700"
        title="Status says Complete, but an unclassified task has no rule for where its percent comes from. Set Type to Deliverable, Procurement or Inspection and the 100% follows."
      >
        {dot}
        Set a Type
      </span>
    );
  }

  if (progress.kind === "none") {
    return (
      <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
        {dot}
        No report
      </span>
    );
  }
  const pct = Math.max(0, Math.min(100, progress.pct));
  const rolled = progress.kind === "rolled";
  return (
    <div className="flex items-center gap-1.5" title={
      rolled
        ? `Rolled up from ${progress.reported} of ${progress.leaves} leaf tasks, weighted by duration`
        : progress.source === "dpr"
          ? `From an approved field report${progress.at ? ` on ${fmtDate(progress.at.slice(0, 10))}` : ""}`
          : "Set manually rather than from a field report"
    }>
      {dot}
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full",
            progressBarTone({ pct, rolled, source: progress.kind === "reported" ? progress.source : null }),
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="w-8 shrink-0 text-right text-[11px] tabular-nums">{Math.round(pct)}%</span>
    </div>
  );
}

/**
 * The predecessor cell.
 *
 * It was a bare text box holding `5.1.1.2SS+3`, which is fast if you already
 * know every WBS code on the job and unusable otherwise - and it never showed
 * what the codes referred to, so the only way to check a link was to scroll to
 * the row it pointed at. Typing now suggests tasks by code or by name, and the
 * cell says what it currently resolves to.
 *
 * A code that matches nothing is called out in the cell rather than waiting for
 * the save to reject it. The engine skips a link it cannot resolve, which reads
 * as a task with no predecessor at all and quietly frees it to start on day one.
 */
function PredecessorCell({
  value,
  dirty,
  allTasks,
  currentWbs,
  rowIndex,
  asRows,
  onChange,
  onKeyDown,
  inputRef,
}: {
  value: string;
  dirty: boolean;
  allTasks: ScheduleTaskRow[];
  currentWbs: string;
  rowIndex: RowIndex;
  asRows: boolean;
  onChange: (v: string) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  inputRef: (el: HTMLElement | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [caretToken, setCaretToken] = useState(0);

  // What the cell shows and what it stores are two different strings in row
  // mode. Every keystroke goes text -> codes -> text, which is only safe
  // because that round trip is exact - see the round-trip tests.
  const shown = asRows ? toRowRefs(value, rowIndex) : value;
  const store = (text: string) =>
    onChange(asRows ? toWbsRefs(text, rowIndex, currentWbs) : text);
  const refOf = (wbs: string) =>
    asRows ? String(rowIndex.byWbs.get(wbs) ?? wbs) : wbs;

  const codes = useMemo(() => new Set(allTasks.map((t) => t.wbs_code)), [allTasks]);
  const links = useMemo(() => parsePredecessors(value), [value]);

  const unknown = useMemo(
    () => links.filter((l) => !codes.has(l.pred)).map((l) => l.pred),
    [links, codes],
  );

  const resolved = useMemo(
    () =>
      links
        .map((l) => {
          const t = allTasks.find((x) => x.wbs_code === l.pred);
          const rel = `${l.type}${l.lag ? (l.lag > 0 ? `+${l.lag}` : l.lag) : ""}`;
          return t
            ? `${refOf(l.pred)} ${t.task_name} (${rel})`
            : `${l.pred} - NOT FOUND (${rel})`;
        })
        .join("\n"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [links, allTasks, asRows, rowIndex],
  );

  // The token the caret is sitting in, so a suggestion replaces the code being
  // typed rather than the whole cell.
  const tokens = shown.split(",");
  const active = (tokens[caretToken] ?? "").trim();
  // Only the code part is matched. Someone mid-way through "5.1.1SS" is still
  // looking for 5.1.1.
  const typedCode = active.replace(/(FS|SS|FF|SF)[+-]?\d*$/i, "").trim();
  // In row mode what has been typed is a row number, so the menu has to match
  // it against row numbers as well as codes and names.
  const typedWbs =
    asRows && /^\d+$/.test(typedCode)
      ? rowIndex.byRow.get(Number(typedCode)) ?? null
      : null;

  const already = useMemo(() => new Set(links.map((l) => l.pred)), [links]);

  // With nothing typed, offer the work immediately above rather than an empty
  // menu. A schedule is written top to bottom and most logic is local, so the
  // answer is usually two or three rows up - and it is the answer you are least
  // able to type, because you would have to go and read its WBS code first.
  const suggestions = useMemo(() => {
    if (!open) return [];
    if (!typedCode) {
      return nearbyPredecessors(allTasks, currentWbs, already);
    }
    const q = typedCode.toLowerCase();
    return allTasks
      .filter((t) => t.wbs_code !== currentWbs)
      .filter(
        (t) =>
          t.wbs_code === typedWbs ||
          (asRows && String(rowIndex.byWbs.get(t.wbs_code) ?? "").startsWith(typedCode)) ||
          t.wbs_code.startsWith(typedCode) ||
          t.task_name.toLowerCase().includes(q),
      )
      // An exact hit needs no menu; anything already linked is noise.
      .filter(
        (t) =>
          !(already.has(t.wbs_code) && t.wbs_code !== typedCode && t.wbs_code !== typedWbs),
      )
      .slice(0, 7);
  }, [open, typedCode, typedWbs, asRows, rowIndex, allTasks, currentWbs, already]);

  function choose(code: string) {
    const next = [...tokens];
    const suffix = active.slice(typedCode.length);
    next[caretToken] = refOf(code) + suffix;
    store(next.join(",").replace(/\s*,\s*/g, ", "));
    setOpen(false);
  }

  function tokenAt(el: HTMLInputElement): number {
    const upto = el.value.slice(0, el.selectionStart ?? el.value.length);
    return upto.split(",").length - 1;
  }

  return (
    <div className="relative">
      <input
        className={cn(
          cellCls(dirty),
          "font-mono text-[11px]",
          unknown.length > 0 && "border-destructive text-destructive",
        )}
        value={shown}
        placeholder={asRows ? "12SS+3" : "5.1.1.2SS+3"}
        title={
          unknown.length
            ? `Not on this project: ${unknown.join(", ")}. The engine skips a link it cannot resolve, which frees this task to start on day one.`
            : links.length
              ? resolved
              : asRows
                ? "No predecessors. Type a row number from the # column, or a task name. FS, SS, FF or SF and a lag: 12SS+3"
                : "No predecessors. Type a WBS code or a task name. FS, SS, FF or SF and a lag: 5.1.1.2SS+3"
        }
        onChange={(e) => {
          setCaretToken(tokenAt(e.currentTarget));
          setOpen(true);
          store(e.target.value);
        }}
        onFocus={(e) => { setCaretToken(tokenAt(e.currentTarget)); setOpen(true); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) { setOpen(false); e.stopPropagation(); return; }
          onKeyDown(e);
        }}
        onClick={(e) => { setCaretToken(tokenAt(e.currentTarget)); setOpen(true); }}
        ref={inputRef}
      />
      {open && suggestions.length > 0 && (
        <ul className="absolute left-0 top-7 z-50 max-h-56 w-72 overflow-y-auto rounded-md border bg-popover p-1 shadow-lg">
          {!typedCode && (
            <li className="px-1.5 pb-1 pt-0.5 text-[10px] text-muted-foreground">
              Work just above - or type {asRows ? "a row number" : "a code"} or a
              task name
            </li>
          )}
          {suggestions.map((t) => (
            <li key={t.wbs_code}>
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); choose(t.wbs_code); }}
                className="flex w-full items-baseline gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-muted"
              >
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                  {refOf(t.wbs_code)}
                </span>
                <span className="truncate">{t.task_name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function cellCls(dirty: boolean): string {
  return cn(
    "h-6 w-full min-w-0 rounded border bg-transparent px-1 text-sm",
    "focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary",
    dirty ? "border-amber-400 bg-amber-50/80 font-medium" : "border-transparent hover:border-input",
  );
}

function Check({
  label, checked, onChange,
}: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-1.5 text-xs">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
