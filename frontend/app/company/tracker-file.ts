import type { Sheet } from '../requirements/case-import/case-file';
import { addDays, isoDate, mondayOf, parseDate as local } from '../my-work/my-work-format';
import { parseDate } from '../work-items/import/work-item-import';
import type { Health, Person, ProjectKind, Unit } from './company.service';

/**
 * Reads the company's Excel tracker: the "All Projects", "Regular Activities" and "Week of …" sheets. Pure functions.
 * Whatever can't be turned into a field (a due date like "Ongoing", document names) is kept as text, not dropped.
 */

export interface FileProject {
  name: string; kind: ProjectKind | null; region: string | null; manager: string; lead: string; reviewer: string; health: Health | null; nextStep: string | null;
  endDate: string | null; closed: boolean; description: string | null;
}
export interface FileItem { title: string; area: string; category: string; people: string[]; dueDate: string | null; status: string; notes: string[]; }
export interface FileJob { title: string; owners: string[]; backups: string[]; everyCount: number; everyUnit: Unit; guessed: boolean; lastRunOn: string | null; ok: boolean; link: string | null; notes: string[]; }

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** A date in the tracker's many styles, or null. Without a year: the one nearest to `near`. With `week`, "Tue" is that week's Tuesday. */
export function day(text: string, near: string, week?: string): string | null {
  const s = text.trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(s) || /^\d{4}-\d/.test(s) || /^\d{1,2}[/.]\d{1,2}[/.]\d{4}$/.test(s)) return parseDate(s) ?? null;
  const m = MONTHS.join('|');
  const a = s.match(new RegExp(`(?:^|[^\\d/-])(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+(${m})[a-z]*\\.?(?:[\\s,-]+(\\d{4}))?`)), b = a ? null : s.match(new RegExp(`\\b(${m})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`));
  if (a || b) {
    const d = +(a ? a[1] : b![2]), mo = MONTHS.indexOf(a ? a[2] : b![1]), y = a?.[3] ?? b?.[3], base = local(near);
    const years = y ? [+y] : [base.getFullYear() - 1, base.getFullYear(), base.getFullYear() + 1];
    const best = years.map(yy => new Date(yy, mo, d)).filter(x => x.getMonth() === mo).sort((p, q) => Math.abs(+p - +base) - Math.abs(+q - +base))[0];
    return best ? isoDate(best) : null;
  }
  const w = week ? DAYS.findIndex(x => new RegExp(`^${x}[a-z]*$`).test(s)) : -1;
  return w >= 0 ? addDays(week!, w) : null;
}

export const isWeekSheet = (s: Sheet) => /^week\s+of\b/i.test(s.name);
export const isProjectSheet = (s: Sheet) => /^all projects$/i.test(s.name.trim());
export const isJobSheet = (s: Sheet) => /^regular activities$/i.test(s.name.trim());

/** The Monday a "Week of Dec 14" sheet is about. */
export function weekOf(name: string, today: string): string | null {
  const d = day(name.replace(/^week\s+of\s*/i, ''), today);
  return d && mondayOf(d);
}

const split = (s: string) => s.split(/[,|/&\n]|\s+and\s+/i).map(x => x.trim()).filter(x => x && !/^(na|n\/a|tbd|-)$/i.test(x));
/** Addresses that carry a sign-in or a key aren't copied. */
const safe = (s: string) => !/:\/\/[^/\s]*@|(password|passwd|pwd|token|secret|key)\s*[=:]/i.test(s);
const clean = (s: string | undefined) => (s ?? '').replace(/\r/g, '').trim();

// ---------- "Week of …" ----------

export function readWeek(sheet: Sheet, week: string): FileItem[] {
  const out: FileItem[] = [];
  let area = '', category = '', last: FileItem | null = null;
  for (const r of sheet.rows) {
    const c = Array.from({ length: 9 }, (_, i) => clean(r[i]));
    if (/^title$/i.test(c[2])) { if (c[0]) area = tidy(c[0]); category = ''; last = null; continue; }
    if (!area) continue;
    if (c[1]) { category = c[1].replace(/\s+/g, ' '); last = null; }
    const docs = c.slice(6).filter(x => x && safe(x));
    // A row with only documents continues the one above; a heading alone isn't an item.
    if (!c[2] && !c[3] && !c[4] && !c[5]) { if (last && docs.length) last.notes.push('Documents: ' + docs.join('; ')); if (!c[1] || !docs.length) continue; }
    if (last && !c[1] && !c[2]) {   // only names, a date or a status: more about the item above
      last.people = [...new Set([...last.people, ...split(c[3])])];
      const more = [c[4], c[5]].filter(Boolean).join(' · ');
      if (more) last.notes.push(more);
      if (docs.length) last.notes.push('Documents: ' + docs.join('; '));
      continue;
    }
    let title = c[2].replace(/\s+/g, ' ');
    if (!title) title = category;
    else if (/^overall/i.test(title)) {   // means nothing on its own
      const about = category && norm(category) !== norm(title) ? category : area.split(': ')[1];
      if (about) title = `${about}: ${title}`;
    }
    if (!title) continue;
    const notes: string[] = [], s = readStatus(c[5]);
    if (category && norm(title) !== norm(category)) notes.push(category);
    if (title.length > 250) { notes.push(title); title = title.slice(0, 247) + '…'; }
    let status = s.status;
    if (s.note) notes.push('Status: ' + s.note);
    const due = day(c[4], week, week);
    if (/^(done|completed?)\b/i.test(c[4])) status = 'Done';
    else if (c[4] && !due) notes.push('ETA: ' + c[4]);
    if (docs.length) notes.push('Documents: ' + docs.join('; '));
    last = { title, area, category, people: split(c[3]), dueDate: due, status, notes };
    out.push(last);
  }
  return out;
}

