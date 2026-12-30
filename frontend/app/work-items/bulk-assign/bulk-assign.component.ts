import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { HmPipe } from '../../components/hm/hm.pipe';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Project, ProjectsService } from '../../projects/projects.service';
import { WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WorkItem, WorkItemStatus, WorkItemsService } from '../work-items.service';
import { AuthService } from '../../auth/auth.service';
import { environment } from '../../../environments/environment';

export const UNASSIGNED = '__none';
/** Sentinel for "don't change this field". */
export const KEEP = '__keep';
const OPEN = '__open';

export interface Load { key: string; name: string; items: number; hours: number; }

/** Hours still to do on an open item: estimate minus logged, never negative; 0 without an estimate. */
export function remainingHours(w: WorkItem): number {
  return Math.max(0, (w.estimateHours ?? 0) - (w.loggedHours ?? 0));
}

/** Open (not Done) items and remaining hours per assignee, plus an Unassigned bucket. */
export function workload(items: WorkItem[], users: { id: string; name: string }[]): Map<string, Load> {
  const m = new Map<string, Load>();
  m.set(UNASSIGNED, { key: UNASSIGNED, name: 'Unassigned', items: 0, hours: 0 });
  users.forEach(u => m.set(u.id, { key: u.id, name: u.name, items: 0, hours: 0 }));
  for (const w of items) {
    if (w.status === 'Done') continue;
    const key = w.assigneeId ?? UNASSIGNED;
    if (!m.has(key)) m.set(key, { key, name: w.assigneeName ?? 'Unknown user', items: 0, hours: 0 });
    const l = m.get(key)!;
    l.items++;
    l.hours += remainingHours(w);
  }
  return m;
}

export interface Changes { assignee: string; status: string; priority: string; due: string; /* KEEP | '' (clear) | yyyy-MM-dd */ }

/** The items that would actually change (selected items already matching every requested value are skipped). */
export function itemsThatChange(items: WorkItem[], changes: Changes): WorkItem[] {
  return items.filter(w =>
    (changes.assignee !== KEEP && (w.assigneeId ?? UNASSIGNED) !== changes.assignee)
    || (changes.status !== KEEP && w.status !== changes.status)
    || (changes.priority !== KEEP && w.priority !== changes.priority)
    || (changes.due !== KEEP && (w.dueDate ?? '') !== changes.due));
}

/** Workload after applying `changes` to `selected` (only assignee and status affect load). */
export function projectedWorkload(all: WorkItem[], selected: Set<string>, changes: Changes, users: { id: string; name: string }[]): Map<string, Load> {
  const next = all.map(w => {
    if (!selected.has(w.id!)) return w;
    const c = { ...w };
    if (changes.assignee !== KEEP) c.assigneeId = changes.assignee === UNASSIGNED ? null : changes.assignee;
    if (changes.status !== KEEP) c.status = changes.status as WorkItemStatus;
    return c;
  });
  return workload(next, users);
}

/** Request body for the API from the form's choices. */
export function toApiChanges(c: Changes): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (c.assignee !== KEEP) out['assigneeId'] = c.assignee === UNASSIGNED ? null : c.assignee;
  if (c.status !== KEEP) out['status'] = c.status;
  if (c.priority !== KEEP) out['priority'] = c.priority;
  if (c.due !== KEEP) out['dueDate'] = c.due || null;
  return out;
}

/**
 * Select many work items and reassign / re-prioritise / re-status / re-date them in one go.
 * Signals throughout (the app is zoneless).
 */
