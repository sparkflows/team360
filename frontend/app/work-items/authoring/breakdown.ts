/** One parsed line of a rapid breakdown. */
export interface BreakdownRow { line: number; title: string; estimateHours: number | null; problem: string | null; }

const BULLET = /^\s*(?:[-*•–]|\d+[.)]|\[[ xX]?\])\s*/;
/** A trailing estimate such as "8h", "1.5 h", "(4h)" or "- 6 hrs". */
// Requires a separator before the number, so a word like "v2h" isn't read as an estimate.
const ESTIMATE = /[\s(,–-]+\(?\s*(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\s*\)?\s*$/i;

/**
 * Turns pasted text into rows: one work item per non-blank line. Leading bullets / numbering / checkboxes are
 * stripped and a trailing hour estimate becomes the estimate. Duplicates and over-long titles are flagged.
 */
export function parseBreakdown(text: string): BreakdownRow[] {
  const rows: BreakdownRow[] = [];
  const seen = new Set<string>();
  text.split(/\r?\n/).forEach((raw, i) => {
    let t = raw.replace(BULLET, '').trim();
    if (!t) return;
    let estimate: number | null = null;
    const m = ESTIMATE.exec(t);
    if (m && m.index > 0) {
      estimate = Number(m[1]);
      t = t.slice(0, m.index).trim();
    }
    let problem: string | null = null;
    if (!t) problem = 'Missing title';
    else if (t.length > 200) problem = 'Title is longer than 200 characters';
    else if (estimate != null && (estimate <= 0 || estimate > 10000)) problem = 'Estimate must be between 0 and 10,000 hours';
    else if (seen.has(t.toLowerCase())) problem = 'Duplicate of an earlier line';
    seen.add(t.toLowerCase());
    rows.push({ line: i + 1, title: t, estimateHours: estimate, problem });
  });
  return rows;
}
