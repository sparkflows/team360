/**
 * Turning spreadsheet rows into work items: header detection, column mapping, and per-row checks
 * against the projects / requirements / users / types the app knows. Pure functions (no Angular),
 * so the import page only wires them to signals.
 */
import { WORK_ITEM_STATUSES, WorkItem, WorkItemPriority, WorkItemStatus } from '../work-items.service';

export type FieldKey = 'sourceId' | 'title' | 'description' | 'project' | 'requirement' | 'type' | 'status' | 'priority'
  | 'assignee' | 'estimate' | 'logged' | 'startDate' | 'dueDate';

export interface FieldDef<K extends string = FieldKey> { key: K; label: string; required?: boolean; aliases: string[]; }

/** Aliases are compared after lower-casing and dropping everything but letters and digits. */
export const FIELDS: FieldDef<FieldKey>[] = [
  { key: 'title', label: 'Title', required: true, aliases: ['title', 'name', 'summary', 'workitem', 'task', 'taskname', 'workitemtitle'] },
  { key: 'description', label: 'Description', aliases: ['description', 'details', 'desc', 'notes', 'body'] },
  { key: 'project', label: 'Project', aliases: ['project', 'projectcode', 'projectname', 'projectid'] },
  { key: 'requirement', label: 'Requirement', aliases: ['requirement', 'requirementcode', 'requirementid', 'req', 'reqid', 'spec', 'specid'] },
  { key: 'type', label: 'Type', aliases: ['type', 'itemtype', 'workitemtype', 'issuetype', 'kind'] },
  { key: 'status', label: 'Status', aliases: ['status', 'state', 'stage'] },
  { key: 'priority', label: 'Priority', aliases: ['priority', 'prio', 'severity'] },
  { key: 'assignee', label: 'Assignee', aliases: ['assignee', 'assignedto', 'owner', 'assigned', 'responsible'] },
  { key: 'estimate', label: 'Estimate (h)', aliases: ['estimate', 'estimateh', 'estimatehours', 'estimatedhours', 'effort', 'efforth', 'hours', 'originalestimate'] },
  { key: 'logged', label: 'Logged (h)', aliases: ['logged', 'loggedh', 'loggedhours', 'timespent', 'spent', 'actualhours', 'actual'] },
  { key: 'startDate', label: 'Start date', aliases: ['startdate', 'start', 'plannedstart', 'begin'] },
  { key: 'dueDate', label: 'Due date', aliases: ['duedate', 'due', 'enddate', 'end', 'deadline', 'targetdate'] },
  { key: 'sourceId', label: 'ID in the file', aliases: ['workitemid', 'id', 'itemid', 'key', 'issuekey', 'ref', 'reference', 'externalid'] }
];

export type Mapping<K extends string = FieldKey> = Partial<Record<K, number>>;

export const norm = (s: string) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Index of the header row: the first of the top 10 rows with a title-like cell (else the first row). */
export function findHeaderRow(rows: string[][], fields: FieldDef<string>[] = FIELDS): number {
  const titles = fields.find(f => f.key === 'title')!.aliases;
  const i = rows.slice(0, 10).findIndex(r => r.some(c => titles.includes(norm(c))));
  return i < 0 ? 0 : i;
}

/** Column per field, by header name; each column is used at most once. */
export function guessMapping<K extends string = FieldKey>(header: string[], fields: FieldDef<K>[] = FIELDS as unknown as FieldDef<K>[]): Mapping<K> {
  const m: Mapping<K> = {};
  const used = new Set<number>();
  for (const f of fields) {
    const i = header.findIndex((h, idx) => !used.has(idx) && f.aliases.includes(norm(h)));
    if (i >= 0) { m[f.key] = i; used.add(i); }
  }
  return m;
}

/** Best sheet to import: the one whose header row has a title column and the most data rows. */
export function pickSheet(sheets: { rows: string[][] }[], fields: FieldDef<string>[] = FIELDS): number {
  let best = 0, bestScore = -1;
  sheets.forEach((s, i) => {
    const h = findHeaderRow(s.rows, fields);
    const score = (guessMapping(s.rows[h] ?? [], fields)['title'] != null ? 100000 : 0) + s.rows.length - h;
    if (score > bestScore) { best = i; bestScore = score; }
  });
  return best;
}

// ---------- value parsing ----------

export interface Ctx {
  projects: { id: string; code?: string; name: string }[];
  requirements: { id?: string; code?: string; title: string; projectId: string }[];
  users: { id: string; name: string; email?: string }[];
  types: string[];
  /** Titles already in each project (lower-cased), to flag re-imports. */
  existingTitles: Map<string, Set<string>>;
  defaults: { projectId: string | null; requirementId: string | null; type: string; status: WorkItemStatus; priority: WorkItemPriority };
}

