import { ChangeDetectorRef, Component, OnInit, inject } from '@angular/core';
import { HmPipe } from '../../components/hm/hm.pipe';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { CdkDrag, CdkDragDrop, CdkDragPlaceholder, CdkDropList, CdkDropListGroup } from '@angular/cdk/drag-drop';
import { firstValueFrom } from 'rxjs';
import { waitingWithStatuses } from '../dependencies/dependency-graph';
import { WorkItemDependency } from '../work-items.service';
import { Project, ProjectsService } from '../../projects/projects.service';
import { WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WorkItem, WorkItemStatus, WorkItemsService } from '../work-items.service';
import { EMPTY_WI_FILTERS, WorkItemFilters, filterWorkItems, isOverdue } from '../work-items-list/work-items-list.component';
import { environment } from '../../../environments/environment';
import { AddedPeople, MEMBERS_FAILED, NO_ONE_ADDED, addedPeople, groupByPerson, groupByProject, isAddedMember } from '../work-items-list/work-item-groups';

import { AuthService } from '../../auth/auth.service';
/** How many Done cards to show before "Show all". */
export const DONE_LIMIT = 20;
const PRIORITY_RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };

/**
 * Card order within a column (not persisted: there's no rank field).
 * Done: most recently completed first. Others: priority, then due date (none last), then code.
 */