/** "ENGINEERING : OPTUM RELEASE" → "Engineering: Optum release". */
function tidy(s: string) {
  const t = s.replace(/\s+/g, ' ').replace(/\s*[:\-–]\s+/g, ': ').trim();
  if (t !== t.toUpperCase()) return t;
  return t.split(' ').map((w, i) => /^(QA|UX|OPS|UI|FIRE-UI|AI|HR|IT)\b/.test(w) ? w : i ? w.toLowerCase() : w[0] + w.slice(1).toLowerCase()).join(' ').replace(/: ([a-z])/g, (_, x) => ': ' + x.toUpperCase());
}

function readStatus(v: string): { status: string; note: string | null } {
  const s = v.toLowerCase();
  if (!s) return { status: 'To Do', note: null };
  if (/^(done|completed?|merged|closed|finished)\W*$/.test(s)) return { status: 'Done', note: null };
  if (/^in[ -]?progress\W*$/.test(s)) return { status: 'In Progress', note: null };
  if (/^(qa|(in |under )?review|testing)\b/.test(s)) return { status: 'In Review', note: v };
  if (/^(blocked|on hold|waiting)\b/.test(s)) return { status: 'Blocked', note: v };
  if (/^(to ?do|not started|pending|open)\W*$/.test(s)) return { status: 'To Do', note: null };
  return { status: 'In Progress', note: v };   // someone wrote about it, so it was started
}

/** The app's area for one in the file: same name, else same first word ("Engineering: UX" → Engineering). Null: make a new one. */
export function guessArea(name: string, areas: string[]): string | null {
  const n = name.toLowerCase();
  if (/\bops\b/.test(n)) { const o = areas.find(a => /^op(eration)?s\b/i.test(a)); if (o) return o; }
  if (/^automation\b/.test(n)) { const q = areas.find(a => /^qa\b/i.test(a)); if (q) return q; }
  return areas.find(a => a.toLowerCase() === n) ?? areas.find(a => first(a) === first(name)) ?? null;
}
const first = (s: string) => s.toLowerCase().split(/[^a-z]+/)[0];
export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The project a plan category is about: same name, or the only one whose name starts the same way ("Spotline" → "Spotline AURA"). */
export function matchProject(category: string, names: string[]): string | null {
  const c = norm(category);
  if (c.length < 3) return null;
  const same = names.find(n => norm(n) === c);
  if (same) return same;
  const like = names.filter(n => norm(n).startsWith(c));
  return c.length >= 5 && like.length === 1 ? like[0] : null;
}

// ---------- "All Projects" ----------

