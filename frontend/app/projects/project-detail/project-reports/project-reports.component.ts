import { Component, computed, effect, inject, signal } from '@angular/core';
import { hours as fmtHours } from '../../../my-work/my-work-format';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { ProjectsService } from '../../projects.service';
import { Milestone, MilestonesService, MILESTONE_STATUS_CLASS } from '../../milestones.service';
import { Dataset, ReportsService } from '../../../organization/reports/reports.service';
import { addDays, csv, weeksBetween } from '../../../organization/reports/report-model';
import { ChartSeries, WeekChartComponent } from './week-chart.component';
import * as F from '../../../my-work/my-work-format';
import { AuthService } from '../../../auth/auth.service';

/** Validated categorical pair (indigo, emerald) plus a neutral for references/forecasts. */
const C1 = '#4f46e5', C2 = '#10b981', NEUTRAL = '#64748b';
const MAX_DAYS = 400;

/**
 * Project reports, computed client-side from the org reports dataset (same numbers as /reports) filtered to this
 * project: burn-up, throughput, hours, budget burn with a run-rate forecast, estimation accuracy, contributors,
 * requirements and milestones. Range: project start (or first item) to today, at most 400 days.
 */
@Component({
  selector: 'app-project-reports',
  standalone: true,
  imports: [CommonModule, RouterModule, WeekChartComponent],
  templateUrl: './project-reports.component.html'
})
export class ProjectReportsComponent {
  readonly auth = inject(AuthService);
  private projects = inject(ProjectsService);
  private reports = inject(ReportsService);
  private milestonesApi = inject(MilestonesService);
  readonly F = F;
  readonly MS_CLASS = MILESTONE_STATUS_CLASS;