export interface Draft {
  line: number;           // row number in the sheet (1-based, as Excel shows it)
  sourceId: string;
  item: WorkItem;
  projectLabel: string;
  requirementLabel: string;
  assigneeLabel: string;
  errors: string[];       // row can't be imported
  warnings: string[];     // imported, but something was adjusted
  duplicate: boolean;
}

const UNASSIGNED = new Set(['', 'unassigned', 'none', 'nobody', 'na', 'tbd', '-']);

export function parsePriority(v: string): WorkItemPriority | null {
  const s = norm(v);
  if (!s) return null;
  const p = s.match(/^p([0-3])/);
  if (p) return ('P' + p[1]) as WorkItemPriority;
  if (['0', 'blocker', 'critical', 'highest', 'urgent'].includes(s)) return 'P0';
  if (['1', 'high', 'major'].includes(s)) return 'P1';
  if (['2', 'medium', 'normal', 'moderate'].includes(s)) return 'P2';
  if (['3', 'low', 'lowest', 'minor', 'trivial'].includes(s)) return 'P3';
  return null;
}

export function parseStatus(v: string): WorkItemStatus | null {
  const s = norm(v);
  if (!s) return null;
  const exact = WORK_ITEM_STATUSES.find(x => norm(x) === s);
  if (exact) return exact;
  if (['open', 'new', 'backlog', 'notstarted', 'pending', 'todo'].includes(s)) return 'To Do';
  if (['inprogress', 'doing', 'started', 'active', 'wip'].includes(s)) return 'In Progress';
  if (['review', 'inreview', 'codereview', 'qa', 'testing'].includes(s)) return 'In Review';
  if (['blocked', 'onhold', 'waiting'].includes(s)) return 'Blocked';
  if (['done', 'closed', 'complete', 'completed', 'resolved', 'finished'].includes(s)) return 'Done';
  return null;
}

