"use client";
import { useState } from "react";
import { TemplateVersions } from "../../template-versions";
import { templateFileFingerprint, type ProposalTemplateVersion } from "@/lib/bd-template-versions";
import { ownerLineAllocations, readOwnerMapping, type OwnerFormMapping, type OwnerTarget } from "@/lib/bd-owner-form-mapping";
import type {SellLine} from "@/lib/owner-sell-allocation";
import {unzipSync,zipSync,strFromU8,strToU8} from "fflate";
type Workbook={files:Record<string,Uint8Array>;sheets:Record<string,string>;name:string;sha256:string};
const parse=(xml:Uint8Array)=>{const d=new DOMParser().parseFromString(strFromU8(xml),"application/xml");if(d.getElementsByTagName("parsererror").length)throw Error("Invalid workbook XML.");return d;};
const nodes=(d:Document|Element,name:string)=>Array.from(d.getElementsByTagNameNS("*",name));
const cash=(c:number)=>(c/100).toLocaleString("en-US",{style:"currency",currency:"USD"});
function readWorkbook(bytes:Uint8Array,name:string,sha256:string):Workbook{
 const files=unzipSync(bytes);
 if(Object.keys(files).some(k=>/externalLinks|vbaProject|embeddings\//i.test(k)))throw Error("Use a plain XLSX without macros, embedded objects or external workbook links.");
 const doc=parse(files["xl/workbook.xml"]),rels=parse(files["xl/_rels/workbook.xml.rels"]);
 const ids=new Map(nodes(rels,"Relationship").map(n=>[n.getAttribute("Id"),n.getAttribute("Target")]));
 const sheets:Record<string,string>=Object.create(null);
 for(const s of nodes(doc,"sheet")){const title=s.getAttribute("name"),raw=ids.get(s.getAttribute("r:id"));if(!title||!raw)continue;const path=raw.startsWith("/")?raw.slice(1):"xl/"+raw;if(!/^xl\/worksheets\/[^/]+\.xml$/.test(path)||!files[path])continue;sheets[title]=path;}
 if(!Object.keys(sheets).length)throw Error("No supported worksheets found.");return {files,sheets,name,sha256};
}
function download(data:Blob,name:string){const u=URL.createObjectURL(data),a=document.createElement("a");a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),5000);}

function populateWorkbook(workbook: Workbook, groups: Map<string, Map<string, number>>) {
  const files = { ...workbook.files };
  const serializer = new XMLSerializer();
  for (const [sheet, targets] of Array.from(groups)) {
    const path = workbook.sheets[sheet];
    const doc = parse(files[path]);
    const cells = new Map(nodes(doc, "c").map(node => [node.getAttribute("r"), node]));
    for (const [ref, cents] of Array.from(targets)) {
      const cell = cells.get(ref);
      if (!cell) throw new Error(sheet + "!" + ref + " must be an existing formatted input cell.");
      if (nodes(cell, "f").length || !["", "n"].includes(cell.getAttribute("t") ?? "")) {
        throw new Error(sheet + "!" + ref + " contains a formula or nonnumeric content. Choose an input cell.");
      }
      for (const old of nodes(cell, "v")) old.remove();
      const value = doc.createElementNS(cell.namespaceURI, "v");
      value.textContent = (cents / 100).toFixed(2);
      cell.appendChild(value);
    }
    files[path] = strToU8(serializer.serializeToString(doc));
  }

  const doc = parse(files["xl/workbook.xml"]);
  let calc = nodes(doc, "calcPr")[0];
  if (!calc) {
    calc = doc.createElementNS(doc.documentElement.namespaceURI, "calcPr");
    doc.documentElement.appendChild(calc);
  }
  calc.setAttribute("fullCalcOnLoad", "1");
  calc.setAttribute("forceFullCalc", "1");
  files["xl/workbook.xml"] = strToU8(serializer.serializeToString(doc));
  return zipSync(files);
}

