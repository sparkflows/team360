import { ChangeDetectorRef, Component, OnInit, inject, viewChild } from '@angular/core';
import { HmPipe } from '../../components/hm/hm.pipe';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { waitingWithStatuses } from '../dependencies/dependency-graph';
import { WorkItemDependency, WorkItemMembership } from '../work-items.service';
import { Project, ProjectsService } from '../../projects/projects.service';
import { Requirement, RequirementsService } from '../../requirements/requirements.service';
import {
  WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WorkItem, WorkItemPriority, WorkItemStatus, WorkItemsService
} from '../work-items.service';
import { MarkdownEditorComponent } from '../../components/markdown/markdown-editor.component';
import { ReqAttachmentsComponent } from '../../requirements/attachments/req-attachments.component';
import { environment } from '../../../environments/environment';

import { AuthService } from '../../auth/auth.service';
import { AddedPeople, GROUP_OPTIONS, MEMBERS_FAILED, NO_ONE_ADDED, addedPeople, GroupBy, GroupHeader, ListRow, asGroupBy, groupRows } from './work-item-groups';
import { todayIso } from '../../my-work/my-work-format';
const UNASSIGNED = '__none';

export interface WorkItemFilters {
  search: string; project: string; status: string; type: string; assignee: string; priority: string;
  /** Leave out finished items. */
  pending?: boolean;
}
export const EMPTY_WI_FILTERS: WorkItemFilters = { search: '', project: '', status: '', type: '', assignee: '', priority: '' };

/** Pure filter: each search word must appear in code, title, description, project, requirement, assignee, added people or type. */
export function filterWorkItems(items: WorkItem[], f: WorkItemFilters, added: AddedPeople = NO_ONE_ADDED): WorkItem[] {
  const terms = f.search.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter(w => {
    if (f.project && w.projectId !== f.project) return false;
    if (f.pending && w.status === 'Done') return false;
    if (f.status && w.status !== f.status) return false;
    if (f.type && w.type !== f.type) return false;
    if (f.priority && w.priority !== f.priority) return false;
    if (f.assignee === UNASSIGNED ? !!w.assigneeId : f.assignee && w.assigneeId !== f.assignee && !added.get(w.id!)?.some(p => p.userId === f.assignee)) return false;
    if (!terms.length) return true;
    const hay = [w.code, w.title, w.description, w.projectCode, w.projectName, w.requirementCode, w.assigneeName, w.type, ...(added.get(w.id!) ?? []).map(p => p.name)]
      .filter(Boolean).join(' ').toLowerCase();
    return terms.every(t => hay.includes(t));
  });
}

export function isOverdue(w: WorkItem, today = new Date()): boolean {
  if (!w.dueDate || w.status === 'Done') return false;
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return new Date(w.dueDate + 'T00:00:00') < t;
}

interface FormModel {
  title: string; projectId: string | null; type: string; status: WorkItemStatus; priority: WorkItemPriority;
  assigneeId: string | null; requirementId: string | null; estimateHours: number | null; loggedHours: number | null;
  startDate: string; dueDate: string; description: string;
}

@Component({
  selector: 'app-work-items-list',
  standalone: true,
  imports: [HmPipe, CommonModule, FormsModule, RouterModule, MarkdownEditorComponent, ReqAttachmentsComponent],
  templateUrl: './work-items-list.component.html',
  styleUrls: ['./work-items-list.component.scss']
})
export class WorkItemsListComponent implements OnInit {
  readonly auth = inject(AuthService);
  protected workItemsService = inject(WorkItemsService);
  /** The form's files: uploaded after the item itself is saved. */
  private files = viewChild(ReqAttachmentsComponent);
  /** The app is zoneless: plain fields changed after an await/timer don't re-render unless we say so. */
  private cdr = inject(ChangeDetectorRef);
  private projectsService = inject(ProjectsService);
  private requirementsService = inject(RequirementsService);
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly statuses = WORK_ITEM_STATUSES;
  readonly priorities = WORK_ITEM_PRIORITIES;
  readonly UNASSIGNED = UNASSIGNED;

  items: WorkItem[] = [];
  loading = true;
  loadError: string | null = null;
  rowError: string | null = null;

  projects: Project[] = [];
  requirements: Requirement[] = [];
  users: { id: string; name: string }[] = [];
  types: string[] = ['Task', 'Story', 'Bug'];
  /** itemId -> unfinished blockers (for the "waiting" badge). */
  waiting = new Map<string, number>();
  /** itemId -> people working on it besides the assignee. */
  added: AddedPeople = NO_ONE_ADDED;
  private memberships: WorkItemMembership[] = [];
  private deps: WorkItemDependency[] = [];
  private refreshAdded() { this.added = addedPeople(this.memberships, this.items); }
  addedNames(w: WorkItem) { return (this.added.get(w.id!) ?? []).map(p => p.name).join(', '); }
  /** Recompute badges from current item statuses (call after any status change). */
  private refreshWaiting() {
    const status = new Map(this.items.map(w => [w.id!, w.status as string]));
    this.waiting = waitingWithStatuses(this.deps, id => status.get(id));
  }

