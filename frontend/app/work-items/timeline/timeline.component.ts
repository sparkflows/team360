import { ChangeDetectorRef, Component, ElementRef, OnInit, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Project, ProjectsService } from '../../projects/projects.service';
import { WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WorkItem, WorkItemsService } from '../work-items.service';
import { EMPTY_WI_FILTERS, WorkItemFilters, filterWorkItems, isOverdue } from '../work-items-list/work-items-list.component';
import { environment } from '../../../environments/environment';
import { AddedPeople, MEMBERS_FAILED, NO_ONE_ADDED, addedPeople, groupByPerson, groupByProject, isAddedMember } from '../work-items-list/work-item-groups';

export type Zoom = 'week' | 'month';
export const PX_PER_DAY: Record<Zoom, number> = { week: 24, month: 6 };
export const LABEL_WIDTH = 280;
const MS_PER_DAY = 86_400_000;
const MAX_SPAN_DAYS = 3 * 366; // keep the DOM sane if someone types a date in 2099

// ---------- day arithmetic in UTC "day numbers" (no DST surprises) ----------

/** "2026-11-20" (or a full ISO timestamp) -> whole days since 1970-01-01 UTC. */
export function toDay(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / MS_PER_DAY : null;
}
export function dayToDate(day: number): Date { return new Date(day * MS_PER_DAY); }
export function todayDay(now = new Date()): number { return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / MS_PER_DAY; }

/** Visible date range: all dates on the board plus today, padded, aligned to a Monday / 1st of month. */
export function computeRange(items: WorkItem[], projects: Project[], today: number, zoom: Zoom): { start: number; end: number } {
  const days: number[] = [today];
  for (const w of items) for (const d of [w.startDate, w.dueDate, w.completedAt]) { const x = toDay(d); if (x != null) days.push(x); }
  for (const p of projects) for (const d of [p.startDate, p.endDate]) { const x = toDay(d); if (x != null) days.push(x); }
  let start = Math.min(...days) - (zoom === 'week' ? 7 : 14);
  let end = Math.max(...days) + (zoom === 'week' ? 14 : 31);
  const minSpan = zoom === 'week' ? 42 : 120;
  if (end - start < minSpan) end = start + minSpan;
  if (end - start > MAX_SPAN_DAYS) { start = Math.max(start, today - MAX_SPAN_DAYS / 2); end = start + MAX_SPAN_DAYS; }
  if (zoom === 'week') {
    const dow = (dayToDate(start).getUTCDay() + 6) % 7; // 0 = Monday
    start -= dow;
  } else {
    const d = dayToDate(start);
    start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / MS_PER_DAY;
  }
  return { start, end };
}

export interface Tick { day: number; x: number; label: string; major: boolean; }

export function computeTicks(start: number, end: number, zoom: Zoom): Tick[] {
  const ppd = PX_PER_DAY[zoom];
  const ticks: Tick[] = [];
  if (zoom === 'week') {
    for (let d = start; d <= end; d += 7) {
      const dt = dayToDate(d);
      ticks.push({ day: d, x: (d - start) * ppd, major: dt.getUTCDate() <= 7,
        label: dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) });
    }
  } else {
    let dt = dayToDate(start);
    while (true) {
      const d = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1) / MS_PER_DAY;
      if (d > end) break;
      if (d >= start) ticks.push({ day: d, x: (d - start) * ppd, major: dt.getUTCMonth() === 0,
        label: dt.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) });
      dt = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1));
    }
  }
  return ticks;
}

export type BarKind = 'range' | 'milestone' | 'open' | 'none';
export interface Bar { kind: BarKind; left: number; width: number; }

/**
 * Where an item sits on the track:
 * start+due -> bar covering both days; due only -> diamond on the due day;
 * start only -> open-ended bar to today (or one day if it starts in the future); neither -> unscheduled.
 */
