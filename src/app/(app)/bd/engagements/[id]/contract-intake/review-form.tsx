"use client";
import { useState } from "react";
import { FileUp, FileText, CheckCircle2, AlertCircle } from "lucide-react";
import { ActionForm } from "../../../_components/action-form";
import { SERVICE_LABELS, type ServiceCode } from "@/lib/service-engagements";
import { parseRapidContract, parseReviewedSov, sumSov, type ContractDocument, type ContractReview } from "@/lib/rapid-contract-intake";
import { feeInputCents } from "@/lib/service-fees";
import { formatCurrency } from "@/lib/format";
import { readContractDocuments, saveContractIntake } from "./actions";

const control = "mt-1.5 block w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-sky-500";
const scopeExhibits: Record<ServiceCode, string[]> = { commercial: ["B"], feasibility: ["A"], sourcing: ["B", "Y"], engineering: ["B", "S"], permitting: ["C-1", "C-2", "Z"], production: ["S"], oversight: ["B"], reporting: ["S"], construction: ["B", "S"] };

async function readPdf(file: File): Promise<ContractDocument> {
  if (!file.name.toLowerCase().endsWith(".pdf") || file.size > 50 * 1024 * 1024) throw Error("Select a readable PDF of up to 50 MB per file.");
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  const sha256 = Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, "0")).join("");
  const pdfModulePath = "/pdf.min.mjs";
  const pdfjs: typeof import("pdfjs-dist") = await import(/* webpackIgnore: true */ pdfModulePath);
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const document = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;
  try {
    if (document.numPages > 500) throw Error("Review PDF packets of up to 500 pages at a time.");
    const pages: string[] = [];
    for (let n = 1; n <= document.numPages; n++) {
      const page = await document.getPage(n), content = await page.getTextContent();
      const rows = new Map<number, { x: number; text: string }[]>();
      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const y = Math.round(item.transform[5]);
        rows.set(y, [...(rows.get(y) ?? []), { x: item.transform[4], text: item.str }]);
      }
      pages.push(Array.from(rows.entries()).sort((a, b) => b[0] - a[0]).map(([, cells]) => cells.sort((a, b) => a.x - b.x).map(c => c.text).join("  ")).join("\n"));
      page.cleanup();
    }
    if (pages.join("").replace(/\s/g, "").length < 200) throw Error("No readable text layer. Use an accessible text PDF or enter reviewed terms and SOV manually.");
    return { name: file.name, sha256, pages };
  } finally { await document.destroy(); }
}

