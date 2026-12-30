import { Dataset, RDayOff, RItem, RPerson, RProject, RTime } from './reports.service';
import { hours as fmtHours } from '../../my-work/my-work-format';

/** Filters applied client-side on top of the loaded date range. */
export interface Filters { project: string; company: string; team: string; }

export const NO_TEAM = 'No team';
export const teamOf = (p: RPerson | undefined) => p ? (p.team || p.department || NO_TEAM) : NO_TEAM;

/** The dataset narrowed by the filters, plus lookups every report needs. */
export interface Ctx {
  ds: Dataset; f: Filters;
  projects: RProject[]; projectById: Map<string, RProject>;
  people: RPerson[]; personById: Map<string, RPerson>;
  /** Work items in scope (any date). */
  items: RItem[];
  /** Time entries in range and scope. */
  time: RTime[];
  weeks: string[];
  /** Working days from `from` to min(to, today). */
  elapsedWorkdays: number;
}

export function buildCtx(ds: Dataset, f: Filters): Ctx {
  const projects = ds.projects.filter(p => (!f.project || p.id === f.project) && (!f.company || (p.companyName ?? '—') === f.company));
  const pids = new Set(projects.map(p => p.id));
  const allPeople = ds.people;
  const people = allPeople.filter(p => (!f.team || teamOf(p) === f.team) && (p.status ?? '').toLowerCase() !== 'inactive');
  const inTeam = (uid: string | null) => !f.team || (!!uid && people.some(p => p.id === uid));
  const items = ds.workItems.filter(i => pids.has(i.projectId) && (!f.team || inTeam(i.assigneeId)));
  const time = ds.timeEntries.filter(t => !!t.projectId && pids.has(t.projectId) && inTeam(t.userId));
  return {
    ds, f, projects, projectById: new Map(ds.projects.map(p => [p.id, p])),
    people, personById: new Map(allPeople.map(p => [p.id, p])), items, time,
    weeks: weeksBetween(ds.from, ds.to),
    elapsedWorkdays: workdays(ds.from, ds.to < ds.today ? ds.to : ds.today)
  };
}

// ---------- date helpers ----------
export function d10(s: string | null | undefined) { return s ? s.slice(0, 10) : null; }
export function parse(iso: string) { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); }
export function iso(d: Date) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
export function addDays(s: string, n: number) { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); }
export function monday(s: string) { const d = parse(s); return addDays(s, -((d.getDay() + 6) % 7)); }
export function weeksBetween(from: string, to: string) { const out: string[] = []; for (let w = monday(from); w <= to; w = addDays(w, 7)) out.push(w); return out; }
export function workdays(from: string, to: string) { let n = 0; for (let d = from; d <= to; d = addDays(d, 1)) { const w = parse(d).getDay(); if (w !== 0 && w !== 6) n++; } return n; }
export function daysBetween(a: string, b: string) { return Math.round((parse(b).getTime() - parse(a).getTime()) / 86_400_000); }
export function inRange(ctx: Ctx, s: string | null | undefined) { const d = d10(s); return !!d && d >= ctx.ds.from && d <= ctx.ds.to; }
export function short(s: string) { return parse(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }

// ---------- number helpers ----------
export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export function median(xs: number[]) { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
export function pct(n: number, d: number) { return d ? Math.round(n / d * 100) : null; }
/** Hours as "1h 30m" ('—' for none). */
export function h(n: number | null | undefined) { return n == null ? '—' : fmtHours(n); }
export function num(n: number | null | undefined, digits = 1) { return n == null ? '—' : `${+n.toFixed(digits)}`; }
export function money(n: number | null | undefined) { return n == null ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: 0 }); }
export function p(n: number | null) { return n == null ? '—' : `${n}%`; }

// ---------- shared item metrics ----------
export interface DeliveryStats {
  completed: number; created: number; onTime: number; withDue: number; onTimePct: number | null;
  medianCycle: number | null; open: number; overdueOpen: number; wip: number;
}