export function barFor(w: { startDate?: string | null; dueDate?: string | null }, rangeStart: number, ppd: number, today: number): Bar {
  const s = toDay(w.startDate), d = toDay(w.dueDate);
  if (s != null && d != null) return { kind: 'range', left: (s - rangeStart) * ppd, width: (d - s + 1) * ppd };
  if (d != null) return { kind: 'milestone', left: (d - rangeStart) * ppd + ppd / 2, width: 0 };
  if (s != null) return { kind: 'open', left: (s - rangeStart) * ppd, width: (Math.max(today, s) - s + 1) * ppd };
  return { kind: 'none', left: 0, width: 0 };
}

/** added: shown under someone who isn't its assignee. */
interface Row { item: WorkItem; bar: Bar; overdue: boolean; added: boolean; }
export type TimelineGroup = 'project' | 'assignee';
/**
 * A heading: a project (with a code) or a person. With a second grouping, outer ones are followed by their level 1 sections,
 * which hold the items. person: whose items these are, if grouped by person.
 */
interface Section { key: string; by: TimelineGroup; level: 0 | 1; outer: boolean; label: string; code: string; person: string | null; items: WorkItem[]; }
/** A section on the chart. dated/undated: how many of its items have dates or not (the rest are under Unscheduled). */
interface Group extends Section { projectBar: Bar | null; rows: Row[]; dated: number; undated: number; }
interface UnscheduledGroup extends Section { rows: { item: WorkItem; added: boolean }[]; }

@Component({
  selector: 'app-timeline',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './timeline.component.html',
  styleUrls: ['./timeline.component.scss']
})
export class TimelineComponent implements OnInit {
  private workItemsService = inject(WorkItemsService);
  /** The app is zoneless: plain fields changed after an await/timer don't re-render unless we say so. */
  private cdr = inject(ChangeDetectorRef);
  private projectsService = inject(ProjectsService);
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  @ViewChild('scroller') scroller?: ElementRef<HTMLDivElement>;

  readonly statuses = WORK_ITEM_STATUSES;
  readonly priorities = WORK_ITEM_PRIORITIES;
  readonly LABEL_WIDTH = LABEL_WIDTH;

  items: WorkItem[] = [];
  projects: Project[] = [];
  users: { id: string; name: string }[] = [];
  types: string[] = ['Task', 'Story', 'Bug'];
  filters: WorkItemFilters = { ...EMPTY_WI_FILTERS };
  /** itemId -> people working on it besides the assignee. */
  added: AddedPeople = NO_ONE_ADDED;
  notice: string | null = null;
  hideDone = false;
  zoom: Zoom = 'week';
  groupBy: TimelineGroup = 'project';
  thenBy: TimelineGroup | '' = '';

  loading = true;
  loadError: string | null = null;

  // layout
  today = todayDay();
  rangeStart = 0;
  rangeEnd = 0;
  width = 0;
  todayX = 0;
  ticks: Tick[] = [];
  groups: Group[] = [];
  /** Each counted once; unscheduledGroups is what's listed, under the same projects or people as the chart. */
  unscheduled: WorkItem[] = [];
  unscheduledGroups: UnscheduledGroup[] = [];
  scheduledCount = 0;

  async ngOnInit() {
    const [items, projects, users, options, members] = await Promise.allSettled([
      this.workItemsService.list(),
      this.projectsService.fetchProjects(),
      firstValueFrom(this.http.get<any>(`${environment.apiUrl}/users?size=500`)),
      this.workItemsService.options(),
      this.workItemsService.memberships()
    ]);
    if (items.status === 'fulfilled') this.items = items.value;
    else this.loadError = 'Could not load work items. Is the backend running?';
    if (members.status === 'fulfilled') this.added = addedPeople(members.value, this.items);
    else if (items.status === 'fulfilled') this.notice = MEMBERS_FAILED;
    if (projects.status === 'fulfilled') this.projects = [...projects.value].sort((a, b) => a.name.localeCompare(b.name));
    if (users.status === 'fulfilled') {
      const list = Array.isArray(users.value) ? users.value : users.value?.content ?? [];
      this.users = list.map((u: any) => ({ id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email }))
        .sort((a: any, b: any) => a.name.localeCompare(b.name));
    }
    if (options.status === 'fulfilled' && options.value.types?.length) this.types = options.value.types;

    const ref = this.route.snapshot.queryParamMap.get('project');
    const p = ref ? this.projects.find(x => x.id === ref || x.code === ref) : undefined;
    if (p) this.filters = { ...this.filters, project: p.id! };

    const then = this.route.snapshot.queryParamMap.get('then');
    this.groupBy = this.route.snapshot.queryParamMap.get('group') === 'assignee' ? 'assignee' : 'project';
    this.thenBy = (then === 'project' || then === 'assignee') && then !== this.groupBy ? then : '';
    this.hideDone = this.route.snapshot.queryParamMap.get('pending') === '1';

    this.loading = false;
    this.rebuild();
    this.cdr.markForCheck();
    this.scrollToToday();
  }

