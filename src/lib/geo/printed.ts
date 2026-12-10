import type { ValidationIssue } from './dedupe';
import { SCOPES, classifyLayer, type Scope, type Unit } from './scopes';

/**
 * Quantities someone already wrote down: the text of a PDF plan set, or the rows of a
 * spreadsheet (an engineer's quantity sheet, a BOM, or AHC's own bid template with the
 * AHC Qty column filled in). Pure, so the tests read the same text the action does.
 *
 * What a plan set prints as text varies by engineer. The Kimley-Horn Sweet Spring IFP
 * set (2025-07-03) prints only its cover sheet areas as text; its basin, culvert and
 * berm summary tables are drawn as line work and carry no readable numbers. So a PDF
 * that yields almost nothing says so and points at the CAD file, rather than looking
 * like a site with no work.
 */

export type PrintedRow = {
  layerName: string;
  cadLayer: string | null;
  geometryType: string | null;
  featureCount: number;
  scope: Scope | null;
  confidence: 'high' | 'medium' | 'none';
  unit: string | null;
  quantity: number;
  isPayItem: boolean;
  issues: ValidationIssue[];
  naiveQuantity: number | null;
  features: never[];
};

export type PrintedResult = { rows: PrintedRow[]; warnings: string[] };

const SF_PER_AC = 43_560;