export function delivery(ctx: Ctx, items = ctx.items): DeliveryStats {
  const done = items.filter(i => i.status === 'Done' && inRange(ctx, i.completedAt));
  const withDue = done.filter(i => i.dueDate);
  const onTime = withDue.filter(i => d10(i.completedAt)! <= i.dueDate!).length;
  const cycles = done.filter(i => i.createdAt).map(i => (new Date(i.completedAt!).getTime() - new Date(i.createdAt!).getTime()) / 86_400_000);
  const open = items.filter(i => i.status !== 'Done');
  return {
    completed: done.length, created: items.filter(i => inRange(ctx, i.createdAt)).length,
    onTime, withDue: withDue.length, onTimePct: pct(onTime, withDue.length), medianCycle: median(cycles),
    open: open.length, overdueOpen: open.filter(i => i.dueDate && i.dueDate < ctx.ds.today).length,
    wip: open.filter(i => i.status === 'In Progress' || i.status === 'In Review').length
  };
}

export interface AccuracyStats { n: number; within: number; withinPct: number | null; ratio: number | null; over: number; under: number; unestimated: number; }

/** Items finished in range with an estimate and logged time: how close logged was to the estimate. */
export function accuracy(ctx: Ctx, items = ctx.items): AccuracyStats {
  const done = items.filter(i => i.status === 'Done' && inRange(ctx, i.completedAt));
  const both = done.filter(i => (i.estimateHours ?? 0) > 0 && i.loggedHours > 0);
  const est = sum(both.map(i => i.estimateHours!)), logged = sum(both.map(i => i.loggedHours));
  const r = (i: RItem) => i.loggedHours / i.estimateHours!;
  return {
    n: both.length, within: both.filter(i => Math.abs(r(i) - 1) <= 0.2).length,
    withinPct: pct(both.filter(i => Math.abs(r(i) - 1) <= 0.2).length, both.length),
    ratio: est ? logged / est : null, over: both.filter(i => r(i) > 1.2).length, under: both.filter(i => r(i) < 0.8).length,
    unestimated: done.filter(i => !(i.estimateHours ?? 0)).length
  };
}

export function hoursByClass(ctx: Ctx, time: RTime[]) {
  const out = { Billable: 0, CapEx: 0, OpEx: 0, Unclassified: 0 };
  for (const t of time) out[ctx.projectById.get(t.projectId!)?.classification ?? 'Unclassified'] += t.hours;
  return out;
}

/**
 * Hours a person had available in [from, to] (default: the range so far): 8h per weekday, less holidays and closures
 * that apply to them (Global, or their region), their whole-day leave, and the hours of their part-day leave
 * (late arrival, personal break) on days that aren't already off.
 */
export function capacityOf(ctx: Ctx, person: RPerson | null, from = ctx.ds.from, to = ctx.ds.to < ctx.ds.today ? ctx.ds.to : ctx.ds.today) {
  if (to < from) return 0;
  const off = new Set(ctx.ds.daysOff.filter(d => d.date >= from && d.date <= to && appliesTo(d, person)).map(d => d.date));
  const partial = person ? (ctx.ds.partLeave ?? [])
    .filter(p => p.userId === person.id && p.date >= from && p.date <= to && !off.has(p.date))
    .reduce((s, p) => s + p.hours, 0) : 0;
  return Math.max(0, (workdays(from, to) - off.size) * ctx.ds.weeklyCapacity / 5 - partial);
}

export function appliesTo(d: RDayOff, person: RPerson | null) {
  if (d.userId) return d.userId === person?.id;
  const r = (d.region ?? 'Global').toLowerCase();
  return r === 'global' || (!!person?.region && r === person.region.trim().toLowerCase());
}

export function csv(filename: string, rows: (string | number | null | undefined)[][]) {
  const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const blob = new Blob([rows.map(r => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
