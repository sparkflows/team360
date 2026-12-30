import { Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { hours as fmtHours } from '../../../my-work/my-work-format';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { ProjectsService } from '../../projects.service';
import { MILESTONE_STATUS_CLASS, Milestone, MilestonesService } from '../../milestones.service';
import { WorkItem, WorkItemDependency, WorkItemsService } from '../../../work-items/work-items.service';
import * as F from '../../../my-work/my-work-format';

import { AuthService } from '../../../auth/auth.service';
type Scale = 'week' | 'month';
const ROW_H = 30, HEAD_H = 34, LABEL_W = 320;
const DAY_PX: Record<Scale, number> = { week: 26, month: 7 };

interface Bar { start: string; end: string; noStart: boolean; noDue: boolean; }
type Row =
  | { kind: 'group'; key: string; milestone: Milestone | null; count: number }
  | { kind: 'item'; item: WorkItem; bar: Bar | null; milestone: Milestone | null };

export interface Issue { severity: 'critical' | 'warning' | 'info'; title: string; detail: string; code?: string; }

/**
 * Project plan: a Gantt of work items (start → due) grouped by milestone, with milestone diamonds, dependency
 * arrows (red when the order is impossible), today and project start/end lines, plus a list of schedule issues.
 * Read-only: dates are edited on the work item, links on the Milestones tab.
 */
@Component({
  selector: 'app-project-plan',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './plan-gantt.component.html'
})
export class PlanGanttComponent {
  readonly auth = inject(AuthService);
  private projects = inject(ProjectsService);
  private milestonesApi = inject(MilestonesService);
  private workItems = inject(WorkItemsService);
  readonly F = F;
  readonly STATUS_CLASS = MILESTONE_STATUS_CLASS;
  readonly ROW_H = ROW_H; readonly HEAD_H = HEAD_H; readonly LABEL_W = LABEL_W;

  project = this.projects.current;
  milestones = signal<Milestone[]>([]);
  items = signal<WorkItem[]>([]);
  deps = signal<WorkItemDependency[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);

  scale = signal<Scale>('week');
  showDone = signal(true);
  today = F.todayIso();

  dayPx = computed(() => DAY_PX[this.scale()]);
  private scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private milestoneById = computed(() => new Map(this.milestones().map(m => [m.id, m])));
  private visibleItems = computed(() => this.items().filter(i => this.showDone() || i.status !== 'Done'));

  /** Timeline window, Monday-aligned, covering project dates, items, milestones and today. */
  range = computed(() => {
    const p = this.project(), dates: string[] = [this.today, F.addDays(this.today, 14)];
    if (p?.startDate) dates.push(p.startDate);
    if (p?.endDate) dates.push(p.endDate);
    for (const i of this.visibleItems()) { if (i.startDate) dates.push(i.startDate); if (i.dueDate) dates.push(i.dueDate); }
    for (const m of this.milestones()) dates.push(m.targetDate);
    dates.sort();
    let start = F.mondayOf(F.addDays(dates[0], -3));
    let end = F.addDays(dates[dates.length - 1], 7);
    if (F.daysBetween(start, end) > 730) end = F.addDays(start, 730);   // keep it drawable
    return { start, end, days: F.daysBetween(start, end) + 1 };
  });
  width = computed(() => this.range().days * this.dayPx());

  x(d: string) { return F.daysBetween(this.range().start, d) * this.dayPx(); }

  /** Header ticks: months on top; days (week scale) or week starts (month scale) below. */
  months = computed(() => {
    const out: { label: string; x: number; w: number }[] = [];
    const { start, end } = this.range();
    let d = start;
    while (d <= end) {
      const [y, m] = d.split('-').map(Number);
      const next = F.isoDate(new Date(y, m, 1));
      const stop = next > end ? F.addDays(end, 1) : next;
      out.push({ label: F.parseDate(d).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }), x: this.x(d), w: F.daysBetween(d, stop) * this.dayPx() });
      d = next;
    }
    return out;
  });
  ticks = computed(() => {
    const out: { label: string; x: number; weekend: boolean }[] = [];
    const { start, days } = this.range();
    for (let i = 0; i < days; i++) {
      const d = F.addDays(start, i), dow = F.parseDate(d).getDay();
      if (this.scale() === 'week') out.push({ label: String(F.parseDate(d).getDate()), x: i * this.dayPx(), weekend: dow === 0 || dow === 6 });
      else if (dow === 1) out.push({ label: String(F.parseDate(d).getDate()), x: i * this.dayPx(), weekend: false });
    }
    return out;
  });
  weekends = computed(() => this.scale() === 'week' ? this.ticks().filter(t => t.weekend) : []);

  bar(i: WorkItem): Bar | null {
    if (!i.startDate && !i.dueDate) return null;
    const start = i.startDate ?? i.dueDate!, end = i.dueDate ?? i.startDate!;
    return { start: start <= end ? start : end, end: start <= end ? end : start, noStart: !i.startDate, noDue: !i.dueDate };
  }

  /** Flat rows: one group per milestone (by target), then "No milestone"; unscheduled items are listed separately. */
  rows = computed<Row[]>(() => {
    const out: Row[] = [];
    const items = this.visibleItems().filter(i => this.bar(i));
    const byMs = new Map<string, WorkItem[]>();
    for (const i of items) byMs.set(i.milestoneId ?? '', [...(byMs.get(i.milestoneId ?? '') ?? []), i]);
    const sortItems = (l: WorkItem[]) => l.sort((a, b) => this.bar(a)!.start.localeCompare(this.bar(b)!.start) || (a.code ?? '').localeCompare(b.code ?? ''));
    for (const m of this.milestones()) {
      const list = sortItems(byMs.get(m.id) ?? []);
      out.push({ kind: 'group', key: m.id, milestone: m, count: list.length });
      for (const i of list) out.push({ kind: 'item', item: i, bar: this.bar(i), milestone: m });
    }
    const rest = sortItems(byMs.get('') ?? []);
    if (rest.length) {
      out.push({ kind: 'group', key: 'none', milestone: null, count: rest.length });
      for (const i of rest) out.push({ kind: 'item', item: i, bar: this.bar(i), milestone: null });
    }
    return out;
  });
  unscheduled = computed(() => this.visibleItems().filter(i => !this.bar(i)));
  height = computed(() => this.rows().length * ROW_H);

  /** Dependency arrows between bars shown here; red when the blocker isn't done and finishes on/after the blocked item starts. */
  arrows = computed(() => {
    const idx = new Map<string, number>();
    this.rows().forEach((r, n) => { if (r.kind === 'item') idx.set(r.item.id!, n); });
    const byId = new Map(this.items().map(i => [i.id!, i]));
    const out: { d: string; bad: boolean; title: string }[] = [];
    for (const dep of this.deps()) {
      const a = idx.get(dep.blocker.id), b = idx.get(dep.blocked.id);
      const blocker = byId.get(dep.blocker.id), blocked = byId.get(dep.blocked.id);
      if (a == null || b == null || !blocker || !blocked) continue;
      const ba = this.bar(blocker)!, bb = this.bar(blocked)!;
      const x1 = this.x(ba.end) + this.dayPx(), y1 = a * ROW_H + ROW_H / 2;
      const x2 = this.x(bb.start), y2 = b * ROW_H + ROW_H / 2;
      const mid = Math.max(x1 + 6, Math.min(x2 - 6, x1 + 12));
      const bad = blocker.status !== 'Done' && ba.end >= bb.start;
      out.push({ d: `M ${x1} ${y1} H ${mid} V ${y2} H ${x2 - 1}`, bad, title: `${blocker.code} → ${blocked.code}` });
    }
    return out;
  });

  issues = computed<Issue[]>(() => {
    const out: Issue[] = [], p = this.project(), ms = this.milestoneById();
    const open = this.items().filter(i => i.status !== 'Done');
    for (const i of open) {
      if (i.dueDate && i.dueDate < this.today) out.push({ severity: 'critical', title: `${i.code} is overdue`, detail: `${i.title} · due ${F.shortDate(i.dueDate)}`, code: i.code });
      const m = i.milestoneId ? ms.get(i.milestoneId) : null;
      if (m && m.status !== 'Reached' && i.dueDate && i.dueDate > m.targetDate)
        out.push({ severity: 'warning', title: `${i.code} is due after ${m.name}`, detail: `Due ${F.shortDate(i.dueDate)}, milestone ${F.shortDate(m.targetDate)}`, code: i.code });
      if (p?.endDate && i.dueDate && i.dueDate > p.endDate)
        out.push({ severity: 'warning', title: `${i.code} is due after the project ends`, detail: `Due ${F.shortDate(i.dueDate)}, project ends ${F.shortDate(p.endDate)}`, code: i.code });
    }
    const byId = new Map(this.items().map(i => [i.id!, i]));
    for (const dep of this.deps()) {
      const a = byId.get(dep.blocker.id), b = byId.get(dep.blocked.id);
      if (!a || !b || a.status === 'Done' || b.status === 'Done') continue;
      const ba = this.bar(a), bb = this.bar(b);
      if (ba && bb && ba.end >= bb.start)
        out.push({ severity: 'warning', title: `${b.code} starts before ${a.code} finishes`, detail: `${a.code} is due ${F.shortDate(ba.end)} but ${b.code} is planned from ${F.shortDate(bb.start)}`, code: b.code });
    }
    for (const m of this.milestones()) {
      if (p?.endDate && m.status !== 'Reached' && m.targetDate > p.endDate)
        out.push({ severity: 'warning', title: `${m.name} is after the project end date`, detail: `Target ${F.shortDate(m.targetDate)}, project ends ${F.shortDate(p.endDate)}` });
      if (m.status === 'Missed') out.push({ severity: 'critical', title: `${m.name} was missed`, detail: `Target ${F.shortDate(m.targetDate)}, not marked reached` });
    }
    const undated = open.filter(i => !i.dueDate).length;
    if (undated) out.push({ severity: 'info', title: `${undated} open ${undated === 1 ? 'item has' : 'items have'} no due date`, detail: 'They can\'t be placed on the plan or checked against milestones.' });
    const rank = { critical: 0, warning: 1, info: 2 };
    return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
  });

  kpis = computed(() => {
    const p = this.project(), items = this.items(), open = items.filter(i => i.status !== 'Done');
    let elapsed: number | null = null, daysLeft: number | null = null;
    if (p?.startDate && p?.endDate) {
      const total = Math.max(1, F.daysBetween(p.startDate, p.endDate));
      elapsed = Math.min(100, Math.max(0, Math.round(F.daysBetween(p.startDate, this.today) / total * 100)));
      daysLeft = F.daysBetween(this.today, p.endDate);
    }
    const done = items.length - open.length;
    const next = this.milestones().filter(m => m.status !== 'Reached' && m.targetDate >= this.today)[0] ?? null;
    return { elapsed, daysLeft, done, total: items.length, workPct: items.length ? Math.round(done / items.length * 100) : 0,
      scheduled: items.filter(i => this.bar(i)).length, next,
      critical: this.issues().filter(i => i.severity === 'critical').length, warnings: this.issues().filter(i => i.severity === 'warning').length };
  });

  constructor() {
    let lastId = '';
    effect(() => {
      const id = this.project()?.id ?? '';
      if (!id || id === lastId) return;
      lastId = id;
      this.load();
    });
    // Bring today into view whenever the chart (re)renders at a new scale.
    effect(() => {
      const el = this.scroller()?.nativeElement, left = this.x(this.today) - 160;
      if (el) setTimeout(() => el.scrollLeft = Math.max(0, left));
    });
  }

  async load() {
    const id = this.project()?.id;
    if (!id) return;
    try {
      const [ms, items, deps] = await Promise.all([this.milestonesApi.list(id), this.workItems.list({ projectId: id }), this.workItems.dependencies(id)]);
      this.milestones.set(ms);
      this.items.set(items);
      this.deps.set(deps);
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load the plan.'));
    } finally {
      this.loading.set(false);
    }
  }

  barClass(i: WorkItem) {
    switch (i.status) {
      case 'Done': return 'bg-emerald-400';
      case 'In Progress': return 'bg-indigo-500';
      case 'In Review': return 'bg-violet-500';
      case 'Blocked': return 'bg-red-500';
      default: return 'bg-slate-400';
    }
  }
  overdue(i: WorkItem) { return i.status !== 'Done' && !!i.dueDate && i.dueDate < this.today; }
  progress(i: WorkItem) {
    if (i.status === 'Done') return 100;
    return i.estimateHours ? Math.min(100, Math.round((i.loggedHours ?? 0) / i.estimateHours * 100)) : 0;
  }
  barTitle(i: WorkItem, b: Bar) {
    return `${i.code} ${i.title}\n${i.status} · ${i.assigneeName ?? 'Unassigned'}\n` +
      `${b.noStart ? 'No start date' : F.shortDate(b.start)} → ${b.noDue ? 'no due date' : F.shortDate(b.end)}` +
      (i.estimateHours ? `\n${fmtHours(i.loggedHours ?? 0)} of ${fmtHours(i.estimateHours)} logged${this.auth.seesAllHours() ? '' : ' by you'}` : '');
  }
  issueClass(s: Issue['severity']) {
    return s === 'critical' ? 'text-red-600' : s === 'warning' ? 'text-amber-600' : 'text-slate-400';
  }
}
