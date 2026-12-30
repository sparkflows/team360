/**
 * Turning spreadsheet rows into requirements. Shares header detection and value parsing with the
 * work item import; adds acceptance criteria (split from a cell, or gathered from follow-on rows).
 * Pure functions (no Angular).
 */
import { FieldDef, Mapping, norm, parseDate, parsePriority } from '../../work-items/import/work-item-import';
import { Requirement, RequirementPriority, RequirementStatus } from '../requirements.service';

export type ReqFieldKey = 'sourceId' | 'title' | 'description' | 'project' | 'priority' | 'status' | 'source' | 'targetDate' | 'criteria';

export const REQ_FIELDS: FieldDef<ReqFieldKey>[] = [
  { key: 'title', label: 'Title', required: true, aliases: ['title', 'name', 'summary', 'requirement', 'requirementtitle', 'requirementname', 'feature', 'userstory', 'story'] },
  { key: 'description', label: 'Description', aliases: ['description', 'details', 'desc', 'scope', 'notes', 'body', 'requirementdescription'] },
  { key: 'criteria', label: 'Acceptance criteria', aliases: ['acceptancecriteria', 'criteria', 'ac', 'acceptance', 'acceptancecriterion', 'conditionsofsatisfaction', 'definitionofdone', 'dod'] },
  { key: 'project', label: 'Project', aliases: ['project', 'projectcode', 'projectname', 'projectid'] },
  { key: 'priority', label: 'Priority', aliases: ['priority', 'prio', 'severity', 'moscow'] },
  { key: 'status', label: 'Stage', aliases: ['status', 'stage', 'state'] },
  { key: 'source', label: 'Requested by', aliases: ['requestedby', 'requester', 'source', 'origin', 'stakeholder', 'customer', 'requestor', 'raisedby', 'owner'] },
  { key: 'targetDate', label: 'Target date', aliases: ['targetdate', 'target', 'duedate', 'due', 'deadline', 'needby', 'neededby', 'date'] },
  { key: 'sourceId', label: 'ID in the file', aliases: ['requirementid', 'reqid', 'id', 'key', 'ref', 'reference', 'externalid', 'specid', 'code'] }
];

export type ReqMapping = Mapping<ReqFieldKey>;

export interface ReqCtx {
  projects: { id: string; code?: string; name: string }[];
  /** Titles already in each project (lower-cased), to flag re-imports. */
  existingTitles: Map<string, Set<string>>;
  defaults: { projectId: string | null; priority: RequirementPriority; status: RequirementStatus; source: string };
}

export interface ReqDraft {
  line: number;          // first sheet row of this requirement (1-based)
  lines: number;         // how many sheet rows went into it
  sourceId: string;
  item: Requirement;
  projectLabel: string;
  errors: string[];
  warnings: string[];
  duplicate: boolean;
}

const MAX_CRITERIA = 50;

/** One criterion per line / bullet / number; a single line with semicolons splits on them. */
export function splitCriteria(cell: string): string[] {
  const text = (cell ?? '').trim();
  if (!text) return [];
  let parts = text.split(/\r?\n/);
  if (parts.length === 1) {
    // "1. a 2. b" or "• a • b" on one line
    const inline = text.split(/\s+(?=(?:\d{1,2}[.)]|[•▪◦])\s)/);
    parts = inline.length > 1 ? inline : text.includes(';') ? text.split(';') : [text];
  }
  return parts
    .map(p => p.replace(/^\s*(?:[-*•▪◦]|\d{1,2}[.)]|\(?[a-z]\)|ac\s*\d+\s*[:.)-]|\[[ xX]?\])\s*/i, '').trim())
    .filter(Boolean);
}

export function parseReqStatus(v: string): RequirementStatus | 'other' | null {
  const s = norm(v);
  if (!s) return null;
  if (['draft', 'new', 'open', 'proposed', 'todo', 'backlog', 'idea'].includes(s)) return 'Draft';
  if (['inreview', 'review', 'submitted', 'pendingreview', 'pendingapproval', 'underreview', 'inanalysis', 'analysis'].includes(s)) return 'In Review';
  return 'other';
}