  filters: WorkItemFilters = { ...EMPTY_WI_FILTERS };

  // Grouping. Kept in the URL with "pending only", so a view can be bookmarked and survives a refresh.
  readonly groupOptions = GROUP_OPTIONS;
  groupBy: GroupBy = '';
  thenBy: GroupBy = '';
  private collapsed: ReadonlySet<string> = new Set();

  // Side panel form
  formOpen = false;
  editing: WorkItem | null = null;
  form: FormModel = this.blankForm();
  attempted = false;
  saving = false;
  formError: string | null = null;
  deletingId: string | null = null;
  statusBusyId: string | null = null;
  /** Opened from a work item's page (?edit=CODE&back=1): return there after saving or cancelling. */
  private returnToDetail: string | null = null;

  async ngOnInit() {
    await this.loadAll();
    this.applyDeepLink();
    this.cdr.markForCheck();
  }

  private async loadAll() {
    this.loading = true;
    this.loadError = null;
    const [items, projects, reqs, users, options, deps, members] = await Promise.allSettled([
      this.workItemsService.list(),
      this.projectsService.fetchProjects(),
      this.requirementsService.list(),
      firstValueFrom(this.http.get<any>(`${environment.apiUrl}/users?size=500`)),
      this.workItemsService.options(),
      this.workItemsService.dependencies(),
      this.workItemsService.memberships()
    ]);
    if (deps.status === 'fulfilled') this.deps = deps.value;
    if (items.status === 'fulfilled') this.items = items.value;
    else this.loadError = 'Could not load work items. Is the backend running?';
    if (members.status === 'fulfilled') this.memberships = members.value;
    else if (items.status === 'fulfilled') this.rowError = MEMBERS_FAILED;
    this.refreshWaiting();
    this.refreshAdded();
    if (projects.status === 'fulfilled') this.projects = [...projects.value].sort((a, b) => a.name.localeCompare(b.name));
    if (reqs.status === 'fulfilled') this.requirements = reqs.value;
    if (users.status === 'fulfilled') {
      const list = Array.isArray(users.value) ? users.value : users.value?.content ?? [];
      this.users = list.map((u: any) => ({ id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email }))
        .sort((a: any, b: any) => a.name.localeCompare(b.name));
    }
    if (options.status === 'fulfilled' && options.value.types?.length) this.types = options.value.types;
    this.loading = false;
  }

