import { Component, OnInit, WritableSignal, computed, inject, signal } from '@angular/core';
import { DurationInputComponent, durationProblem } from '../../components/duration-input/duration-input.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivitySelectComponent } from '../../timesheets/activity-select.component';
import { WorkActivitiesService } from '../../timesheets/work-activities.service';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WorkItemStatus, WorkItemsService } from '../../work-items/work-items.service';
import { MyWorkItem, MyWorkService } from '../my-work.service';
import * as F from '../my-work-format';

type Tab = 'active' | WorkItemStatus | 'all';
type Sort = 'due' | 'priority' | 'updated';

/** Every work item assigned to me, filterable, with inline status changes and time logging. Filters live in the URL. */
@Component({
  selector: 'app-tasks',
  standalone: true,
  imports: [ActivitySelectComponent, DurationInputComponent, CommonModule, FormsModule, RouterModule],
  templateUrl: './tasks.component.html',
  styleUrls: ['./tasks.component.scss']
})
export class TasksComponent implements OnInit {
  private myWork = inject(MyWorkService);
  private workItems = inject(WorkItemsService);
  readonly acts = inject(WorkActivitiesService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly F = F;
  readonly statuses = WORK_ITEM_STATUSES;
  readonly priorities = WORK_ITEM_PRIORITIES;
  readonly tabs: { key: Tab; label: string }[] = [
    { key: 'active', label: 'All open' }, { key: 'In Progress', label: 'In Progress' }, { key: 'To Do', label: 'To Do' },
    { key: 'In Review', label: 'In Review' }, { key: 'Blocked', label: 'Blocked' }, { key: 'Done', label: 'Done' }, { key: 'all', label: 'Everything' }
  ];

  items = signal<MyWorkItem[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  busy = signal<string | null>(null);
  rowError = signal<{ id: string; message: string } | null>(null);
  logFor = signal<string | null>(null);
  logHours = signal<number | null>(null);
  logNote = signal('');
  logActivity = signal('');

  tab = signal<Tab>('active');
  project = signal('');
  priority = signal('');
  q = signal('');
  sort = signal<Sort>('due');

  projects = computed(() => {
    const m = new Map<string, string>();
    for (const i of this.items()) m.set(i.projectId, i.projectName || i.projectCode || i.projectId);
    return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  });

  /** Items matching project/priority/search, before the status tab. */
  private filtered = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.items().filter(i => (!this.project() || i.projectId === this.project())
      && (!this.priority() || i.priority === this.priority())
      && (!q || i.title.toLowerCase().includes(q) || i.code.toLowerCase().includes(q) || (i.description ?? '').toLowerCase().includes(q)));
  });

  counts = computed(() => {
    const c: Record<string, number> = Object.fromEntries(this.tabs.map(t => [t.key, 0]));
    for (const i of this.filtered()) {
      c[i.status]++;
      c['all']++;
      if (i.status !== 'Done') c['active']++;
    }
    return c;
  });

  rows = computed(() => {
    const t = this.tab();
    const list = this.filtered().filter(i => t === 'all' ? true : t === 'active' ? i.status !== 'Done' : i.status === t);
    const due = (i: MyWorkItem) => i.dueDate ?? '9999-12-31';
    const cmp: Record<Sort, (a: MyWorkItem, b: MyWorkItem) => number> = {
      due: (a, b) => due(a).localeCompare(due(b)) || a.priority.localeCompare(b.priority),
      priority: (a, b) => a.priority.localeCompare(b.priority) || due(a).localeCompare(due(b)),
      updated: (a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')
    };
    return [...list].sort(cmp[this.sort()]);
  });

  summary = computed(() => {
    const open = this.items().filter(i => i.status !== 'Done');
    const remaining = open.reduce((s, i) => s + (i.estimateHours != null ? Math.max(0, i.estimateHours - (i.loggedHours ?? 0)) : 0), 0);
    return {
      remaining,
      overdue: open.filter(i => i.overdue).length,
      waiting: open.filter(i => i.waitingOn.length > 0).length,
      blockingOthers: open.filter(i => i.blocking.length > 0).length
    };
  });

  async ngOnInit() {
    const p = this.route.snapshot.queryParamMap;
    const tab = p.get('tab') as Tab | null;
    if (tab && this.tabs.some(t => t.key === tab)) this.tab.set(tab);
    this.project.set(p.get('project') ?? '');
    this.priority.set(p.get('priority') ?? '');
    this.q.set(p.get('q') ?? '');
    const sort = p.get('sort') as Sort | null;
    if (sort === 'due' || sort === 'priority' || sort === 'updated') this.sort.set(sort);
    await this.load();
  }

  async load() {
    try {
      this.items.set(await this.myWork.items());
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load your tasks.'));
    } finally {
      this.loading.set(false);
    }
  }

  set(key: 'tab' | 'project' | 'priority' | 'q' | 'sort', value: string) {
    const target: Record<typeof key, WritableSignal<string>> = {
      tab: this.tab as WritableSignal<string>, project: this.project, priority: this.priority, q: this.q, sort: this.sort as WritableSignal<string>
    };
    target[key].set(value);
    const defaults: Record<string, string> = { tab: 'active', project: '', priority: '', q: '', sort: 'due' };
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { [key]: value === defaults[key] ? null : value }, queryParamsHandling: 'merge'
    });
  }

  clearFilters() {
    this.project.set(''); this.priority.set(''); this.q.set('');
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { project: null, priority: null, q: null }, queryParamsHandling: 'merge' });
  }

  async setStatus(item: MyWorkItem, status: WorkItemStatus) {
    if (status === item.status) return;
    await this.run(item, () => this.workItems.changeStatus(item.id, status));
  }

  openLog(item: MyWorkItem) {
    this.logFor.set(this.logFor() === item.id ? null : item.id);
    this.logHours.set(null);
    this.logNote.set('');
    this.logActivity.set('');
    this.rowError.set(null);
  }

  async log(item: MyWorkItem) {
    const h = this.logHours();
    const problem = durationProblem(h) ?? this.acts.missing(item.projectId, this.logActivity());
    if (problem) { this.rowError.set({ id: item.id, message: problem }); return; }
    const ok = await this.run(item, () => this.workItems.logTime(item.id, { date: F.todayIso(), hours: h!, note: this.logNote().trim() || null, activityId: this.logActivity() || null }));
    if (ok) this.logFor.set(null);
  }

  private async run(item: MyWorkItem, action: () => Promise<unknown>) {
    this.busy.set(item.id);
    this.rowError.set(null);
    try {
      await action();
      await this.load();
      return true;
    } catch (err) {
      this.rowError.set({ id: item.id, message: F.errorMessage(err) });
      await this.load();   // put a select back to the stored status
      return false;
    } finally {
      this.busy.set(null);
    }
  }

  progress(i: MyWorkItem) {
    return i.estimateHours ? Math.min(100, Math.round((i.loggedHours ?? 0) / i.estimateHours * 100)) : 0;
  }
}