@Component({
  selector: 'app-bulk-assign',
  standalone: true,
  imports: [HmPipe, CommonModule, FormsModule, RouterModule],
  templateUrl: './bulk-assign.component.html',
  styleUrls: ['./bulk-assign.component.scss']
})
export class BulkAssignComponent implements OnInit {
  readonly auth = inject(AuthService);
  private workItemsService = inject(WorkItemsService);
  private projectsService = inject(ProjectsService);
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);

  readonly statuses = WORK_ITEM_STATUSES;
  readonly priorities = WORK_ITEM_PRIORITIES;
  readonly UNASSIGNED = UNASSIGNED;
  readonly KEEP = KEEP;
  readonly OPEN = OPEN;

  items = signal<WorkItem[]>([]);
  users = signal<{ id: string; name: string }[]>([]);
  projects = signal<Project[]>([]);
  types = signal<string[]>(['Task', 'Story', 'Bug']);
  loading = signal(true);
  loadError = signal<string | null>(null);

  // filters
  search = signal('');
  project = signal('');
  status = signal(OPEN);
  assignee = signal('');
  type = signal('');
  priority = signal('');

  selected = signal<Set<string>>(new Set());

  // action bar
  setAssignee = signal(KEEP);
  setStatus = signal(KEEP);
  setPriority = signal(KEEP);
  dueMode = signal<'keep' | 'set' | 'clear'>('keep');
  dueDate = signal('');
  applying = signal(false);
  applyError = signal<string | null>(null);
  result = signal<string | null>(null);

  visible = computed(() => {
    const terms = this.search().toLowerCase().split(/\s+/).filter(Boolean);
    return this.items().filter(w => {
      if (this.project() && w.projectId !== this.project()) return false;
      if (this.status() === OPEN ? w.status === 'Done' : this.status() && w.status !== this.status()) return false;
      if (this.assignee() === UNASSIGNED ? !!w.assigneeId : this.assignee() && w.assigneeId !== this.assignee()) return false;
      if (this.type() && w.type !== this.type()) return false;
      if (this.priority() && w.priority !== this.priority()) return false;
      if (!terms.length) return true;
      const hay = [w.code, w.title, w.projectCode, w.projectName, w.requirementCode, w.assigneeName].filter(Boolean).join(' ').toLowerCase();
      return terms.every(t => hay.includes(t));
    });
  });

  selectedItems = computed(() => this.items().filter(w => this.selected().has(w.id!)));
  selectedHours = computed(() => this.selectedItems().reduce((s, w) => s + (w.estimateHours ?? 0), 0));
  allVisibleSelected = computed(() => this.visible().length > 0 && this.visible().every(w => this.selected().has(w.id!)));
  /** Selected but hidden by the current filters, so it's obvious they're still part of the batch. */
  hiddenSelected = computed(() => {
    const vis = new Set(this.visible().map(w => w.id));
    return this.selectedItems().filter(w => !vis.has(w.id)).length;
  });

  changes = computed<Changes>(() => ({
    assignee: this.setAssignee(), status: this.setStatus(), priority: this.setPriority(),
    due: this.dueMode() === 'keep' ? KEEP : this.dueMode() === 'clear' ? '' : this.dueDate()
  }));
  hasChanges = computed(() => Object.keys(toApiChanges(this.changes())).length > 0);
  /** Who work can be given to: a team lead's own people, or everyone. */
  assignable = computed(() => this.users().filter(u => this.auth.canReassign(u.id)));
  /** Selected items of other teams, which the chosen assignee change would take away from them. */
  foreign = computed(() => this.setAssignee() === KEEP ? [] : this.willChange().filter(w => (w.assigneeId ?? UNASSIGNED) !== this.setAssignee() && !this.auth.canReassign(w.assigneeId)));
  willChange = computed(() => itemsThatChange(this.selectedItems(), this.changes()));

  load = computed(() => [...workload(this.items(), this.users()).values()]);
  projected = computed(() => this.hasChanges() && this.selected().size
    ? projectedWorkload(this.items(), this.selected(), this.changes(), this.users()) : null);
  /** People with open work first (most loaded first), then Unassigned; idle people only when they'd gain work. */
  loadCards = computed(() => {
    const proj = this.projected();
    return this.load()
      .map(l => ({ ...l, after: proj?.get(l.key) ?? null }))
      .filter(l => l.items > 0 || (l.after && l.after.items > 0) || l.key === UNASSIGNED)
      .sort((a, b) => (a.key === UNASSIGNED ? 1 : 0) - (b.key === UNASSIGNED ? 1 : 0) || b.hours - a.hours || b.items - a.items);
  });
  maxHours = computed(() => Math.max(1, ...this.loadCards().map(l => Math.max(l.hours, l.after?.hours ?? 0))));
  idleCount = computed(() => this.load().filter(l => l.key !== UNASSIGNED && l.items === 0).length);

  async ngOnInit() {
    const [items, users, projects, options] = await Promise.allSettled([
      this.workItemsService.list(),
      firstValueFrom(this.http.get<any>(`${environment.apiUrl}/users?size=500`)),
      this.projectsService.fetchProjects(),
      this.workItemsService.options()
    ]);
    if (items.status === 'fulfilled') this.items.set(items.value);
    else this.loadError.set('Could not load work items. Is the backend running?');
    if (users.status === 'fulfilled') {
      const list = Array.isArray(users.value) ? users.value : users.value?.content ?? [];
      this.users.set(list.map((u: any) => ({ id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email }))
        .sort((a: any, b: any) => a.name.localeCompare(b.name)));
    }
    if (projects.status === 'fulfilled') this.projects.set([...projects.value].sort((a, b) => a.name.localeCompare(b.name)));
    if (options.status === 'fulfilled' && options.value.types?.length) this.types.set(options.value.types);
    const ref = this.route.snapshot.queryParamMap.get('project');
    const p = ref ? this.projects().find(x => x.id === ref || x.code === ref) : undefined;
    if (p) this.project.set(p.id!);
    this.loading.set(false);
  }

  // ---------- selection ----------
  toggle(w: WorkItem) {
    const next = new Set(this.selected());
    if (next.has(w.id!)) next.delete(w.id!); else next.add(w.id!);
    this.selected.set(next);
  }
  toggleAllVisible() {
    const next = new Set(this.selected());
    if (this.allVisibleSelected()) this.visible().forEach(w => next.delete(w.id!));
    else this.visible().forEach(w => next.add(w.id!));
    this.selected.set(next);
  }
  clearSelection() { this.selected.set(new Set()); }
  filterTo(key: string) { this.assignee.set(this.assignee() === key ? '' : key); }
  clearFilters() { this.search.set(''); this.project.set(''); this.status.set(OPEN); this.assignee.set(''); this.type.set(''); this.priority.set(''); }

  // ---------- apply ----------
  async apply() {
    const ids = this.selectedItems().map(w => w.id!);
    if (!ids.length) { this.applyError.set('Select at least one work item.'); return; }
    if (!this.hasChanges()) { this.applyError.set('Choose at least one change.'); return; }
    if (this.dueMode() === 'set' && !this.dueDate()) { this.applyError.set('Pick the due date to set.'); return; }
    if (ids.length >= 25 && !confirm(`Apply these changes to ${ids.length} work items?`)) return;
    this.applying.set(true);
    this.applyError.set(null);
    this.result.set(null);
    try {
      const res = await this.workItemsService.bulkUpdate(ids, toApiChanges(this.changes()) as any);
      const byId = new Map(res.items.map(w => [w.id, w]));
      this.items.update(list => list.map(w => byId.get(w.id) ?? w));
      this.result.set(`Updated ${res.updated} work item${res.updated === 1 ? '' : 's'}` + (res.unchanged ? ` · ${res.unchanged} already matched` : ''));
      this.clearSelection();
      this.setAssignee.set(KEEP); this.setStatus.set(KEEP); this.setPriority.set(KEEP); this.dueMode.set('keep'); this.dueDate.set('');
    } catch (err) {
      this.applyError.set(((err as HttpErrorResponse)?.error?.message || 'Could not apply the changes.') + ' Nothing was changed.');
    } finally {
      this.applying.set(false);
    }
  }

  // ---------- view helpers ----------
  statusClass(s?: string) { return 's-' + (s ?? 'To Do').toLowerCase().replace(/\s+/g, '-'); }
  initials(name?: string | null) { return name ? name.trim().split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase() : ''; }
  trackById(_: number, w: WorkItem) { return w.id; }
  trackKey(_: number, l: Load) { return l.key; }
}