export function OwnerFormMapper({
  lines, total, approved, reviewer, versions, opportunityId, draftId,
}: {
  lines: SellLine[]; total: number; approved: boolean; reviewer: boolean;
  versions: ProposalTemplateVersion[]; opportunityId: string; draftId: string;
}) {
  const [selected, setSelected] = useState<ProposalTemplateVersion | null>(null);
  const [workbook, setWorkbook] = useState<Workbook | null>(null);
  const [mapping, setMapping] = useState<OwnerFormMapping>({});
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingMapping, setLoadingMapping] = useState(false);
  const sheets = Object.keys(workbook?.sheets ?? {});
  const defaultTarget = { sheet: sheets[0] ?? "", cell: "", basisPoints: 10_000 };
  const targetsFor = (code: string) => mapping[code] ?? [defaultTarget];

  const groups = new Map<string, Map<string, number>>();
  const problems = new Map<string, string>();
  let mapped = 0;
  for (const line of lines) {
    try {
      const allocations = ownerLineAllocations(line, targetsFor(line.code), sheets);
      for (const target of allocations) {
        const amounts = groups.get(target.sheet) ?? new Map<string, number>();
        amounts.set(target.cell, (amounts.get(target.cell) ?? 0) + target.cents);
        groups.set(target.sheet, amounts);
      }
      mapped += line.cents;
    } catch (reason) {
      problems.set(line.code, reason instanceof Error ? reason.message : "Invalid allocation.");
    }
  }

  function changeTargets(code: string, targets: OwnerTarget[]) {
    setSelected(null);
    setMapping(previous => ({ ...previous, [code]: targets }));
    setConfirmed(false);
    setError("");
  }

  async function load(file: File) {
    setLoading(true);
    setError("");
    setConfirmed(false);
    setWorkbook(null);
    setMapping({});
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > 20 * 1024 * 1024) {
        throw new Error("Choose a plain XLSX under 20 MB.");
      }
      const buffer = await file.arrayBuffer();
      const fingerprint = await templateFileFingerprint(buffer);
      setWorkbook(readWorkbook(new Uint8Array(buffer), file.name, fingerprint));
      if (selected?.file_sha256 === fingerprint) {
        setMapping(readOwnerMapping(selected.owner_mapping, fingerprint, lines.map(line => line.code)));
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to read workbook.");
    } finally {
      setLoading(false);
    }
  }

  async function loadMapping(file: File) {
    if (!workbook) return;
    setLoadingMapping(true);
    setConfirmed(false);
    setError("");
    try {
      if (file.size > 512 * 1024) throw new Error("Choose a mapping file under 512 KB.");
      const raw: unknown = JSON.parse(await file.text());
      setMapping(readOwnerMapping(raw, workbook.sha256, lines.map(line => line.code)));
      setSelected(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to read mapping.");
    } finally {
      setLoadingMapping(false);
    }
  }

  const reconciled = !loadingMapping && !!workbook && !problems.size && mapped === total &&
    (!selected || selected.file_sha256 === workbook.sha256);

  function chooseVersion(version: ProposalTemplateVersion | null) {
    setSelected(version);
    setConfirmed(false);
    setError("");
    setMapping({});
    if (!version || !workbook || version.file_sha256 !== workbook.sha256) return;
    try {
      setMapping(readOwnerMapping(version.owner_mapping, workbook.sha256, lines.map(line => line.code)));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to read the reviewed mapping.");
    }
  }
  function prepareMapping() {
    if (!workbook || !reconciled || !confirmed) throw new Error("Review and reconcile the workbook mapping first.");
    populateWorkbook(workbook, groups);
    return { version: 1, workbookSha256: workbook.sha256, mapping: Object.fromEntries(Object.entries(mapping)) };
  }

  function saveMapping() {
    if (!workbook || !reconciled || !confirmed) return;
    try {
      const file = prepareMapping();
      download(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }), "owner-mapping-v1.json");
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to validate mapped cells.");
    }
  }

  function exportFile() {
    if (!workbook || !approved || !reconciled || !confirmed) return;
    try {
      const zip = populateWorkbook(workbook, groups);
      download(
        new Blob([new Uint8Array(zip)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
        workbook.name.replace(/\.xlsx$/i, "") + "-reviewed.xlsx",
      );
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Export failed.");
    }
  }

  return (
    <section className="space-y-4 rounded-xl border bg-card p-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {[{ label: "Frozen sell", amount: total }, { label: "Mapped", amount: mapped }, { label: "Unmapped", amount: total - mapped }]
          .map(metric => (
            <div key={metric.label} className="rounded-lg bg-muted/30 p-3">
              <p className="text-xs text-muted-foreground">{metric.label}</p>
              <p className="text-lg font-semibold tabular-nums">{cash(metric.amount)}</p>
            </div>
          ))}
      </div>
      <label className="block text-sm font-medium">
        Original owner XLSX
        <input type="file" accept=".xlsx" disabled={loading || loadingMapping} className="mt-1 block text-sm"
          onChange={event => { const file = event.target.files?.[0]; if (file) void load(file); }} />
      </label>
      {loading && <p role="status" className="text-sm">Reading workbook…</p>}
      {workbook && (
        <>
          <p className="text-xs text-muted-foreground">Excel recalculates the retained formulas on open. Verify the workbook total, clarifications and alternates before sending.</p>
          <label className="block text-sm">
            Load saved mapping
            <input type="file" accept=".json" disabled={loadingMapping} className="ml-2 text-xs"
              onChange={event => {
                const file = event.target.files?.[0];
                if (file) void loadMapping(file);
                event.target.value = "";
              }} />
          </label>
          <input aria-label="Find scope code" className="w-full rounded border bg-background p-2 text-sm"
            placeholder="Find scope code or description" value={search} onChange={event => setSearch(event.target.value)} />
          <div className="max-h-[55vh] space-y-3 overflow-auto">
            {lines.filter(line => (line.code + " " + line.label).toLowerCase().includes(search.toLowerCase())).map(line => {
              const targets = targetsFor(line.code);
              return (
                <fieldset key={line.code} data-scope-code={line.code} className="space-y-2 rounded-md border p-3 text-sm">
                  <legend className="px-1 font-medium">{line.code} {line.label} · {cash(line.cents)}</legend>
                  {targets.map((target, index) => {
                    const edit = (patch: Partial<OwnerTarget>) => changeTargets(
                      line.code, targets.map((entry, entryIndex) => entryIndex === index ? { ...entry, ...patch } : entry),
                    );
                    return (
                      <div key={index} className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_6rem_auto]">
                        <label>Worksheet
                          <select aria-label={line.code + " worksheet " + (index + 1)}
                            className="mt-1 block w-full rounded border bg-background p-2" value={target.sheet}
                            onChange={event => edit({ sheet: event.target.value })}>
                            <option value="">Choose</option>
                            {sheets.map(sheet => <option key={sheet}>{sheet}</option>)}
                          </select>
                        </label>
                        <label>Cell
                          <input aria-label={line.code + " cell " + (index + 1)}
                            className="mt-1 block w-full rounded border bg-background p-2" placeholder="D12"
                            value={target.cell} onChange={event => edit({ cell: event.target.value.toUpperCase().trim() })} />
                        </label>
                        <label>Share (%)
                          <input type="number" min="0.01" max="100" step="0.01" required
                            aria-label={line.code + " share " + (index + 1)}
                            className="mt-1 block w-full rounded border bg-background p-2"
                            value={target.basisPoints ? target.basisPoints / 100 : ""}
                            onChange={event => edit({
                              basisPoints: event.target.validity.valid ? Math.round(event.target.valueAsNumber * 100) : 0,
                            })} />
                        </label>
                        {targets.length > 1 && <button type="button" className="rounded border px-2 py-2"
                          aria-label={line.code + " remove target " + (index + 1)}
                          onClick={() => changeTargets(line.code, targets.filter((_, targetIndex) => targetIndex !== index))}>
                          Remove
                        </button>}
                      </div>
                    );
                  })}
                  <button type="button" className="text-sm font-medium text-primary"
                    onClick={() => changeTargets(line.code, [...targets, { ...defaultTarget, basisPoints: 0 }])}>
                    Add split target
                  </button>
                  {problems.get(line.code) && <p className="text-xs text-muted-foreground">{problems.get(line.code)}</p>}
                </fieldset>
              );
            })}
          </div>
          <p className="text-sm">{problems.size} scope allocations need review. Amounts mapped to the same owner cell across different scope lines are summed.</p>
          <label className="flex gap-2 text-sm">
            <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
            I reviewed the allocations, target cells and original owner workbook.
          </label>
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={!reconciled || !confirmed} onClick={saveMapping}
              className="rounded border px-3 py-2 text-sm disabled:opacity-50">Save reviewed mapping</button>
            <button type="button" disabled={!approved || !reconciled || !confirmed} onClick={exportFile}
              className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">
              Export populated owner XLSX
            </button>
          </div>
        </>
      )}
      {reviewer && <TemplateVersions
        opportunityId={opportunityId} draftId={draftId} kind="owner" versions={versions}
        selected={selected} selectVersion={chooseVersion} fingerprint={workbook?.sha256 ?? null}
        verified={reconciled && confirmed} prepare={prepareMapping}
      />}
      {!approved && <p className="text-xs text-muted-foreground">Workbook export requires an approved or submitted proposal.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}