  project = this.projects.current;
  ds = signal<Dataset | null>(null);
  milestones = signal<Milestone[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  today = F.todayIso();

  private pid = computed(() => this.project()?.id ?? '');
  items = computed(() => (this.ds()?.workItems ?? []).filter(i => i.projectId === this.pid()));
  time = computed(() => (this.ds()?.timeEntries ?? []).filter(t => t.projectId === this.pid()));
  expenses = computed(() => (this.ds()?.expenses ?? []).filter(e => e.projectId === this.pid()).sort((a, b) => a.date.localeCompare(b.date)));
  requirements = computed(() => (this.ds()?.requirements ?? []).filter(r => r.projectId === this.pid()));
  range = computed(() => this.ds() ? { from: this.ds()!.from, to: this.ds()!.to } : null);
  weeks = computed(() => this.range() ? weeksBetween(this.range()!.from, this.range()!.to) : []);
  labels = computed(() => this.weeks().map(w => F.parseDate(w).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })));
  private weekOf = (d: string) => { const ws = this.weeks(); let i = ws.length - 1; while (i > 0 && ws[i] > d) i--; return i; };

  /** Cumulative scope (items created) vs done, per week. Items created before the range count from week 0. */
  burnup = computed<ChartSeries[]>(() => {
    const n = this.weeks().length, created = Array(n).fill(0), done = Array(n).fill(0);
    for (const i of this.items()) {
      created[i.createdAt ? this.weekOf(i.createdAt.slice(0, 10)) : 0]++;
      if (i.status === 'Done' && i.completedAt) done[this.weekOf(i.completedAt.slice(0, 10))]++;
    }
    return [{ name: 'Scope (items)', values: cumulative(created), color: C1, kind: 'line' },
            { name: 'Done', values: cumulative(done), color: C2, kind: 'line' }];
  });
  throughput = computed(() => {
    const n = this.weeks().length, done = Array(n).fill(0);
    for (const i of this.items()) if (i.status === 'Done' && i.completedAt) done[this.weekOf(i.completedAt.slice(0, 10))]++;
    return done as number[];
  });
  hoursWeekly = computed(() => {
    const n = this.weeks().length, h = Array(n).fill(0);
    for (const t of this.time()) h[this.weekOf(t.date)] += t.hours;
    return h.map(v => +v.toFixed(2)) as number[];
  });

  /** Cumulative spend; forecast continues at the average weekly burn of the last 8 weeks up to the project end. */
  budget = computed(() => {
    const p = this.project(), ws = this.weeks();
    if (!ws.length) return null;
    const weekly = Array(ws.length).fill(0);
    let before = 0;
    for (const e of this.expenses()) { if (e.date < ws[0]) before += e.amount; else weekly[this.weekOf(e.date)] += e.amount; }
    const cum = cumulative(weekly).map(v => v + before);
    const spent = cum[cum.length - 1] ?? 0;
    const recent = weekly.slice(-8), rate = recent.reduce((s, v) => s + v, 0) / Math.max(1, recent.length);
    let labels = this.labels(), actual: (number | null)[] = [...cum], forecast: (number | null)[] = cum.map((_, i) => i === cum.length - 1 ? spent : null);
    let atEnd: number | null = null;
    if (p?.endDate && p.endDate > this.today) {
      const extra = weeksBetween(addDays(ws[ws.length - 1], 7), p.endDate);
      labels = [...labels, ...extra.map(w => F.parseDate(w).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))];
      actual = [...actual, ...extra.map(() => null)];
      forecast = [...forecast, ...extra.map((_, i) => spent + rate * (i + 1))];
      atEnd = spent + rate * extra.length;
    }
    const series: ChartSeries[] = [{ name: 'Spent', values: actual, color: C1, kind: 'line' }];
    if (atEnd != null && rate > 0) series.push({ name: 'Forecast at current burn', values: forecast, color: NEUTRAL, kind: 'line', dashed: true });
    return { labels, series, spent, rate, atEnd, budget: p?.budget ?? null,
      reference: p?.budget ? { value: p.budget, label: 'Budget ' + money(p.budget) } : null };
  });

  kpis = computed(() => {
    const items = this.items(), done = items.filter(i => i.status === 'Done'), open = items.length - done.length;
    const tp = this.throughput(), last4 = tp.slice(-4), avg = last4.reduce((s, v) => s + v, 0) / Math.max(1, last4.length);
    const weeksLeft = avg > 0 ? Math.ceil(open / avg) : null;
    const forecastDone = weeksLeft != null ? addDays(F.mondayOf(this.today), weeksLeft * 7 - 3) : null;
    const hours = this.time().reduce((s, t) => s + t.hours, 0);
    const remaining = items.filter(i => i.status !== 'Done' && i.estimateHours != null).reduce((s, i) => s + Math.max(0, i.estimateHours! - i.loggedHours), 0);
    return { total: items.length, done: done.length, open, pct: items.length ? Math.round(done.length / items.length * 100) : 0,
      avg: +avg.toFixed(1), forecastDone, late: !!(forecastDone && this.project()?.endDate && forecastDone > this.project()!.endDate!),
      hours: +hours.toFixed(1), remaining: +remaining.toFixed(1) };
  });

  /** Done items with an estimate: logged vs estimated. */
  accuracy = computed(() => {
    const rows = this.items().filter(i => i.status === 'Done' && i.estimateHours).map(i => ({ item: i, ratio: i.loggedHours / i.estimateHours! }));
    const est = rows.reduce((s, r) => s + r.item.estimateHours!, 0), logged = rows.reduce((s, r) => s + r.item.loggedHours, 0);
    return { n: rows.length, est, logged, ratio: est ? logged / est : null,
      over: rows.filter(r => r.ratio > 1.2).length, under: rows.filter(r => r.ratio < 0.8).length, within: rows.filter(r => r.ratio >= 0.8 && r.ratio <= 1.2).length,
      worst: [...rows].sort((a, b) => b.ratio - a.ratio).slice(0, 5) };
  });
  contributors = computed(() => {
    const names = new Map((this.ds()?.people ?? []).map(p => [p.id, p.name]));
    const m = new Map<string, number>();
    for (const t of this.time()) m.set(t.userId ?? '?', (m.get(t.userId ?? '?') ?? 0) + t.hours);
    const total = [...m.values()].reduce((s, v) => s + v, 0);
    const max = Math.max(1, ...m.values());
    return [...m].map(([id, h]) => ({ name: names.get(id) ?? 'Unknown', hours: +h.toFixed(1), pct: total ? Math.round(h / total * 100) : 0, bar: h / max * 100 }))
      .sort((a, b) => b.hours - a.hours);
  });
  /** Hours by activity, under their categories, largest first. Null when no time names one. */
  activities = computed(() => {
    const time = this.time();
    if (!time.some(t => t.activity)) return null;
    const m = new Map<string, Map<string, number>>();
    for (const t of time) {
      const c = t.activity ? t.activityCategory ?? 'Other' : '', a = m.get(c) ?? new Map<string, number>();
      a.set(t.activity ?? 'No activity', (a.get(t.activity ?? 'No activity') ?? 0) + t.hours);
      m.set(c, a);
    }
    const total = time.reduce((s, t) => s + t.hours, 0), max = Math.max(...[...m.values()].flatMap(a => [...a.values()]));
    return [...m].map(([category, a]) => ({ category, hours: [...a.values()].reduce((s, h) => s + h, 0),
      items: [...a].map(([name, h]) => ({ name, hours: h, pct: total ? Math.round(h / total * 100) : 0, bar: h / max * 100 })).sort((x, y) => y.hours - x.hours) }))
      .sort((x, y) => Number(!x.category) - Number(!y.category) || y.hours - x.hours);
  });
  reqs = computed(() => {
    const rs = this.requirements(), by = new Map<string, number>();
    for (const r of rs) by.set(r.status, (by.get(r.status) ?? 0) + 1);
    const criteria = rs.reduce((s, r) => s + r.criteria, 0), verified = rs.reduce((s, r) => s + r.verified, 0);
    return { total: rs.length, by: [...by].sort((a, b) => b[1] - a[1]), criteria, verified, pct: criteria ? Math.round(verified / criteria * 100) : null };
  });

  constructor() {
    let lastId = '';
    effect(() => {
      const id = this.project()?.id ?? '';
      if (!id || id === lastId) return;
      lastId = id;
      this.load();
    });
  }

  async load() {
    const p = this.project();
    if (!p?.id) return;
    try {
      // Range: project start (or creation) → today, capped to the dataset limit.
      let from = p.startDate ?? (p.createdAt ? p.createdAt.slice(0, 10) : addDays(this.today, -90));
      if (from > this.today) from = addDays(this.today, -28);
      if (F.daysBetween(from, this.today) > MAX_DAYS) from = addDays(this.today, -MAX_DAYS);
      const [ds, ms] = await Promise.all([this.reports.dataset(from, this.today), this.milestonesApi.list(p.id)]);
      this.ds.set(ds);
      this.milestones.set(ms);
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load project reports.'));
    } finally {
      this.loading.set(false);
    }
  }

  exportCsv() {
    const p = this.project(), b = this.burnup(), tp = this.throughput(), h = this.hoursWeekly(), bud = this.budget();
    const rows: (string | number | null)[][] = [['Week of', 'Scope (items)', 'Done (cumulative)', 'Completed that week', this.auth.seesAllHours() ? 'Hours logged' : 'Your hours', ...(this.auth.seesBudgets() ? ['Spent (cumulative)'] : [])]];
    this.weeks().forEach((w, i) => rows.push([w, b[0].values[i], b[1].values[i], tp[i], h[i], ...(this.auth.seesBudgets() ? [bud?.series[0].values[i] ?? null] : [])]));
    csv(`${p?.code ?? 'project'}-report-${this.today}.csv`, rows);
  }

  money = money;
  pctOf(n: number, d: number) { return d ? Math.round(n / d * 100) : 0; }
  hours(h: number) { return fmtHours(h); }
}

function cumulative(xs: number[]) { let s = 0; return xs.map(v => (s += v)); }
function money(n: number) { return '$' + n.toLocaleString(undefined, { maximumFractionDigits: 0 }); }