export function ContractReviewForm({ engagementId, services, projectId, canCreateScope, hasBilling, documents, documentError }: {
  engagementId: string; services: ServiceCode[]; projectId: string | null; canCreateScope: boolean; hasBilling: boolean;
  documents: {id:string;file_name:string;size_bytes:number|null}[]; documentError:boolean;
}) {
  const [review, setReview] = useState<ContractReview | null>(null), [reading, setReading] = useState(false), [error, setError] = useState("");
  const [price, setPrice] = useState(""), [terms, setTerms] = useState(""), [retainage, setRetainage] = useState(""), [sov, setSov] = useState("");
  const [scope, setScope] = useState<Record<string, string>>({});
  const [release,setRelease]=useState("");
  const [selected, setSelected] = useState<string[]>([]), [sourceUrl,setSourceUrl]=useState("");
  let difference: number | null = null, sovError = "", lines = 0;
  try { const rows = parseReviewedSov(sov); lines = rows.length; const amount = feeInputCents(price); if (amount != null && rows.length) difference = sumSov(rows) - amount; } catch (e) { sovError = e instanceof Error ? e.message : "Invalid SOV"; }
  function applyCandidates(parsed: ContractReview) {
    setReview(parsed);
    setPrice(parsed.price ? (parsed.price.value / 100).toFixed(2) : "");
    setTerms(parsed.paymentDays ? String(parsed.paymentDays.value) : ""); setRetainage(parsed.retainagePct ? String(parsed.retainagePct.value) : ""); setRelease(parsed.retainageRelease?.value??"");
    setSov(parsed.lines.map(line => `${line.item_number}\t${line.description}\t${(line.amount_cents / 100).toFixed(2)}`).join("\n"));
    setScope(Object.fromEntries(services.map(code => [code, parsed.sections.filter(s => scopeExhibits[code].some(exhibit => s.value.startsWith(`Exhibit ${exhibit} -`))).map(s => `${s.file}, p. ${s.page}: ${s.value}`).join("\n\n").slice(0, 3000)])));
  }
  async function extract(files: FileList | null) {
    if (!files?.length) return;
    setError(""); setReading(true);
    try {
      if (files.length > 10) throw Error("Choose up to ten source PDFs.");
      const docs: ContractDocument[] = [];
      for (const file of Array.from(files)) docs.push(await readPdf(file));
      applyCandidates(parseRapidContract(docs));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not extract contract text."); }
    finally { setReading(false); }
  }
  async function extractExisting() {
    setError("");setReading(true);
    try {
      const result=await readContractDocuments(engagementId,selected);
      if(!result.ok)throw Error(result.error);
      const docs:ContractDocument[]=[];
      for(const file of result.files){const response=await fetch(file.url);if(!response.ok)throw Error(`Could not read ${file.name}`);docs.push(await readPdf(new File([await response.blob()],file.name,{type:"application/pdf"})));}
      applyCandidates(parseRapidContract(docs));
      if(projectId)setSourceUrl(`${window.location.origin}/projects/${projectId}/documents`);
    }catch(e){setError(e instanceof Error?e.message:"Could not read project documents.");}finally{setReading(false);}
  }
  return <div className="space-y-5">
    {documentError && <p role="alert" className="text-sm text-destructive">The project document list is unavailable.</p>}
    {documents.length>0 && <fieldset className="rounded-lg border p-4 space-y-2"><legend className="px-1 font-semibold">Read existing project contract documents</legend>{documents.map(doc=><label key={doc.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selected.includes(doc.id)} disabled={reading} onChange={e=>setSelected(old=>e.target.checked?[...old,doc.id]:old.filter(id=>id!==doc.id))}/>{doc.file_name}</label>)}<button type="button" className="rounded-md border px-3 py-2 text-sm" disabled={reading||selected.length===0||selected.length>10} onClick={()=>void extractExisting()}>Extract selected project documents</button></fieldset>}

    <div className="rounded-xl border border-dashed border-sky-300 bg-sky-50/60 p-4 space-y-3 dark:border-sky-900 dark:bg-sky-950/30"><label className="flex items-center gap-2 font-semibold" htmlFor="contract-files"><FileUp className="h-5 w-5 text-sky-700 dark:text-sky-300"/>Read contract and exhibit PDFs</label><input id="contract-files" type="file" multiple accept="application/pdf,.pdf" disabled={reading} onChange={e => void extract(e.target.files)} className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:px-3 file:py-2 file:text-primary-foreground"/><p className="text-sm text-muted-foreground">PDF text is read in your browser. The review retains only selected fields, source names, document hashes and scope notes. Scans and unfamiliar layouts can be entered manually.</p>{reading && <p role="status">Reading contract pages…</p>}{error && <p role="alert" className="text-destructive">{error}</p>}</div>
    {review && <div className="rounded-xl border bg-muted/20 p-4 space-y-2 text-sm"><h3 className="flex items-center gap-2 font-semibold"><FileText className="h-4 w-4"/>Source candidates</h3>{review.sources.map(s => <p key={s.sha256}>{s.name} · {s.pages} pages</p>)}{[review.price, review.paymentDays, review.retainagePct, review.retainageRelease].map((item, index) => item && <p key={index} className="text-sm">{item.file}, p. {item.page}: {item.excerpt}</p>)}{review.warnings.length > 0 && <ul className="list-disc pl-5 text-amber-700 dark:text-amber-300">{review.warnings.map(message => <li key={message}>{message}</li>)}</ul>}</div>}
    <ActionForm action={saveContractIntake.bind(null, engagementId)} submitLabel="Retain reviewed contract intake">
      <input type="hidden" name="manifest" value={JSON.stringify(review?.sources ?? [])}/>
      <section className="space-y-4 rounded-xl border p-4 sm:p-5"><h3 className="font-semibold">Agreement details</h3><div className="grid gap-4 md:grid-cols-2 text-sm"><label>Revision<input name="revision" maxLength={50} className={control} required/></label><label>Source evidence URL<input name="source_url" type="url" maxLength={1000} className={control} required value={sourceUrl} onChange={e=>setSourceUrl(e.target.value)}/></label><label>Owner construction contract price ($)<input name="price" className={control} type="number" min="0" step=".01" value={price} onChange={e => setPrice(e.target.value)}/></label><label>Owner payment terms (days)<input name="terms" type="number" min="0" max="365" className={control} value={terms} onChange={e => setTerms(e.target.value)}/></label><label>Owner retainage (%)<input name="retainage" type="number" min="0" max="100" step=".01" className={control} value={retainage} onChange={e => setRetainage(e.target.value)}/></label><label>Retainage release milestone<select name="retainage_release" className={control} value={release} onChange={e=>setRelease(e.target.value)}><option value="">Unknown / review source</option><option value="substantial_completion">Substantial completion</option><option value="final_completion">Final completion</option><option value="cod_plus_30">30 days after COD</option><option value="cod_plus_60">60 days after COD</option></select></label></div></section>
      <section className="space-y-3 rounded-xl border p-4 sm:p-5"><h3 className="font-semibold">Schedule of values</h3><label className="block text-sm text-muted-foreground">Item, description and dollars separated by tabs<textarea name="sov" className={`${control} min-h-44 font-mono`} value={sov} onChange={e => setSov(e.target.value)} placeholder={'1.01\tEngineering services\t1000.00'}/></label>
      <p className={`flex flex-wrap items-center gap-2 rounded-lg p-3 text-sm ${difference===0?"bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200":difference!==null?"bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200":"bg-muted text-muted-foreground"}`} role="status">{difference===0?<CheckCircle2 className="h-4 w-4"/>:difference!==null?<AlertCircle className="h-4 w-4"/>:null}{lines} itemised lines {difference != null && (difference === 0 ? " · Reconciles to reviewed price" : ` · Difference from contract price: ${formatCurrency(difference / 100)}`)}</p>{sovError && <p role="alert" className="text-destructive text-sm">{sovError}</p>}</section>
      <section className="space-y-3 rounded-xl border p-4 sm:p-5"><h3 className="font-semibold">Scope requirements from the source</h3>{services.map(service => <details key={service} className="rounded border p-3"><summary className="cursor-pointer text-sm font-medium">{SERVICE_LABELS[service]} <span className="ml-2 text-xs text-muted-foreground">{scope[service]?.trim()?"Requirements entered":"Awaiting review"}</span></summary><label className="block pt-2">Reviewed requirements<textarea className={control} name={`scope_${service}`} maxLength={3000} rows={4} value={scope[service] ?? ""} onChange={e => setScope(old => ({ ...old, [service]: e.target.value }))}/></label></details>)}</section>
      <section className="space-y-4 rounded-xl border p-4 sm:p-5"><h3 className="font-semibold">Review & initialization</h3><label className="block text-sm">Review basis, assumptions and unresolved conflicts<textarea name="review_note" required maxLength={3000} className={control} rows={4}/></label>
      <fieldset className="rounded-lg border bg-muted/30 p-3 space-y-3 text-sm"><legend className="px-1 font-semibold">Apply reviewed setup</legend>
        {canCreateScope && <label className="flex gap-2"><input type="checkbox" name="create_scope"/>Create a planned package scope from the reviewed service requirements</label>}
        {projectId && !hasBilling ? <><label className="flex gap-2"><input type="checkbox" name="apply_terms"/>Initialize linked project contract terms from this applicable source</label><label className="flex gap-2"><input type="checkbox" name="apply_sov" disabled={difference !== 0 || !!sovError || !lines}/>Import reconciled SOV into the empty billing register</label></> : <p className="text-sm text-muted-foreground">Existing billing records or an unlinked project prevent automatic financial initialization. Use the project SOV review and amendment workflow.</p>}
        <p className="text-sm text-muted-foreground">Saving this review records source evidence and the selected initialization only. Award, NTP, signed fee, procurement, actual invoices and professional approvals remain gated.</p>
        <label className="flex gap-2"><input type="checkbox" name="confirm_review" required/>I reviewed the source, values and selected actions for this engagement.</label>
      </fieldset></section>
    </ActionForm>
  </div>;
}
