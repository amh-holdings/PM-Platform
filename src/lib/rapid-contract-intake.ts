import { feeInputCents } from "./service-fees";

export type ContractDocument = { name: string; sha256: string; pages: string[] };
export type ContractSource = { name: string; sha256: string; pages: number };
export type Sourced<T> = { value: T; file: string; page: number; excerpt: string };
export type ContractSovLine = { item_number: string; description: string; amount_cents: number; page: number; file: string };
export type ContractReview = {
  sources: ContractSource[];
  price: Sourced<number> | null;
  paymentDays: Sourced<number> | null;
  retainagePct: Sourced<number> | null;
  retainageRelease: Sourced<string> | null;
  sections: Sourced<string>[];
  lines: ContractSovLine[];
  warnings: string[];
};

const amountPattern = /\$\s*(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+(?:\.\d{2})?)/g;
const clean = (text: string) => text.replace(/\s+/g, " ").trim();
function cents(value: string): number | null {
  try { return feeInputCents(value.replace(/[$,\s]/g, "")); } catch { return null; }
}
function source<T>(value: T, doc: ContractDocument, index: number, excerpt: string): Sourced<T> {
  return { value, file: doc.name, page: index + 1, excerpt: clean(excerpt).slice(0, 500) };
}

/** Text-layer extraction is deliberately conservative: only explicitly labelled
 * agreement terms and itemised Exhibit E rows become candidates. Missing or
 * inconsistent values remain open for review, never implicit zeroes. */
export function parseRapidContract(documents: ContractDocument[]): ContractReview {
  const prices: Sourced<number>[] = [], terms: Sourced<number>[] = [], retainage: Sourced<number>[] = [], releases:Sourced<string>[]=[];
  const lines: ContractSovLine[] = [], sections: Sourced<string>[] = [], warnings: string[] = [];
  for (const doc of documents) {
    doc.pages.forEach((page, index) => {
      const text = clean(page);
      const price = /(?:Contract Price\.?\s*(?:As consideration|The contract price)|aggregate sum of)\s*[\s\S]{0,340}?\$\s*([\d,]+(?:\.\d{2})?)/i.exec(text);
      const tablePrice = /(?:Schedule of Values|Payment Schedule)\s+Contract Value\s*\$\s*([\d,]+(?:\.\d{2})?)/i.exec(text);
      for (const match of [price, tablePrice]) {
        const value = match ? cents(match[1]) : null;
        if (value !== null) prices.push(source(value, doc, index, match![0]));
      }
      const term = /(?:pay or cause to be paid|pay(?:ment)?[^.]{0,80}undisputed)[\s\S]{0,380}?within\s+(?:[a-z -]+?\s*\()?([0-9]{1,3})\)?\s+(?:calendar\s+)?days\s+(?:after|of|from)/i.exec(text);
      if (term && Number(term[1]) <= 365) terms.push(source(Number(term[1]), doc, index, term[0]));
      const hold = /(?:Retainage\.?\s*)?Owner shall withhold from each progress payment[\s\S]{0,150}?(?:\(([\d.]+)\s*%\)|([\d.]+)\s*%)/i.exec(text);
      if (hold && Number(hold[1] ?? hold[2]) <= 100) retainage.push(source(Number(hold[1] ?? hold[2]), doc, index, hold[0]));
      const release=/Retainage shall be paid[\s\S]{0,200}?after the (Substantial Completion|Final Completion) Date/i.exec(text);
      if(release)releases.push(source(release[1].toLowerCase().replace(/ /g,"_"),doc,index,release[0]));
      // Only first/labelled exhibit pages qualify; the exhibit index is not a scope.
      const exhibit = /^\s*(?:Exhibit\s+[A-Z-\d]+\s+(?:v\d+\s+)?)?EXHIBIT\s+(A|B|C-1|C-2|S|Y|Z)\s+(THE FACILITY|CONTRACTOR.S SCOPE OF WORK|CONTRACTOR PERMITS|OWNER PERMITS|LIST OF REQUIRED DELIVERABLES|SCHEDULE OF OWNER.FURNISHED EQUIPMENT|INTERCONNECTION AGREEMENT)/i.exec(text);
      if (exhibit && !sections.some(s => s.file === doc.name && s.value.startsWith(`Exhibit ${exhibit[1]} -`))) {
        sections.push(source(`Exhibit ${exhibit[1]} - ${exhibit[2]}: ${text.slice(exhibit[0].length, exhibit[0].length + 1800).trim()}`, doc, index, text.slice(0, 500)));
      }
      if (!/schedule of values|scheduled value|payment milestone/i.test(text) || !/\$\s*[\d,]+\.\d{2}/.test(text)) return;
      let pending: { item: string; description: string } | null = null;
      for (const raw of page.split(/\r?\n/)) {
        const row = clean(raw);
        const match = /^(\d{1,3}\.\d{2}(?:\.\d{1,3})?)\s+(.+)$/.exec(row);
        if (match) pending = { item: match[1], description: match[2] };
        else if (pending && row && !/^total\b/i.test(row)) pending.description += ` ${row}`;
        if (!pending) continue;
        const amounts = Array.from(pending.description.matchAll(amountPattern));
        if (!amounts.length) continue;
        const last = amounts[amounts.length - 1], value = cents(last[1]);
        const description = pending.description.slice(0, last.index).replace(/\s+[\d,.]+\s*%\s*$/, "").trim();
        if (value !== null && description && description.length <= 300) {
          lines.push({ item_number: pending.item, description, amount_cents: value, page: index + 1, file: doc.name });
        }
        pending = null;
      }
    });
  }
  function unique<T>(candidates: Sourced<T>[], label: string): Sourced<T> | null {
    if (new Set(candidates.map(c => c.value)).size > 1) { warnings.push(`Conflicting ${label} values. Select the correct value from the agreement.`); return null; }
    if (candidates.length === 0) warnings.push(`No explicit ${label} found. Supply it only from reviewed evidence.`);
    return candidates[0] ?? null;
  }
  const price = unique(prices, "contract price"), paymentDays = unique(terms, "owner payment terms"), retainagePct = unique(retainage, "retainage"), retainageRelease=unique(releases,"retainage release milestone");
  const byItem = new Map<string, ContractSovLine>();
  for (const line of lines) {
    const old = byItem.get(line.item_number);
    if (old && (old.amount_cents !== line.amount_cents || old.description !== line.description)) {
      warnings.push(`Conflicting SOV item ${line.item_number}; review and reconcile the source rows.`);
    } else if (!old) byItem.set(line.item_number, line);
  }
  const sov = Array.from(byItem.values());
  if (!sov.length) warnings.push("No itemised SOV extracted. Use the source table or existing SOV import.");
  if (price && sov.length && sumSov(sov) !== price.value) warnings.push("SOV lines do not reconcile to the contract price; review the source difference before importing.");
  if (!sections.length) warnings.push("No recognised scope exhibits were found. Retain the original agreement and review scope manually.");
  return { sources: documents.map(doc => ({ name: doc.name, sha256: doc.sha256, pages: doc.pages.length })), price, paymentDays, retainagePct, retainageRelease, sections, lines: sov, warnings };
}

