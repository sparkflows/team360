import { Component, computed, effect, inject, signal } from '@angular/core';
import { hours as fmtHours } from '../../../my-work/my-work-format';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { ProjectActivityEntry, ProjectsService } from '../../projects.service';

type Filter = 'all' | 'project' | 'expenses';

interface FeedItem {
  key: string;
  at: string;
  icon: string;
  tone: 'neutral' | 'add' | 'edit' | 'delete';
  title: string;
  detail?: string;
  changes?: { field: string; from: string; to: string }[];
  isExpense: boolean;
  isProject: boolean;
  /** Extra one-line status, e.g. criteria progress after a verification. */
  progress?: string;
  /** Verifications an edit cleared (reworded/removed criteria). */
  cleared?: string[];
}

const FIELD_LABELS: Record<string, string> = {
  // expense fields
  date: 'Date', amount: 'Amount', category: 'Category', vendor: 'Vendor', description: 'Description',
  // project fields
  name: 'Name', status: 'Status', company: 'Company', sponsor: 'Sponsor', tier: 'Tier', methodology: 'Methodology',
  sprintWeeks: 'Sprint length', startDate: 'Kickoff date', endDate: 'Target completion', techTags: 'Tech tags',
  budget: 'Budget', accountingModel: 'Accounting model', estimatedHours: 'Estimated hours',
  overrunThresholdPercent: 'Overrun threshold', teams: 'Teams', activities: 'Timesheet activities',
  // requirement fields
  project: 'Project', title: 'Title', priority: 'Priority', source: 'Requested by', targetDate: 'Target date',
  acceptanceCriteria: 'Acceptance criteria',
  // work item fields
  type: 'Type', assignee: 'Assignee', requirement: 'Requirement', estimateHours: 'Estimate', loggedHours: 'Logged hours', dueDate: 'Due date',
  // time entry fields
  hours: 'Hours', note: 'Note', workItem: 'Work item'
};
const TIER_NAMES: Record<string, string> = { T1: 'Tier 1', T2: 'Tier 2', T3: 'Tier 3' };
const MONEY_FIELDS = new Set(['amount', 'budget']);
const DATE_FIELDS = new Set(['date', 'startDate', 'endDate', 'targetDate', 'dueDate']);
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** Formats a logged value for display (amounts as currency, dates readable, empties as —). */
export function formatValue(field: string, v: string | null | undefined): string {
  if (v == null || v === '') return '—';
  if (MONEY_FIELDS.has(field)) { const n = Number(v); return isNaN(n) ? v : usd.format(n); }
  if (field === 'tier') return TIER_NAMES[v] ?? v;
  if (field === 'overrunThresholdPercent') return `${v}%`;
  if (field === 'estimatedHours' || field === 'hours') { const n = Number(v); return isNaN(n) ? v : fmtHours(n); }
  if (field === 'sprintWeeks') return `${v} week${v === '1' ? '' : 's'}`;
  if (field === 'loggedHours' || field === 'estimateHours') { const n = Number(v); return isNaN(n) ? `${v}h` : fmtHours(n); }
  if (DATE_FIELDS.has(field)) {
    const d = new Date(v + 'T00:00:00');
    return isNaN(d.getTime()) ? v : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  return v;
}

function changeList(a: ProjectActivityEntry) {
  return Object.entries(a.details?.changes ?? {}).map(([field, c]) => ({
    field: FIELD_LABELS[field] ?? field,
    from: formatValue(field, c?.from),
    to: formatValue(field, c?.to)
  }));
}

/** "2 of 4 criteria verified" line for criterion events. */
function progress(a: ProjectActivityEntry): Partial<FeedItem> {
  const d = a.details as any;
  return d?.criteriaCount != null ? { progress: `${d.verifiedCount} of ${d.criteriaCount} criteria verified` } : {};
}

export function toFeedItem(a: ProjectActivityEntry): FeedItem {
  const base = { key: a.id, at: a.at, title: a.summary, isExpense: a.type.startsWith('EXPENSE_'), isProject: a.type.startsWith('PROJECT_') || a.type.startsWith('REQUIREMENT_') || a.type.startsWith('WORK_ITEM_') || a.type.startsWith('BUILD_') };
  switch (a.type) {
    case 'PROJECT_CREATED': {
      const snap = (a.details as any)?.project ?? {};
      const bits = [snap.company, TIER_NAMES[snap.tier] ?? snap.tier, snap.budget != null ? formatValue('budget', snap.budget) + ' budget' : null];
      return { ...base, icon: 'pi-flag', tone: 'add', detail: bits.filter(Boolean).join(' · ') || undefined };
    }
    case 'PROJECT_UPDATED':
      return { ...base, icon: 'pi-file-edit', tone: 'edit', changes: changeList(a) };
    case 'PROJECT_STATUS_CHANGED':
      return { ...base, icon: (a.details?.changes as any)?.status?.to === 'Active' ? 'pi-play' : 'pi-pause', tone: 'edit', changes: changeList(a) };
    case 'EXPENSE_CREATED':
      return { ...base, icon: 'pi-plus', tone: 'add', detail: a.details?.expense?.description ?? undefined };
    case 'EXPENSE_DELETED':
      return { ...base, icon: 'pi-trash', tone: 'delete', detail: a.details?.expense?.description ?? undefined };
    case 'EXPENSE_UPDATED':
      return { ...base, icon: 'pi-pencil', tone: 'edit', changes: changeList(a) };
    case 'REQUIREMENT_CREATED':
      return { ...base, icon: 'pi-file-plus', tone: 'add' };
    case 'REQUIREMENT_UPDATED':
      return { ...base, icon: 'pi-file-edit', tone: 'edit', changes: changeList(a), cleared: (a.details as any)?.verificationsCleared ?? undefined };
    case 'REQUIREMENT_STATUS_CHANGED': {
      const to = (a.details?.changes as any)?.status?.to;
      return {
        ...base,
        icon: to === 'Approved' ? 'pi-check-circle' : to === 'Declined' ? 'pi-times-circle' : to === 'In Review' ? 'pi-send' : 'pi-undo',
        tone: to === 'Approved' ? 'add' : to === 'Declined' ? 'delete' : 'edit',
        detail: (a.details as any)?.note ?? undefined,
        changes: changeList(a)
      };
    }
    case 'REQUIREMENT_CRITERION_VERIFIED':
      return { ...base, icon: 'pi-check-square', tone: 'add', detail: (a.details as any)?.note ?? undefined, ...progress(a) };
    case 'REQUIREMENT_CRITERION_NOTE':
      return { ...base, icon: 'pi-comment', tone: 'edit', detail: (a.details as any)?.note ?? undefined, ...progress(a) };
    case 'REQUIREMENT_CRITERION_UNVERIFIED':
      return { ...base, icon: 'pi-stop', tone: 'edit', ...progress(a) };
    case 'WORK_ITEM_CREATED':
      return { ...base, icon: 'pi-plus-circle', tone: 'add' };
    case 'WORK_ITEM_UPDATED': {
      const to = (a.details?.changes as any)?.status?.to;
      return { ...base, icon: to === 'Done' ? 'pi-check-circle' : 'pi-pencil', tone: to === 'Done' ? 'add' : 'edit', changes: changeList(a) };
    }
    case 'REQUIREMENT_COMMENTED':
    case 'WORK_ITEM_COMMENTED':
      return { ...base, icon: 'pi-comment', tone: 'neutral', detail: (a.details as any)?.comment ?? undefined };
    case 'WORK_ITEM_TIME_LOGGED':
      return { ...base, icon: 'pi-clock', tone: 'add', detail: (a.details as any)?.note ?? undefined, changes: changeList(a) };
    case 'WORK_ITEM_TIME_UPDATED':
      return { ...base, icon: 'pi-clock', tone: 'edit', changes: changeList(a) };
    case 'WORK_ITEM_TIME_REMOVED':
      return { ...base, icon: 'pi-clock', tone: 'delete', changes: changeList(a) };
    case 'WORK_ITEM_MEMBER_ADDED':
      return { ...base, icon: 'pi-user-plus', tone: 'add' };
    case 'WORK_ITEM_MEMBER_REMOVED':
      return { ...base, icon: 'pi-user-minus', tone: 'neutral' };
    case 'WORK_ITEM_DEPENDENCY_ADDED':
      return { ...base, icon: 'pi-link', tone: 'edit' };
    case 'WORK_ITEM_DEPENDENCY_REMOVED':
      return { ...base, icon: 'pi-link', tone: 'delete' };
    case 'WORK_ITEM_ESTIMATES_REVEALED':
      return { ...base, icon: 'pi-eye', tone: 'edit' };
    case 'WORK_ITEM_ESTIMATE_ACCEPTED':
      return { ...base, icon: 'pi-check-circle', tone: 'add' };
    case 'WORK_ITEM_ESTIMATE_REVOTE':
      return { ...base, icon: 'pi-replay', tone: 'neutral' };
    case 'WORK_ITEM_MOVED':
      return { ...base, icon: 'pi-arrow-right-arrow-left', tone: 'edit' };
    case 'WORK_ITEM_DELETED':
      return { ...base, icon: 'pi-trash', tone: 'delete' };
    case 'WORK_ITEM_ATTACHMENT_ADDED':
    case 'REQUIREMENT_ATTACHMENT_ADDED':
      return { ...base, icon: 'pi-paperclip', tone: 'add', detail: ((a.details as any)?.files ?? []).join(', ') || undefined };
    case 'WORK_ITEM_ATTACHMENT_REMOVED':
    case 'REQUIREMENT_ATTACHMENT_REMOVED':
      return { ...base, icon: 'pi-paperclip', tone: 'delete' };
    case 'BUILD_CREATED':
      return { ...base, icon: 'pi-box', tone: 'add' };
    case 'BUILD_UPDATED':
      return { ...base, icon: 'pi-box', tone: 'edit', changes: changeList(a) };
    case 'BUILD_DELETED':
      return { ...base, icon: 'pi-box', tone: 'delete' };
    case 'REQUIREMENT_MOVED':
      return { ...base, icon: 'pi-file-export', tone: 'edit' };
    case 'REQUIREMENT_DELETED':
      return { ...base, icon: 'pi-file-excel', tone: 'delete' };
    default:
      return { ...base, icon: 'pi-info-circle', tone: 'neutral' };
  }
}

import { AuthService } from '../../../auth/auth.service';
@Component({
  selector: 'app-project-activity',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
    <div class="panel" *ngIf="project() as p">
      <div class="head">
        <h3>Activity</h3>
        <div class="filters">
          <button [class.active]="filter() === 'all'" (click)="filter.set('all')">All</button>
          <button [class.active]="filter() === 'project'" (click)="filter.set('project')">Project</button>
          @if (auth.seesBudgets()) { <button [class.active]="filter() === 'expenses'" (click)="filter.set('expenses')">Expenses</button> }
          <button class="icon" (click)="load()" [disabled]="loading()" title="Refresh" aria-label="Refresh">
            <i class="pi pi-sync" [class.pi-spin]="loading()"></i>
          </button>
        </div>
      </div>

      <div class="error" *ngIf="error()"><i class="pi pi-exclamation-circle"></i> {{ error() }} <a (click)="load()">Retry</a></div>

      <ul class="feed" *ngIf="visible().length">
        <li *ngFor="let e of visible()">
          <span class="dot" [ngClass]="e.tone"><i class="pi" [ngClass]="e.icon"></i></span>
          <div class="body">
            <strong>{{ e.title }}</strong>
            <div class="detail" *ngIf="e.detail">{{ e.detail }}</div>
            <ul class="changes" *ngIf="e.changes?.length">
              <li *ngFor="let c of e.changes">
                <span class="f">{{ c.field }}</span>
                <span class="from">{{ c.from }}</span> <i class="pi pi-arrow-right"></i> <span class="to">{{ c.to }}</span>
              </li>
            </ul>
            <div class="prog" *ngIf="e.progress">{{ e.progress }}</div>
            <div class="cleared" *ngIf="e.cleared?.length"><i class="pi pi-info-circle"></i> Verification cleared (criterion reworded or removed): {{ e.cleared!.join('; ') }}</div>
            <div class="time" [title]="e.at | date:'full'">{{ e.at | date:'medium' }}</div>
          </div>
        </li>
      </ul>

      <div class="empty" *ngIf="!loading() && !visible().length">
        {{ filter() === 'expenses' ? 'No expense changes recorded yet.' : filter() === 'project' ? 'No project changes recorded yet.' : 'No activity yet.' }}
        <a *ngIf="filter() === 'expenses'" routerLink="../budget">Go to Budget & Spend</a>
      </div>

      <p class="note">
        {{ auth.seesBudgets() ? 'Project and expense' : 'Project' }} changes are logged with before/after values. Changes made before logging was added only show
        as creation and last-update times, and entries don't record who made the change yet.
      </p>
    </div>
  `,
  styles: [`
    .panel { margin-top: 8px; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; }
    .head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
    h3 { margin: 0; font-size: 15px; color: #0f172a; }
    .filters { display: flex; gap: 6px; }
    .filters button { border: 1px solid #e2e8f0; background: #fff; color: #475569; font-size: 12px; font-weight: 600; padding: 5px 12px; border-radius: 14px; cursor: pointer; font-family: inherit; }
    .filters button.active { background: #eef2ff; border-color: #c7d2fe; color: #3730a3; }
    .filters button.icon { border-radius: 6px; padding: 5px 8px; }
    .filters button:disabled { cursor: default; opacity: 0.7; }
    .error { font-size: 13px; color: #b91c1c; margin-bottom: 12px; }
    .error a, .empty a { cursor: pointer; color: #4f46e5; margin-left: 6px; text-decoration: none; font-weight: 600; }
    .feed { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 18px; }
    .feed > li { display: flex; gap: 12px; }
    .dot { width: 30px; height: 30px; flex-shrink: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: #eef2ff; }
    .dot i { font-size: 13px; color: #4f46e5; }
    .dot.add { background: #dcfce7; } .dot.add i { color: #15803d; }
    .dot.edit { background: #fef3c7; } .dot.edit i { color: #b45309; }
    .dot.delete { background: #fee2e2; } .dot.delete i { color: #dc2626; }
    .body { min-width: 0; }
    strong { font-size: 13px; color: #0f172a; }
    .detail { font-size: 12px; color: #475569; margin-top: 2px; }
    .changes { list-style: none; margin: 6px 0 0; padding: 8px 10px; background: #f8fafc; border-radius: 6px; font-size: 12px; display: flex; flex-direction: column; gap: 4px; }
    .changes .f { display: inline-block; min-width: 84px; color: #64748b; font-weight: 600; }
    .changes .from { color: #94a3b8; text-decoration: line-through; }
    .changes .to { color: #0f172a; font-weight: 600; }
    .changes i { font-size: 9px; color: #94a3b8; margin: 0 4px; }
    .time { font-size: 11px; color: #94a3b8; margin-top: 4px; }
    .prog { font-size: 12px; color: #166534; margin-top: 3px; }
    .cleared { font-size: 12px; color: #92400e; background: #fffbeb; border-radius: 4px; padding: 4px 8px; margin-top: 4px; }
    .empty { font-size: 13px; color: #64748b; padding: 12px 0; }
    .note { margin: 20px 0 0; font-size: 12px; color: #94a3b8; }
  `]
})
export class ActivityComponent {
  readonly auth = inject(AuthService);
  private projectsService = inject(ProjectsService);
  project = this.projectsService.current;

  logged = signal<ProjectActivityEntry[]>([]);
  loading = signal(false);
  error = signal<string | null>(null);
  filter = signal<Filter>('all');

  /** Logged events plus the project's own created/last-updated timestamps, newest first. */
  items = computed<FeedItem[]>(() => {
    const p = this.project();
    if (!p) return [];
    const logged = this.logged();
    const list: FeedItem[] = logged.map(toFeedItem);
    // Projects from before logging existed only have timestamps; show those unless real entries cover them.
    const hasLoggedCreate = logged.some(a => a.type === 'PROJECT_CREATED');
    const hasLoggedEdit = logged.some(a => a.type === 'PROJECT_UPDATED' || a.type === 'PROJECT_STATUS_CHANGED');
    if (!hasLoggedEdit && p.updatedAt && p.updatedAt !== p.createdAt) {
      list.push({ key: 'updated', at: p.updatedAt, icon: 'pi-file-edit', tone: 'neutral', title: 'Project details last updated', detail: `Current status: ${p.status}`, isExpense: false, isProject: true });
    }
    if (!hasLoggedCreate && p.createdAt) {
      list.push({ key: 'created', at: p.createdAt, icon: 'pi-flag', tone: 'neutral', title: 'Project created', detail: `${p.code} · ${p.name}`, isExpense: false, isProject: true });
    }
    return list.sort((a, b) => b.at.localeCompare(a.at));
  });

  visible = computed(() => {
    const f = this.filter();
    return f === 'expenses' ? this.items().filter(i => i.isExpense)
         : f === 'project' ? this.items().filter(i => i.isProject)
         : this.items();
  });

  constructor() {
    // Reload when the project changes, or when it's updated in place (e.g. Activate in the header).
    let lastKey = '';
    effect(() => {
      const p = this.project();
      const key = p?.id ? `${p.id}@${p.updatedAt ?? ''}` : '';
      if (!key || key === lastKey) return;
      lastKey = key;
      this.load();
    });
  }

  async load() {
    const id = this.project()?.id;
    if (!id) return;
    this.loading.set(true);
    this.error.set(null);
    try {
      this.logged.set(await this.projectsService.listActivity(id));
    } catch (err) {
      this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not load activity.');
    } finally {
      this.loading.set(false);
    }
  }
}