/** Hours as a number; '' → null; undefined → not a number. Accepts "8", "8h", "1.5 hrs", "2d" (8h days). */
export function parseHours(v: string): number | null | undefined {
  const s = (v ?? '').trim().toLowerCase();
  if (!s) return null;
  const m = s.match(/^(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hour|hours|d|day|days)?$/);
  if (!m) return undefined;
  const n = parseFloat(m[1].replace(',', '.'));
  return m[2]?.startsWith('d') ? n * 8 : n;
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** yyyy-MM-dd; '' → null; undefined → not a date. Accepts ISO, Excel serial days, d/m/yyyy-style text via Date. */
export function parseDate(v: string): string | null | undefined {
  const s = (v ?? '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) {
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCMonth() === +m[2] - 1 ? ymd(d) : undefined;
  }
  if (/^\d+(\.\d+)?$/.test(s)) {           // Excel serial date (cells carry no type, only the number)
    const n = Math.floor(+s);
    if (n < 20000 || n > 80000) return undefined;    // ~1954..2119: anything else isn't a date
    return ymd(new Date(Date.UTC(1899, 11, 30) + n * 86400000));
  }
  m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);   // ambiguous: day-first when the first part > 12, else month-first
  if (m) {
    const [a, b] = [+m[1], +m[2]];
    const [mo, da] = a > 12 ? [b, a] : [a, b];
    const d = new Date(Date.UTC(+m[3], mo - 1, da));
    return d.getUTCMonth() === mo - 1 && d.getUTCDate() === da ? ymd(d) : undefined;
  }
  const t = Date.parse(s);
  if (isNaN(t)) return undefined;
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ---------- rows → drafts ----------

export function buildDrafts(rows: string[][], headerRow: number, mapping: Mapping, ctx: Ctx): Draft[] {
  const cell = (r: string[], k: FieldKey) => { const i = mapping[k]; return i == null ? '' : (r[i] ?? '').trim(); };
  const drafts: Draft[] = [];
  const seen = new Map<string, Set<string>>(); // titles earlier in this file, per project

  rows.forEach((r, idx) => {
    if (idx <= headerRow) return;
    if (!FIELDS.some(f => mapping[f.key] != null && cell(r, f.key))) return; // blank row
    const errors: string[] = [], warnings: string[] = [];

    // project: the row's own value, else the default
    const projRaw = cell(r, 'project');
    let project = ctx.projects.find(p => p.id === ctx.defaults.projectId) ?? null;
    if (projRaw) {
      const n = norm(projRaw);
      project = ctx.projects.find(p => p.id === projRaw || norm(p.code ?? '') === n || norm(p.name) === n
        || norm(`${p.name} (${p.code})`) === n) ?? null;
      if (!project) errors.push(`Project "${projRaw}" not found`);
    } else if (!project) errors.push('No project: choose a default project');

    // requirement: the row's own (code or title, in the row's project), else the default when it's in that project
    const reqRaw = cell(r, 'requirement');
    let req: Ctx['requirements'][number] | null = null;
    if (project) {
      const inProject = ctx.requirements.filter(x => x.projectId === project!.id);
      if (reqRaw) {
        const n = norm(reqRaw);
        req = inProject.find(x => x.id === reqRaw || norm(x.code ?? '') === n || norm(x.title) === n) ?? null;
        if (!req) errors.push(`Requirement "${reqRaw}" not found in ${project.code ?? project.name}`);
      } else if (ctx.defaults.requirementId) {
        req = inProject.find(x => x.id === ctx.defaults.requirementId) ?? null;
      }
    }

    const title = cell(r, 'title');
    if (!title) errors.push('Title is empty');
    else if (title.length > 200) errors.push(`Title is ${title.length} characters (max 200)`);

    const typeRaw = cell(r, 'type');
    let type = ctx.defaults.type;
    if (typeRaw) {
      const t = ctx.types.find(x => norm(x) === norm(typeRaw));
      if (t) type = t; else errors.push(`Type "${typeRaw}" isn't one of ${ctx.types.join(', ')}`);
    }

    const statusRaw = cell(r, 'status');
    const status = statusRaw ? parseStatus(statusRaw) : ctx.defaults.status;
    if (!status) errors.push(`Status "${statusRaw}" isn't recognised`);

    const prioRaw = cell(r, 'priority');
    const priority = prioRaw ? parsePriority(prioRaw) : ctx.defaults.priority;
    if (!priority) errors.push(`Priority "${prioRaw}" isn't recognised (use P0–P3 or Blocker/High/Medium/Low)`);

    const asgRaw = cell(r, 'assignee');
    let assigneeId: string | null = null, assigneeLabel = '';
    if (!UNASSIGNED.has(norm(asgRaw))) {
      const n = norm(asgRaw);
      const u = ctx.users.find(x => norm(x.name) === n || norm(x.email ?? '') === n || x.id === asgRaw);
      if (u) { assigneeId = u.id; assigneeLabel = u.name; }
      else warnings.push(`Assignee "${asgRaw}" not found: left unassigned`);
    }

    const est = parseHours(cell(r, 'estimate'));
    if (est === undefined) errors.push(`Estimate "${cell(r, 'estimate')}" isn't a number of hours`);
    const logged = parseHours(cell(r, 'logged'));
    if (logged === undefined) errors.push(`Logged "${cell(r, 'logged')}" isn't a number of hours`);
    for (const [label, h] of [['Estimate', est], ['Logged hours', logged]] as const) {
      if (typeof h === 'number' && h > 10000) errors.push(`${label} must be at most 10000 hours`);
    }

    const start = parseDate(cell(r, 'startDate'));
    if (start === undefined) errors.push(`Start date "${cell(r, 'startDate')}" isn't a date`);
    const due = parseDate(cell(r, 'dueDate'));
    if (due === undefined) errors.push(`Due date "${cell(r, 'dueDate')}" isn't a date`);
    if (start && due && start > due) errors.push('Start date is after the due date');

    let duplicate = false;
    if (project && title) {
      const key = title.toLowerCase();
      if (ctx.existingTitles.get(project.id)?.has(key)) { duplicate = true; warnings.push('A work item with this title already exists in the project'); }
      const s = seen.get(project.id) ?? new Set<string>();
      if (s.has(key)) { duplicate = true; warnings.push('Same title as an earlier row'); }
      s.add(key); seen.set(project.id, s);
    }

    drafts.push({
      line: idx + 1,
      sourceId: cell(r, 'sourceId'),
      item: {
        projectId: project?.id ?? '', requirementId: req?.id ?? null, title, description: cell(r, 'description') || null,
        type, status: status ?? undefined, priority: priority ?? undefined, assigneeId,
        estimateHours: est ?? null, loggedHours: logged ?? null, startDate: start ?? null, dueDate: due ?? null
      },
      projectLabel: project ? `${project.name} (${project.code})` : projRaw,
      requirementLabel: req ? `${req.code} · ${req.title}` : reqRaw,
      assigneeLabel,
      errors, warnings, duplicate
    });
  });
  return drafts;
}