export function sumSov(lines: { amount_cents: number }[]) {
  return lines.reduce((sum, row) => sum + row.amount_cents, 0);
}

/** Editable TSV form, deliberately preserves cents and rejects duplicate lines. */
export function parseReviewedSov(text: string): { item_number: string; description: string; amount_cents: number }[] {
  if (!text.trim()) return [];
  const lines = text.trim().split(/\r?\n/).filter(Boolean).map((row, index) => {
    const [item, description, amount, extra] = row.split("\t");
    const value = amount == null ? null : feeInputCents(amount.trim());
    if (extra != null || !item?.trim() || item.trim().length > 50 || !description?.trim() || description.trim().length > 300 || value == null) {
      throw new Error(`SOV row ${index + 1}: enter item, description and exact dollar amount separated by tabs.`);
    }
    return { item_number: item.trim(), description: description.trim(), amount_cents: value };
  });
  if (lines.length > 200 || new Set(lines.map(l => l.item_number)).size !== lines.length) throw new Error("Use up to 200 distinct SOV item numbers.");
  return text.trim() ? lines : [];
}

export type RetainedContractReview = {
  id: string; engagement_id: string; revision: string; source_url: string; source_manifest: ContractSource[];
  price_cents: number | null; owner_terms_days: number | null; retainage_pct: number | null; retainage_release_event: string|null;
  scope_notes: { service_code: string; notes: string }[];
  sov: { item_number: string; description: string; amount_cents: number }[];
  review_note: string; applied_project_id: string | null; applied_terms: boolean; applied_sov: boolean; created_scope: boolean; created_by: string; created_at: string;
};