  rebuild() {
    this.today = todayDay();
    let visible = filterWorkItems(this.items, this.filters, this.added);
    if (this.hideDone) visible = visible.filter(w => w.status !== 'Done');

    const scheduled = visible.filter(w => w.startDate || w.dueDate);
    this.unscheduled = visible.filter(w => !w.startDate && !w.dueDate);
    this.unscheduledGroups = this.sections(this.unscheduled).map(g => ({ ...g,
      rows: g.outer ? [] : g.items.map(item => ({ item, added: g.person != null && isAddedMember(item, g.person) })) }));
    this.scheduledCount = scheduled.length;

    // Projects shown = those with visible items, dated or not (or the filtered project, so its bar still shows).
    const projectIds = new Set(visible.map(w => w.projectId));
    if (this.filters.project) projectIds.add(this.filters.project);
    const shownProjects = !this.hasProjects ? [] : this.projects.filter(p => projectIds.has(p.id!));

    const { start, end } = computeRange(scheduled, shownProjects, this.today, this.zoom);
    const ppd = PX_PER_DAY[this.zoom];
    this.rangeStart = start;
    this.rangeEnd = end;
    this.width = (end - start + 1) * ppd;
    this.todayX = (this.today - start) * ppd + ppd / 2;
    this.ticks = computeTicks(start, end, this.zoom);

    const sortKey = (w: WorkItem) => toDay(w.startDate) ?? toDay(w.dueDate) ?? 0;
    const toRows = (items: WorkItem[], person: string | null): Row[] => [...items]
      .sort((a, b) => sortKey(a) - sortKey(b) || (a.code ?? '').localeCompare(b.code ?? ''))
      .map(item => ({ item, bar: barFor(item, start, ppd, this.today), overdue: isOverdue(item), added: person != null && isAddedMember(item, person) }));
    const projectBar = (id: string) => {
      const p = this.projects.find(x => x.id === id);
      const bar = p ? barFor({ startDate: p.startDate, dueDate: p.endDate }, start, ppd, this.today) : null;
      return bar && bar.kind !== 'none' ? bar : null;
    };

    // Every project or person with matching items gets a heading, even if none of theirs have dates.
    const sections = this.sections(visible);
    const only = this.projects.find(p => p.id === this.filters.project);
    if (!sections.length && only && this.groupBy === 'project') {
      sections.push({ key: only.id!, by: 'project', level: 0, outer: false, label: only.name, code: only.code ?? '', person: null, items: [] });
    }
    this.groups = sections.map(g => {
      const dated = g.items.filter(w => w.startDate || w.dueDate);
      return { ...g, projectBar: g.by === 'project' ? projectBar(g.key) : null, rows: g.outer ? [] : toRows(dated, g.person),
        dated: dated.length, undated: g.items.length - dated.length };
    });
  }