export function buildReqDrafts(rows: string[][], headerRow: number, mapping: ReqMapping, ctx: ReqCtx): ReqDraft[] {
  const cell = (r: string[], k: ReqFieldKey) => { const i = mapping[k]; return i == null ? '' : (r[i] ?? '').trim(); };
  const out: { d: ReqDraft; criteria: string[] }[] = [];

  rows.forEach((r, idx) => {
    if (idx <= headerRow) return;
    if (!REQ_FIELDS.some(f => mapping[f.key] != null && cell(r, f.key))) return; // blank row
    const title = cell(r, 'title'), sid = cell(r, 'sourceId');
    const prev = out[out.length - 1];

    // follow-on row: no title, or the same ID / title as the requirement above → adds criteria (and fills blanks)
    if (prev && ((!title && !(sid && sid !== prev.d.sourceId)) || (sid && sid === prev.d.sourceId) || (!sid && title && norm(title) === norm(prev.d.item.title)))) {
      prev.criteria.push(...splitCriteria(cell(r, 'criteria')));
      const desc = cell(r, 'description');
      if (desc && !prev.d.item.description) prev.d.item.description = desc;
      else if (desc && desc !== prev.d.item.description) prev.d.item.description += '\n\n' + desc;
      prev.d.lines++;
      return;
    }

    const errors: string[] = [], warnings: string[] = [];

    const projRaw = cell(r, 'project');
    let project = ctx.projects.find(p => p.id === ctx.defaults.projectId) ?? null;
    if (projRaw) {
      const n = norm(projRaw);
      project = ctx.projects.find(p => p.id === projRaw || norm(p.code ?? '') === n || norm(p.name) === n || norm(`${p.name} (${p.code})`) === n) ?? null;
      if (!project) errors.push(`Project "${projRaw}" not found`);
    } else if (!project) errors.push('No project: choose a default project');

    if (!title) errors.push('Title is empty');
    else if (title.length > 200) errors.push(`Title is ${title.length} characters (max 200)`);

    const prioRaw = cell(r, 'priority');
    let priority: RequirementPriority | null = prioRaw ? parsePriority(prioRaw) : ctx.defaults.priority;
    if (!priority && prioRaw) {   // MoSCoW
      const m = norm(prioRaw);
      priority = m.startsWith('must') ? 'P0' : m.startsWith('should') ? 'P1' : m.startsWith('could') ? 'P2' : m.startsWith('won') ? 'P3' : null;
    }
    if (!priority) errors.push(`Priority "${prioRaw}" isn't recognised (use P0–P3, Blocker/High/Medium/Low or MoSCoW)`);

    const stRaw = cell(r, 'status');
    let status = parseReqStatus(stRaw) ?? ctx.defaults.status;
    if (status === 'other') {
      warnings.push(`Stage "${stRaw}": new requirements start as Draft or In Review, so this one is a Draft (approve it afterwards)`);
      status = 'Draft';
    }

    const source = cell(r, 'source') || ctx.defaults.source.trim();
    if (source.length > 200) errors.push('Requested by is longer than 200 characters');

    const target = parseDate(cell(r, 'targetDate'));
    if (target === undefined) errors.push(`Target date "${cell(r, 'targetDate')}" isn't a date`);

    let duplicate = false;
    if (project && title) {
      const key = title.toLowerCase();
      if (ctx.existingTitles.get(project.id)?.has(key)) { duplicate = true; warnings.push('A requirement with this title already exists in the project'); }
      if (out.some(o => o.d.item.projectId === project!.id && o.d.item.title.toLowerCase() === key)) { duplicate = true; warnings.push('Same title as an earlier requirement in the file'); }
    }

    out.push({
      criteria: splitCriteria(cell(r, 'criteria')),
      d: {
        line: idx + 1, lines: 1, sourceId: sid,
        item: { projectId: project?.id ?? '', title, description: cell(r, 'description') || null, priority: priority ?? 'P2',
                status: status as RequirementStatus, source: source || null, targetDate: target ?? null, acceptanceCriteria: [] } as Requirement,
        projectLabel: project ? `${project.name} (${project.code})` : projRaw,
        errors, warnings, duplicate
      }
    });
  });

  // criteria: de-duplicate (the server refuses repeats), then check limits
  return out.map(({ d, criteria }) => {
    const seen = new Set<string>(), list: string[] = [];
    let dups = 0;
    for (const c of criteria) { const k = c.toLowerCase(); if (seen.has(k)) dups++; else { seen.add(k); list.push(c); } }
    if (dups) d.warnings.push(`${dups} repeated acceptance criteri${dups === 1 ? 'on' : 'a'} dropped`);
    if (list.length > MAX_CRITERIA) d.errors.push(`${list.length} acceptance criteria (max ${MAX_CRITERIA})`);
    const long = list.filter(c => c.length > 500).length;
    if (long) d.errors.push(`${long} acceptance criteri${long === 1 ? 'on is' : 'a are'} over 500 characters`);
    d.item.acceptanceCriteria = list;
    return d;
  });
}