  /** ?new=1&projectId=PRJ-1&requirementId=REQ-2 opens a pre-filled form; ?edit=WI-123 opens that item; ?project=PRJ-1 filters. */
  private applyDeepLink() {
    const q = this.route.snapshot.queryParamMap;
    const byRef = (ref: string | null) => ref ? this.projects.find(p => p.id === ref || p.code === ref) : undefined;
    const filterProject = byRef(q.get('project'));
    if (filterProject) this.filters = { ...this.filters, project: filterProject.id! };
    this.groupBy = asGroupBy(q.get('group'));
    this.thenBy = this.groupBy ? asGroupBy(q.get('then')) : '';
    if (this.thenBy === this.groupBy) this.thenBy = '';
    if (q.get('pending')) this.filters = { ...this.filters, pending: true };
    if (q.get('new')) {
      this.openCreate();
      const p = byRef(q.get('projectId'));
      if (p) this.form.projectId = p.id!;
      const reqRef = q.get('requirementId');
      const r = reqRef ? this.requirements.find(x => x.id === reqRef || x.code === reqRef) : undefined;
      if (r) { this.form.projectId = r.projectId; this.form.requirementId = r.id!; }
    }
    const editRef = q.get('edit');
    const toEdit = editRef ? this.items.find(w => w.id === editRef || w.code === editRef) : undefined;
    if (toEdit) {
      this.openEdit(toEdit);
      if (q.get('back')) this.returnToDetail = toEdit.code ?? toEdit.id!;
    }
    // Drop the one-shot params so a refresh doesn't reopen the form.
    if (q.get('new') || q.get('edit')) {
      this.router.navigate([], { relativeTo: this.route, queryParams: { new: null, edit: null, back: null, projectId: null, requirementId: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  // ---------- view helpers ----------
  get visible(): WorkItem[] { return filterWorkItems(this.items, this.filters, this.added); }
  get filtersActive(): boolean { const f = this.filters; return !!(f.search.trim() || f.project || f.status || f.type || f.assignee || f.priority || f.pending); }
  countFor(status: string) { return this.items.filter(w => w.status === status).length; }
  setStatusFilter(s: string) { this.filters = { ...this.filters, status: this.filters.status === s ? '' : s };
    if (this.filters.status === 'Done' && this.filters.pending) this.setPending(false);   // the two exclude each other
  }
  clearFilters() { this.filters = { ...EMPTY_WI_FILTERS }; this.saveView(); }

  // ---------- grouping ----------
  private rowsKey: unknown[] = [];
  private rowsCache: ListRow[] = [];
  /** What the table shows. Recomputed only when something it depends on changed (this is read on every render). */
  get rows(): ListRow[] {
    const key = [this.items, this.added, JSON.stringify(this.filters), this.groupBy, this.thenBy, this.collapsed, todayIso()];
    if (key.some((v, i) => v !== this.rowsKey[i])) {
      this.rowsKey = key;
      this.rowsCache = groupRows(this.visible, this.groupBy, this.thenBy, this.collapsed, this.added, this.filters.assignee);
    }
    return this.rowsCache;
  }
  /** Daily scrum: unfinished work by project, then by person. */
  get isScrum() { return !!this.filters.pending && this.groupBy === 'project' && this.thenBy === 'assignee'; }

  toggleScrum() {
    if (this.isScrum) { this.setGroup('', ''); this.setPending(false); }
    else { this.setGroup('project', 'assignee'); this.setPending(true); }
  }
  setGroup(by: GroupBy, then: GroupBy) {
    this.groupBy = by;
    this.thenBy = by && then !== by ? then : '';
    this.collapsed = new Set();
    this.saveView();
  }
  setPending(on: boolean) {
    this.filters = { ...this.filters, pending: on, status: on && this.filters.status === 'Done' ? '' : this.filters.status };
    this.saveView();
  }
  isCollapsed(g: GroupHeader) { return this.collapsed.has(g.key); }
  toggleGroup(g: GroupHeader) {
    const next = new Set(this.collapsed);
    if (!next.delete(g.key)) next.add(g.key);
    this.collapsed = next;
  }
  get anyCollapsed() { return this.collapsed.size > 0; }
  /** Collapse to the top-level headings, or open everything. */
  toggleAll() {
    this.collapsed = this.anyCollapsed ? new Set()
      : new Set(this.rows.flatMap(r => r.group?.level === 0 ? [r.group.key] : []));
  }
  private saveView() {
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParamsHandling: 'merge',
      queryParams: { group: this.groupBy || null, then: this.thenBy || null, pending: this.filters.pending ? 1 : null } });
  }
  overdue(w: WorkItem) { return isOverdue(w); }
  overrun(w: WorkItem) { return w.estimateHours != null && w.loggedHours != null && w.loggedHours > w.estimateHours; }
  priorityLabel(p?: string) { return WORK_ITEM_PRIORITIES.find(x => x.value === p)?.label ?? p ?? ''; }
  statusClass(s?: string) { return 's-' + (s ?? 'To Do').toLowerCase().replace(/\s+/g, '-'); }

  /** Requirements of the project chosen in the form. */
  get formRequirements(): Requirement[] {
    return this.form.projectId ? this.requirements.filter(r => r.projectId === this.form.projectId) : [];
  }

  onFormProjectChange(projectId: string | null) {
    this.form.projectId = projectId;
    // A requirement from another project isn't allowed; clear it.
    if (this.form.requirementId && !this.formRequirements.some(r => r.id === this.form.requirementId)) this.form.requirementId = null;
  }

  // ---------- form ----------
  private blankForm(): FormModel {
    return { title: '', projectId: null, type: 'Task', status: 'To Do', priority: 'P2', assigneeId: null, requirementId: null,
             estimateHours: null, loggedHours: null, startDate: '', dueDate: '', description: '' };
  }

  openCreate() {
    this.editing = null;
    this.form = this.blankForm();
    if (this.filters.project) this.form.projectId = this.filters.project; // handy when already filtered to a project
    this.attempted = false;
    this.formError = null;
    this.formOpen = true;
  }

  openEdit(w: WorkItem) {
    this.editing = w;
    this.form = {
      title: w.title, projectId: w.projectId, type: w.type, status: w.status ?? 'To Do', priority: w.priority ?? 'P2',
      assigneeId: w.assigneeId ?? null, requirementId: w.requirementId ?? null, estimateHours: w.estimateHours ?? null,
      loggedHours: w.loggedHours ?? null, startDate: w.startDate ?? '', dueDate: w.dueDate ?? '', description: w.description ?? ''
    };
    // Keep a type that was removed from Administration selectable for this item.
    if (w.type && !this.types.includes(w.type)) this.types = [...this.types, w.type];
    this.attempted = false;
    this.formError = null;
    this.formOpen = true;
  }

  /** New work can go to anyone; existing work only moves within what the role allows (a lead's own team). */
  get assignableUsers() {
    const e = this.editing;
    return e ? this.users.filter(u => u.id === e.assigneeId || this.auth.canReassign(u.id)) : this.users;
  }

  closeForm() {
    this.formOpen = false;
    this.editing = null;
    if (this.returnToDetail) {
      const code = this.returnToDetail;
      this.returnToDetail = null;
      this.router.navigate(['/work-items/item', code]);
    }
  }

  get titleError() { return this.attempted && !this.form.title.trim() ? 'Give the work item a title.' : null; }
  get projectError() { return this.attempted && !this.form.projectId ? 'Choose a project.' : null; }
  get hoursError() {
    const bad = (h: number | null) => h != null && (h as any) !== '' && (isNaN(Number(h)) || Number(h) < 0);
    return this.attempted && (bad(this.form.estimateHours) || bad(this.form.loggedHours)) ? "Hours can't be negative." : null;
  }

  get datesError() {
    const f = this.form;
    return this.attempted && f.startDate && f.dueDate && f.startDate > f.dueDate ? 'Start date must be on or before the due date.' : null;
  }

  private payload(): WorkItem {
    const f = this.form;
    const num = (h: number | null) => h === null || (h as any) === '' ? null : Number(h);
    return {
      projectId: f.projectId!, title: f.title.trim(), type: f.type, status: f.status, priority: f.priority,
      assigneeId: f.assigneeId, requirementId: f.requirementId,
      estimateHours: num(f.estimateHours), loggedHours: num(f.loggedHours),
      startDate: f.startDate || null, dueDate: f.dueDate || null, description: f.description.trim() || null
    };
  }

  async save() {
    this.attempted = true;
    if (this.titleError || this.projectError || this.hoursError || this.datesError) return;
    this.saving = true;
    this.formError = null;
    try {
      let saved: WorkItem;
      if (this.editing?.id) {
        saved = await this.workItemsService.update(this.editing.id, this.payload());
        this.items = this.items.map(w => w.id === saved.id ? saved : w);
      } else {
        saved = await this.workItemsService.create(this.payload());
        this.items = [saved, ...this.items];
      }
      const filesError = this.files()?.hasChanges() ? await this.files()!.commit(saved.id!) : null;
      if (filesError) {
        // It exists now, so saving again must update it and retry the files, not create it twice.
        this.editing = saved;
        this.formError = `${saved.code} was saved, but its files were not: ${filesError}`;
        return;
      }
      this.closeForm();
    } catch (err) {
      this.formError = (err as HttpErrorResponse)?.error?.message || 'Could not save the work item.';
    } finally {
      this.saving = false;
      this.refreshWaiting();
      this.refreshAdded();
      this.cdr.markForCheck();
    }
  }

  async remove(w: WorkItem) {
    if (!w.id) return;
    if (!confirm(`Delete ${w.code} "${w.title}"? This can't be undone. It stays in the project's activity log.`)) return;
    this.deletingId = w.id;
    this.rowError = null;
    try {
      await this.workItemsService.delete(w.id);
      this.items = this.items.filter(x => x.id !== w.id);
      if (this.editing?.id === w.id) {
        this.returnToDetail = null; // its page no longer exists; stay on the list
        this.closeForm();
      }
    } catch (err) {
      this.rowError = (err as HttpErrorResponse)?.error?.message || `Could not delete ${w.code}.`;
    } finally {
      this.deletingId = null;
      this.cdr.markForCheck();
    }
  }

  /** Inline status change: optimistic, rolled back if the server refuses. */
  async changeStatus(w: WorkItem, status: WorkItemStatus) {
    if (!w.id || w.status === status) return;
    const previous = w.status;
    this.items = this.items.map(x => x.id === w.id ? { ...x, status } : x);
    this.statusBusyId = w.id;
    this.rowError = null;
    try {
      const saved = await this.workItemsService.changeStatus(w.id, status);
      this.items = this.items.map(x => x.id === saved.id ? saved : x);
    } catch (err) {
      this.items = this.items.map(x => x.id === w.id ? { ...x, status: previous } : x);
      this.rowError = (err as HttpErrorResponse)?.error?.message || `Could not update ${w.code}.`;
    } finally {
      this.statusBusyId = null;
      this.refreshWaiting();
      this.cdr.markForCheck();
    }
  }

  trackRow(_: number, r: ListRow) { return r.id; }
}