export function sortForColumn(items: WorkItem[], status: WorkItemStatus): WorkItem[] {
  const copy = [...items];
  if (status === 'Done') {
    return copy.sort((a, b) => (b.completedAt ?? b.updatedAt ?? '').localeCompare(a.completedAt ?? a.updatedAt ?? ''));
  }
  return copy.sort((a, b) =>
    (PRIORITY_RANK[a.priority ?? 'P2'] - PRIORITY_RANK[b.priority ?? 'P2'])
    || (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31')
    || (a.code ?? '').localeCompare(b.code ?? ''));
}

export interface BoardColumn { status: WorkItemStatus; items: WorkItem[]; total: number; hidden: number; hours: number; }

export function buildColumns(items: WorkItem[], showAllDone: boolean): BoardColumn[] {
  return WORK_ITEM_STATUSES.map(status => {
    const all = sortForColumn(items.filter(w => (w.status ?? 'To Do') === status), status);
    const shown = status === 'Done' && !showAllDone ? all.slice(0, DONE_LIMIT) : all;
    return {
      status,
      items: shown,
      total: all.length,
      hidden: all.length - shown.length,
      hours: all.reduce((s, w) => s + (w.estimateHours ?? 0), 0)
    };
  });
}

export type BoardGroup = '' | 'project' | 'assignee';
/**
 * A row of columns: the whole board, or one project's or person's when grouped. code: the project's. person: whose items these
 * are, if grouped by person. With a second grouping, the outer level is a heading only (no columns) followed by its level 1 lanes.
 */
export interface BoardLane {
  key: string; level: 0 | 1; label: string; name: string; code: string; total: number; person: string | null; columns: BoardColumn[] | null;
}

@Component({
  selector: 'app-kanban',
  standalone: true,
  imports: [HmPipe, CommonModule, FormsModule, RouterModule, CdkDropListGroup, CdkDropList, CdkDrag, CdkDragPlaceholder],
  templateUrl: './kanban.component.html',
  styleUrls: ['./kanban.component.scss']
})
export class KanbanComponent implements OnInit {
  readonly auth = inject(AuthService);
  private workItemsService = inject(WorkItemsService);
  /** The app is zoneless: plain fields changed after an await/timer don't re-render unless we say so. */
  private cdr = inject(ChangeDetectorRef);
  private projectsService = inject(ProjectsService);
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly statuses = WORK_ITEM_STATUSES;
  readonly priorities = WORK_ITEM_PRIORITIES;

  items: WorkItem[] = [];
  projects: Project[] = [];
  users: { id: string; name: string }[] = [];
  types: string[] = ['Task', 'Story', 'Bug'];
  filters: WorkItemFilters = { ...EMPTY_WI_FILTERS };
  showAllDone = false;
  /** itemId -> unfinished blockers (for the "waiting" badge). */
  waiting = new Map<string, number>();
  private deps: WorkItemDependency[] = [];
  /** itemId -> people working on it besides the assignee. */
  added: AddedPeople = NO_ONE_ADDED;

  loading = true;
  loadError: string | null = null;
  moveError: string | null = null;
  /** Ids with a status change in flight (cards are dimmed and not draggable). */
  busy = new Set<string>();

  /** Recomputed on every change; cheap for board-sized data. */
  lanes: BoardLane[] = [];
  groupBy: BoardGroup = '';
  thenBy: BoardGroup = '';
  collapsed = new Set<string>();
  /** Items matching the filters, each counted once even if it's in several lanes. */
  visibleCount = 0;

  async ngOnInit() {
    const [items, projects, users, options, deps, members] = await Promise.allSettled([
      this.workItemsService.list(),
      this.projectsService.fetchProjects(),
      firstValueFrom(this.http.get<any>(`${environment.apiUrl}/users?size=500`)),
      this.workItemsService.options(),
      this.workItemsService.dependencies(),
      this.workItemsService.memberships()
    ]);
    if (deps.status === 'fulfilled') this.deps = deps.value;
    if (items.status === 'fulfilled') this.items = items.value;
    else this.loadError = 'Could not load work items. Is the backend running?';
    if (members.status === 'fulfilled') this.added = addedPeople(members.value, this.items);
    else if (items.status === 'fulfilled') this.moveError = MEMBERS_FAILED;
    if (projects.status === 'fulfilled') this.projects = [...projects.value].sort((a, b) => a.name.localeCompare(b.name));
    if (users.status === 'fulfilled') {
      const list = Array.isArray(users.value) ? users.value : users.value?.content ?? [];
      this.users = list.map((u: any) => ({ id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email }))
        .sort((a: any, b: any) => a.name.localeCompare(b.name));
    }
    if (options.status === 'fulfilled' && options.value.types?.length) this.types = options.value.types;

    const projectRef = this.route.snapshot.queryParamMap.get('project');
    const p = projectRef ? this.projects.find(x => x.id === projectRef || x.code === projectRef) : undefined;
    if (p) this.filters = { ...this.filters, project: p.id! };

    const dim = (name: string): BoardGroup => { const v = this.route.snapshot.queryParamMap.get(name); return v === 'project' || v === 'assignee' ? v : ''; };
    this.groupBy = dim('group');
    this.thenBy = this.groupBy && dim('then') !== this.groupBy ? dim('then') : '';
    if (this.route.snapshot.queryParamMap.get('pending') === '1') this.filters = { ...this.filters, pending: true };

    this.loading = false;
    this.rebuild();
    this.cdr.markForCheck();
  }

  rebuild() {
    const status = new Map(this.items.map(w => [w.id!, w.status as string]));
    this.waiting = waitingWithStatuses(this.deps, id => status.get(id));
    const visible = filterWorkItems(this.items, this.filters, this.added);
    this.visibleCount = visible.length;
    this.lanes = this.groupBy ? this.split(visible, this.groupBy, null)
      : [{ key: '', level: 0, label: '', name: '', code: '', total: visible.length, person: null, columns: buildColumns(visible, this.showAllDone) }];
  }

  setFilter<K extends keyof WorkItemFilters>(key: K, value: WorkItemFilters[K]) {
    this.filters = { ...this.filters, [key]: value };
    this.rebuild();
  }
  clearFilters() { this.filters = { ...EMPTY_WI_FILTERS }; this.rebuild(); this.saveView(); }
  get filtersActive() { const f = this.filters; return !!(f.search.trim() || f.project || f.type || f.assignee || f.priority || f.pending); }
  private split(items: WorkItem[], by: BoardGroup, parent: BoardLane | null): BoardLane[] {
    const groups = by === 'assignee' ? groupByPerson(items, this.added, this.filters.assignee) : groupByProject(items);
    return groups.flatMap(g => {
      const nested = !parent && !!this.thenBy;
      const lane: BoardLane = {
        key: `${parent ? parent.key + '/' : ''}${by}:${g.key}`, level: parent ? 1 : 0, label: g.label, code: g.hint, total: g.items.length,
        name: parent ? `${parent.label}, ${g.label}` : g.label, person: by === 'assignee' ? g.key : parent?.person ?? null,
        columns: nested ? null : buildColumns(g.items, this.showAllDone)
      };
      return nested && !this.collapsed.has(lane.key) ? [lane, ...this.split(g.items, this.thenBy, lane)] : [lane];
    });
  }
  /** Kept in the URL, like the list's grouping, so it survives a refresh and can be bookmarked. */
  setGroup(by: BoardGroup, then: BoardGroup) {
    this.groupBy = by;
    this.thenBy = by && then !== by ? then : '';
    this.rebuild();
    this.saveView();
  }
  /** Daily scrum: unfinished work by project, then by person, like the list's. */
  get isScrum() { return this.groupBy === 'project' && this.thenBy === 'assignee' && !!this.filters.pending; }
  toggleScrum() {
    const on = !this.isScrum;
    this.filters = { ...this.filters, pending: on };
    this.setGroup(on ? 'project' : '', on ? 'assignee' : '');
  }
  private saveView() {
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParamsHandling: 'merge',
      queryParams: { group: this.groupBy || null, then: this.thenBy || null, pending: this.filters.pending ? 1 : null } });
  }
  setPending(on: boolean) { this.setFilter('pending', on); this.saveView(); }
  toggleLane(key: string) { if (!this.collapsed.delete(key)) this.collapsed.add(key); this.rebuild(); }
  toggleDone() { this.showAllDone = !this.showAllDone; this.rebuild(); }

  /** Drag between columns = status change. Reordering inside a column isn't saved, so it's a no-op. */
  onDrop(event: CdkDragDrop<WorkItemStatus, WorkItemStatus, WorkItem>) {
    if (event.previousContainer === event.container) return;
    this.move(event.item.data, event.container.data);
  }

  /** Optimistic status change, rolled back if the server refuses. Also used by the card's status menu. */
  async move(w: WorkItem, status: WorkItemStatus) {
    if (!w.id || w.status === status || this.busy.has(w.id)) return;
    const previous = w.status;
    this.items = this.items.map(x => x.id === w.id ? { ...x, status } : x);
    this.busy.add(w.id);
    this.moveError = null;
    this.rebuild();
    try {
      const saved = await this.workItemsService.changeStatus(w.id, status);
      this.items = this.items.map(x => x.id === saved.id ? saved : x);
    } catch (err) {
      this.items = this.items.map(x => x.id === w.id ? { ...x, status: previous } : x);
      this.moveError = `Couldn't move ${w.code} to ${status}: ${(err as HttpErrorResponse)?.error?.message || 'request failed'}`;
    } finally {
      this.busy.delete(w.id);
      this.rebuild();
      this.cdr.markForCheck();
    }
  }

  overdue(w: WorkItem) { return isOverdue(w); }
  initials(name?: string | null) { return name ? name.trim().split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase() : ''; }
  addedTo(w: WorkItem) { return this.added.get(w.id!) ?? []; }
  names(people: { name: string }[]) { return people.map(p => p.name).join(', '); }
  statusClass(s: string) { return 's-' + s.toLowerCase().replace(/\s+/g, '-'); }
  isAddedMember(w: WorkItem, lane: BoardLane) { return lane.person != null && isAddedMember(w, lane.person); }
  trackLane(_: number, l: BoardLane) { return l.key; }
  trackColumn(_: number, c: BoardColumn) { return c.status; }
  trackById(_: number, w: WorkItem) { return w.id; }
}