/** Normalizes a written unit. Returns null for units the takeoff does not carry (CY, TON). */
export function normalizeUnit(raw: string): { unit: Unit; factor: number } | null {
  const u = raw.trim().toUpperCase().replace(/\.$/, '').replace(/\s+/g, ' ');
  if (/^(LF|L\.F|LIN\.? ?FT|LINEAR FE?E?T|FT|FEET|FOOT|')$/.test(u)) return { unit: 'LF', factor: 1 };
  if (/^(AC|ACRES?|AC\.)$/.test(u)) return { unit: 'AC', factor: 1 };
  if (/^(SF|S\.F|SQ\.? ?FT|SQUARE FE?E?T)$/.test(u)) return { unit: 'SF', factor: 1 };
  if (/^(SY|S\.Y|SQ\.? ?YDS?|SQUARE YARDS?)$/.test(u)) return { unit: 'SF', factor: 9 };
  if (/^(EA|EACH|NO|QTY|UNITS?|PCS?)$/.test(u)) return { unit: 'EA', factor: 1 };
  return null;
}

/** A quantity in `have` units expressed in the scope's unit, or null if they don't convert. */
function convert(value: number, have: Unit, want: Unit): number | null {
  if (have === want) return value;
  if (have === 'SF' && want === 'AC') return value / SF_PER_AC;
  if (have === 'AC' && want === 'SF') return value * SF_PER_AC;
  return null;
}

const GEOMETRY_FOR: Record<Unit, string> = { LF: 'LineString', AC: 'Polygon', SF: 'Polygon', EA: 'Point', CY: 'Polygon' };

function rowFor(label: string, value: number, unit: Unit, where: string, scope: Scope | null): PrintedRow | null {
  if (!scope) return null;
  const q = convert(value, unit, scope.unit);
  if (q === null) return null;
  return {
    layerName: label,
    cadLayer: null,
    geometryType: GEOMETRY_FOR[unit],
    featureCount: 1,
    scope,
    confidence: 'medium',
    unit: scope.unit,
    quantity: q,
    isPayItem: scope.isPayItem,
    issues: [{ kind: 'note', featureIndex: -1, detail: where }],
    naiveQuantity: null,
    features: [],
  };
}

// ------------------------------------------------------------------ PDF text

const NUMBER = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?`;
const UNIT_WORDS = String.raw`L\.?F\.?|LIN\.? ?FT|LINEAR FE?E?T|FT|FEET|ACRES?|AC\.?|S\.?F\.?|SQ\.? ?FT|SQUARE FE?E?T|S\.?Y\.?|SQ\.? ?YDS?|EA|EACH|'`;
// "<label>: 12.96 ACRES", "<label> 3,085 LF", "<label> - 1,900'"
const PRINTED = new RegExp(String.raw`([A-Za-z][A-Za-z0-9 &/().\-]{2,60}?)\s*[:=\-]?\s*${NUMBER}\s*(${UNIT_WORDS})(?![A-Za-z])`, 'g');

const DIMENSION_WORDS =
  /\b(typ(ical)?|wide|width|depth|deep|height|high|min(imum)?|max(imum)?|o\.?c|spacing|setback|buffer|double|single|gate|radius|detail|offset|clearance|prescriptive|section|elev(ation)?|scale)\b/i;

export function quantitiesFromText(text: string): PrintedResult {
  const rows: PrintedRow[] = [];
  const unmatched: string[] = [];
  let dimensions = 0;
  let page = 0;
  for (const line of text.split('\n')) {
    const header = /^=== Page (\d+) ===$/.exec(line.trim());
    if (header) {
      page = Number(header[1]);
      continue;
    }
    for (const m of Array.from(line.matchAll(PRINTED))) {
      const label = m[1].trim().replace(/\s+/g, ' ');
      const value = Number(`${m[2].replace(/,/g, '')}${m[3] ? `.${m[3]}` : ''}`);
      const u = normalizeUnit(m[4]);
      if (!u || !(value > 0)) continue;
      // Detail-sheet dimensions are not quantities: "SITE FENCE TYPICAL 24'" is a gate
      // width, "(30' PRESCRIPTIVE" a buffer. A short length marked with ' is a dimension.
      if (DIMENSION_WORDS.test(label) || (u.unit === 'LF' && /'|FT/i.test(m[4]) && value < 100)) {
        dimensions++;
        continue;
      }
      const { scope } = classifyLayer(label, label, GEOMETRY_FOR[u.unit]);
      const row = rowFor(label, value * u.factor, u.unit, `Printed on page ${page || '?'}: "${m[0].trim()}"`, scope);
      if (row) rows.push(row);
      else unmatched.push(m[0].trim());
    }
  }

  const warnings: string[] = [];
  if (dimensions) {
    warnings.push(
      `Skipped ${dimensions} detail dimension${dimensions === 1 ? '' : 's'} (gate widths, buffers, typical sections); they are sizes, not quantities.`,
    );
  }
  if (unmatched.length) {
    const sample = unmatched.slice(0, 3).map((u) => `"${u}"`).join(', ');
    warnings.push(
      `${unmatched.length} other printed quantit${unmatched.length === 1 ? 'y does' : 'ies do'} not match a civil line (for example ${sample}).`,
    );
  }
  if (rows.filter((r) => r.isPayItem).length < 3) {
    warnings.push(
      'This plan set prints very few quantities as text; its tables and linework are drawn, not typed. Upload the CAD file (DXF) for this set to measure the rest.',
    );
  }
  return { rows: dedupeByLabel(rows), warnings };
}

// ------------------------------------------------------------------ spreadsheets

const HEADER = {
  code: /^(code|item ?(no|#|number)|bid ?code|cost ?code)$/i,
  desc: /(description|bid line item|line item|^item$|scope|work item|material)/i,
  qty: /^(ahc ?qty|qty|quantity|quantities|est\.? ?qty|amount qty|total ?qty)$/i,
  unit: /^(uom|unit|units|u\/m)$/i,
};

/**
 * Rows of a sheet -> quantities. Finds the header row by its words (Code, Description,
 * Qty, UOM), then reads each line. A code from AHC's bid template (C-13) maps straight
 * to its scope; anything else is matched by its description.
 */
export function quantitiesFromTable(sheets: { name: string; rows: (string | number | null)[][] }[]): PrintedResult {
  const rows: PrintedRow[] = [];
  const warnings: string[] = [];
  const unmatched: string[] = [];
  let anyHeader = false;

  for (const sheet of sheets) {
    const headerAt = sheet.rows.findIndex((r) => {
      const cells = r.map((c) => String(c ?? '').trim());
      return cells.some((c) => HEADER.qty.test(c)) && cells.some((c) => HEADER.desc.test(c) || HEADER.code.test(c));
    });
    if (headerAt < 0) continue;
    anyHeader = true;
    const head = sheet.rows[headerAt].map((c) => String(c ?? '').trim());
    const col = (re: RegExp) => head.findIndex((c) => re.test(c));
    // A column named Description beats one named Item, which is often just a line number.
    const named = col(/(description|bid line item|line item)/i);
    const cCode = col(HEADER.code), cDesc = named >= 0 ? named : col(HEADER.desc), cQty = col(HEADER.qty), cUnit = col(HEADER.unit);

    for (let i = headerAt + 1; i < sheet.rows.length; i++) {
      const r = sheet.rows[i];
      const qty = Number(String(r[cQty] ?? '').replace(/[, ]/g, ''));
      if (!(qty > 0)) continue;
      const code = cCode >= 0 ? String(r[cCode] ?? '').trim() : '';
      const desc = cDesc >= 0 ? String(r[cDesc] ?? '').trim() : '';
      const label = [code, desc].filter(Boolean).join(' ') || `Row ${i + 1}`;
      const where = `${sheet.name}, row ${i + 1}`;

      // AHC bid template: the code is the line.
      const byCode = code ? SCOPES.find((s) => s.bidCode === code && s.isPayItem) : undefined;
      const rawUnit = cUnit >= 0 ? String(r[cUnit] ?? '') : '';
      if (byCode && /^LS$/i.test(rawUnit.trim())) {
        unmatched.push(`${label} (lump sum, no quantity to carry)`);
        continue;
      }
      const u = normalizeUnit(rawUnit) ?? (byCode ? { unit: byCode.unit, factor: 1 } : null);
      if (!u) {
        unmatched.push(`${label} (${rawUnit || 'no unit'})`);
        continue;
      }
      const scope = byCode ?? classifyLayer(desc || code, desc || code, GEOMETRY_FOR[u.unit]).scope;
      const row = rowFor(label, qty * u.factor, u.unit, where, scope);
      if (row) {
        row.confidence = byCode ? 'high' : 'medium';
        rows.push(row);
      } else unmatched.push(label);
    }
  }

  if (!anyHeader) {
    warnings.push('No header row found. The sheet needs columns named like Description (or Code), Qty and UOM.');
  }
  if (unmatched.length) {
    warnings.push(
      `${unmatched.length} line${unmatched.length === 1 ? '' : 's'} not carried: ${unmatched.slice(0, 4).join('; ')}${unmatched.length > 4 ? '; ...' : ''}.`,
    );
  }
  return { rows: dedupeByLabel(rows), warnings };
}

/** The same printed line seen twice (a title block repeated on every sheet) counts once. */
function dedupeByLabel(rows: PrintedRow[]): PrintedRow[] {
  const seen = new Map<string, PrintedRow>();
  for (const r of rows) {
    const key = `${r.scope?.code}|${r.layerName.toLowerCase()}|${r.quantity}`;
    if (!seen.has(key)) seen.set(key, r);
  }
  return Array.from(seen.values());
}