  /** The items under their headings, in order; used for both the chart and the unscheduled list. */
  private sections(items: WorkItem[]): Section[] {
    const split = (list: WorkItem[], by: TimelineGroup) => by === 'assignee'
      ? groupByPerson(list, this.added, this.filters.assignee)
      : groupByProject(list).map(g => {
        const p = this.projects.find(x => x.id === g.key);
        return { ...g, label: p?.name ?? g.label, hint: p?.code ?? g.hint };
      }).sort((a, b) => a.label.localeCompare(b.label));
    const then = this.thenBy;
    return split(items, this.groupBy).flatMap(g => {
      const person = this.groupBy === 'assignee' ? g.key : null;
      const top: Section = { key: g.key, by: this.groupBy, level: 0, outer: !!then, label: g.label, code: g.hint, person, items: g.items };
      return !then ? [top] : [top, ...split(g.items, then).map((s): Section => (
        { key: s.key, by: then, level: 1, outer: false, label: s.label, code: s.hint, person: person ?? s.key, items: s.items }))];
    });
  }
  /** Whether projects / people are among the headings, so rows needn't repeat them. */
  get hasProjects() { return this.groupBy === 'project' || this.thenBy === 'project'; }
  get hasPeople() { return this.groupBy === 'assignee' || this.thenBy === 'assignee'; }

  setFilter<K extends keyof WorkItemFilters>(key: K, value: WorkItemFilters[K]) {
    this.filters = { ...this.filters, [key]: value };
    this.rebuild();
  }
  clearFilters() { this.filters = { ...EMPTY_WI_FILTERS }; this.hideDone = false; this.rebuild(); this.saveView(); }
  get filtersActive() { const f = this.filters; return !!(f.search.trim() || f.project || f.type || f.assignee || f.priority || f.status || this.hideDone); }

  /** Kept in the URL, like the list's grouping, so it survives a refresh and can be bookmarked. */
  setGroup(by: TimelineGroup, then: TimelineGroup | '') {
    this.groupBy = by;
    this.thenBy = then !== by ? then : '';
    this.rebuild();
    this.scrollToToday();   // the date range may have changed
    this.saveView();
  }
  /** Daily scrum: unfinished work by project, then by person, like the list's. */
  get isScrum() { return this.groupBy === 'project' && this.thenBy === 'assignee' && this.hideDone; }
  toggleScrum() {
    const on = !this.isScrum;
    this.hideDone = on;
    if (on && this.filters.status === 'Done') this.filters = { ...this.filters, status: '' };   // would show nothing
    this.setGroup('project', on ? 'assignee' : '');
  }
  private saveView() {
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParamsHandling: 'merge',
      // Project is the default, so it's only spelled out with a second grouping (as the list and Kanban do).
      queryParams: { group: this.thenBy || this.groupBy !== 'project' ? this.groupBy : null, then: this.thenBy || null, pending: this.hideDone ? 1 : null } });
  }
  setHideDone(on: boolean) { this.hideDone = on; this.rebuild(); this.saveView(); }

  setZoom(z: Zoom) {
    if (z === this.zoom) return;
    this.zoom = z;
    this.rebuild();
    this.scrollToToday();
  }

  /** Puts today about a third of the way across the visible track. */
  scrollToToday() {
    setTimeout(() => {
      const el = this.scroller?.nativeElement;
      if (el) el.scrollLeft = Math.max(0, this.todayX - (el.clientWidth - LABEL_WIDTH) / 3);
    });
  }

  statusClass(s?: string) { return 's-' + (s ?? 'To Do').toLowerCase().replace(/\s+/g, '-'); }
  dateLabel(iso?: string | null) {
    const d = toDay(iso);
    return d == null ? '' : dayToDate(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  barTitle(w: WorkItem) {
    const parts = [`${w.code} · ${w.title}`, w.status ?? ''];
    if (this.hasPeople) parts.push(w.projectName || w.projectCode || '');
    if (w.startDate) parts.push(`Start ${this.dateLabel(w.startDate)}`);
    if (w.dueDate) parts.push(`Due ${this.dateLabel(w.dueDate)}`);
    if (!w.dueDate && w.startDate) parts.push('No due date');
    const who = this.whoTitle(w);
    if (who) parts.push(who);
    return parts.join(' · ');
  }
  addedCount(w: WorkItem) { return this.added.get(w.id!)?.length ?? 0; }
  /** "Asha + Bala, Chen": the assignee, then the people added. */
  whoTitle(w: WorkItem) {
    const more = (this.added.get(w.id!) ?? []).map(p => p.name).join(', ');
    return more ? `${w.assigneeName || 'Unassigned'} + ${more}` : w.assigneeName ?? '';
  }
}