export function readProjects(sheet: Sheet, today: string): FileProject[] {
  const h = sheet.rows.findIndex(r => /^project$/i.test(clean(r[0])) && r.some(c => /^status$/i.test(clean(c))));
  if (h < 0) return [];
  const header = sheet.rows[h].map(clean), col = (re: RegExp) => header.findIndex(x => re.test(x));
  const at = { region: col(/^region$/i), manager: col(/manager/i), lead: col(/^lead$/i), reviewer: col(/^reviewer$/i), team: col(/^team$/i), eta: col(/^eta$/i), status: col(/^status$/i), next: col(/^next/i), end: col(/^end/i) };
  const out: FileProject[] = [];
  let kind: ProjectKind | null = null;
  for (const r of sheet.rows.slice(h + 1)) {
    const v = (i: number) => i < 0 ? '' : clean(r[i]);
    const name = v(0).replace(/\s+/g, ' ');
    if (!name) {   // text continued below its project
      const more = v(at.next), p = out[out.length - 1];
      if (more && p) p.nextStep = [p.nextStep, more].filter(Boolean).join('\n');
      continue;
    }
    if (r.slice(1).every(c => !clean(c)) && /poc|customer|internal|project/i.test(name)) { kind = /poc/i.test(name) ? 'POC' : /customer/i.test(name) ? 'Customer' : 'Internal'; continue; }
    const eta = v(at.eta), end = v(at.end), endDate = day(end, today) ?? day(eta, today), notes: string[] = [];
    if (v(at.team)) notes.push('Team: ' + split(v(at.team)).join(', '));
    if (eta) notes.push('ETA: ' + eta);
    if (end && !endDate) notes.push('End date: ' + end);
    const st = v(at.status).toLowerCase();
    const health = /^green/.test(st) ? 'Green' : /^(yellow|amber|orange)/.test(st) ? 'Yellow' : /^red/.test(st) ? 'Red' : null;
    if (st && !health) notes.push('Status: ' + v(at.status));
    out.push({ name: name.slice(0, 200), kind, region: v(at.region) || null, manager: v(at.manager), lead: v(at.lead), reviewer: v(at.reviewer), health, nextStep: v(at.next) || null,
      endDate, closed: /^(completed?|done|closed)\b/i.test(eta), description: notes.join('\n') || null });
  }
  return out;
}

// ---------- "Regular Activities" ----------

export function readJobs(sheet: Sheet, today: string): FileJob[] {
  const h = sheet.rows.findIndex(r => r.some(c => /^frequency$/i.test(clean(c))));
  if (h < 0) return [];
  const header = sheet.rows[h].map(clean), col = (re: RegExp) => header.findIndex(x => re.test(x));
  const at = { title: col(/^title$/i), owner: col(/^owner$/i), team: col(/^team$/i), every: col(/^frequency$/i), last: col(/^last/i), ok: col(/^success/i) };
  const links = header.map((x, i) => /link/i.test(x) ? i : -1).filter(i => i >= 0);
  return sheet.rows.slice(h + 1).filter(r => clean(r[at.title])).map(r => {
    const v = (i: number) => i < 0 ? '' : clean(r[i]);
    const [n, unit, sure] = frequency(v(at.every)), owners = split(v(at.owner)), team = split(v(at.team)), last = v(at.last), notes: string[] = [];
    let ran = day(last, today);
    if (ran && ran > today) ran = null;
    if (last && !ran) notes.push('Last run: ' + last);
    if (!sure && v(at.every)) notes.push('Frequency: ' + v(at.every));
    const all = [...new Set(links.map(v))].filter(x => x && safe(x)), url = all.find(x => /^https?:\/\/\S+$/i.test(x)) ?? null, docs = all.filter(x => x !== url);
    if (docs.length) notes.push(docs.join('\n'));
    const rest = [...owners.slice(1), ...team];
    if (rest.length > 1) notes.push('Also: ' + rest.slice(1).join(', '));
    return { title: v(at.title).replace(/\s+/g, ' ').slice(0, 200), owners, backups: rest, everyCount: n, everyUnit: unit, guessed: !sure, lastRunOn: ran, ok: !/^n/i.test(v(at.ok)), link: url, notes };
  });
}

function frequency(text: string): [number, Unit, boolean] {
  const s = text.toLowerCase().trim();
  if (/^bi-?\s?weekly|fortnight/.test(s)) return [2, 'week', true];
  const m = s.match(/^every\s+(?:(\d+)\s+)?(day|week|month)s?$/);
  if (m) return [+(m[1] ?? 1), m[2] as Unit, true];
  if (/^dai?ly$/.test(s)) return [1, 'day', true];
  if (/^weekly$/.test(s)) return [1, 'week', true];
  if (/^monthly$/.test(s)) return [1, 'month', true];
  if (/^quarterly$/.test(s)) return [3, 'month', true];
  return [1, /month/.test(s) ? 'month' : /da(il)?y/.test(s) ? 'day' : 'week', false];
}

// ---------- people ----------

/** Name in the file → user: the full name, or a first name only one person has. Undefined: nobody, or more than one. */
export function matchPerson(name: string, people: Person[]): Person | undefined {
  const n = norm(name);
  if (!n) return undefined;
  const same = people.filter(p => norm(p.name) === n);
  if (same.length) return same.length === 1 ? same[0] : undefined;
  const firsts = people.filter(p => norm(p.name.split(/\s+/)[0]) === n);
  if (firsts.length === 1) return firsts[0];
  // "Chirayu P" → "Chirayu Patel"
  const [f, l] = name.trim().split(/\s+/);
  const initial = l?.length <= 2 ? people.filter(p => { const w = p.name.split(/\s+/); return norm(w[0]) === norm(f) && w.length > 1 && norm(w[w.length - 1]).startsWith(norm(l)); }) : [];
  return initial.length === 1 ? initial[0] : undefined;
}
export const names = split;
