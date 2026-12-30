import { Component, computed, effect, inject, signal } from '@angular/core';
import { AuthService } from '../../auth/auth.service';
import { HmPipe } from '../../components/hm/hm.pipe';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { ProjectsService } from '../../projects/projects.service';
import { RequirementsService } from '../../requirements/requirements.service';
import { WORK_ITEM_STATUSES, WorkItem, WorkItemsService } from '../work-items.service';
import { isOverdue } from '../work-items-list/work-items-list.component';

/**
 * Work items for the open project (route data scope: 'project') or requirement (scope: 'requirement').
 * Used by the project's "Work Items" tab and the requirement's "Work breakdown" tab.
 */
@Component({
  selector: 'app-linked-work-items',
  standalone: true,
  imports: [HmPipe, CommonModule, RouterModule],
  template: `
    <div class="panel" *ngIf="ref() as r">
      <div class="head">
        <div>
          <h3>{{ scope === 'requirement' ? 'Work breakdown' : 'Work items' }} <span class="count">{{ items().length }}</span></h3>
          <div class="progress" *ngIf="items().length">
            <div class="bar"><div [style.width.%]="donePct()" [class.full]="donePct() === 100"></div></div>
            <span>{{ doneCount() }} of {{ items().length }} done</span>
            <span *ngFor="let s of openCounts()" class="sc" [ngClass]="'s-' + s.status.toLowerCase().replace(' ', '-')">{{ s.count }} {{ s.status }}</span>
          </div>
        </div>
        <div class="btns">
          <a class="btn" routerLink="/work-items/kanban" [queryParams]="{ project: r.projectCode }"><i class="pi pi-th-large"></i> Board</a>
          <a class="btn" routerLink="/work-items/timeline" [queryParams]="{ project: r.projectCode }"><i class="pi pi-calendar"></i> Timeline</a>
          <a class="btn" routerLink="/work-items/wbs-tree" [queryParams]="{ project: r.projectCode }"><i class="pi pi-sitemap"></i> WBS</a>
          <a class="btn" routerLink="/work-items/list" [queryParams]="{ project: r.projectCode }">Open in Work Items</a>
          <a *ngIf="scope === 'requirement'" class="btn" routerLink="/work-items/authoring" [queryParams]="{ mode: 'batch', requirementId: r.code }">
            <i class="pi pi-list"></i> Break down</a>
          <a class="btn primary" routerLink="/work-items/list"
             [queryParams]="scope === 'requirement' ? { new: 1, requirementId: r.code } : { new: 1, projectId: r.projectCode }">
            <i class="pi pi-plus"></i> Add work item</a>
        </div>
      </div>

      <div class="error" *ngIf="error()"><i class="pi pi-exclamation-circle"></i> {{ error() }} <a (click)="load()">Retry</a></div>
      <div class="empty" *ngIf="loading()"><i class="pi pi-spin pi-spinner"></i> Loading work items…</div>
      <div class="empty" *ngIf="!loading() && !error() && !items().length">
        {{ scope === 'requirement' ? 'This requirement hasn\\'t been broken down into work items yet.' : 'No work items in this project yet.' }}
      </div>

      <table *ngIf="!loading() && items().length">
        <thead><tr><th>Item</th><th>Title</th><th>Assignee</th><th>Status</th><th class="num">{{ auth.seesAllHours() ? 'Hours' : 'Your hours' }}</th><th>Due</th></tr></thead>
        <tbody>
          <tr *ngFor="let w of items()">
            <td><span class="type" [attr.data-type]="w.type">{{ w.type }}</span><div class="code">{{ w.code }}</div></td>
            <td>
              <a class="title" [routerLink]="['/work-items/item', w.code]">{{ w.title }}</a>
              <div class="req" *ngIf="scope === 'project' && w.requirementCode"><a [routerLink]="['/requirements', w.requirementCode]">{{ w.requirementCode }}</a></div>
            </td>
            <td>{{ w.assigneeName || '—' }}</td>
            <td><span class="status" [ngClass]="'s-' + (w.status || 'To Do').toLowerCase().replace(' ', '-')">{{ w.status }}</span></td>
            <td class="num" [class.over]="w.loggedHours != null && w.estimateHours != null && w.loggedHours > w.estimateHours">
              {{ w.estimateHours != null || w.loggedHours != null ? (w.loggedHours | hm) + ' / ' + (w.estimateHours | hm:'—') : '—' }}
            </td>
            <td [class.overdue]="overdue(w)">{{ w.dueDate ? (w.dueDate | date:'MMM d') : '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  `,
  styles: [`
    .panel { margin-top: 8px; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
    h3 { margin: 0; font-size: 15px; color: #0f172a; display: flex; align-items: center; gap: 8px; }
    .count { background: #e0e7ff; color: #4338ca; font-size: 11px; padding: 1px 8px; border-radius: 10px; }
    .progress { display: flex; align-items: center; gap: 10px; margin-top: 8px; font-size: 12px; color: #64748b; flex-wrap: wrap; }
    .bar { width: 140px; height: 6px; background: #f1f5f9; border-radius: 3px; overflow: hidden; }
    .bar div { height: 100%; background: #6366f1; } .bar div.full { background: #16a34a; }
    .sc { font-weight: 600; }
    .btns { display: flex; gap: 8px; }
    .btn { display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 6px; font-size: 13px; font-weight: 600; text-decoration: none;
      border: 1px solid #e2e8f0; color: #334155; background: #fff; white-space: nowrap; }
    .btn.primary { background: #4338ca; border-color: #4338ca; color: #fff; }
    .error { font-size: 13px; color: #b91c1c; margin-bottom: 12px; } .error a { cursor: pointer; color: #4f46e5; margin-left: 6px; }
    .empty { font-size: 13px; color: #64748b; padding: 24px 0; text-align: center; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { text-align: left; font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase; padding: 8px; border-bottom: 1px solid #e2e8f0; }
    td { padding: 9px 8px; border-bottom: 1px solid #f1f5f9; vertical-align: top; color: #0f172a; }
    .num { text-align: right; white-space: nowrap; } td.over { color: #dc2626; font-weight: 700; } td.overdue { color: #dc2626; font-weight: 600; }
    .type { font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; background: #e0e7ff; color: #3730a3; text-transform: uppercase; }
    .type[data-type="Bug"] { background: #fee2e2; color: #b91c1c; } .type[data-type="Story"] { background: #dcfce7; color: #166534; }
    .code { font-size: 11px; font-weight: 700; color: #64748b; margin-top: 3px; }
    .title { font-weight: 600; color: #0f172a; text-decoration: none; } .title:hover { color: #4338ca; text-decoration: underline; }
    .req a { font-size: 11px; color: #4f46e5; font-weight: 600; text-decoration: none; }
    .status { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 10px; background: #f1f5f9; }
    .s-to-do { color: #475569; } .s-in-progress { color: #4338ca; } .s-in-review { color: #7c3aed; } .s-blocked { color: #dc2626; } .s-done { color: #15803d; }
  `]
})
export class LinkedWorkItemsComponent {
  readonly auth = inject(AuthService);
  private workItemsService = inject(WorkItemsService);
  private projectsService = inject(ProjectsService);
  private requirementsService = inject(RequirementsService);
  readonly scope: 'project' | 'requirement' = inject(ActivatedRoute).snapshot.data['scope'] ?? 'project';

  /** What we're showing items for, normalised: id plus the codes used for links. */
  ref = computed(() => {
    if (this.scope === 'requirement') {
      const r = this.requirementsService.current();
      return r?.id ? { id: r.id, code: r.code, projectCode: r.projectCode } : null;
    }
    const p = this.projectsService.current();
    return p?.id ? { id: p.id, code: p.code, projectCode: p.code } : null;
  });

  items = signal<WorkItem[]>([]);
  loading = signal(false);
  error = signal<string | null>(null);

  doneCount = computed(() => this.items().filter(w => w.status === 'Done').length);
  donePct = computed(() => this.items().length ? (this.doneCount() / this.items().length) * 100 : 0);
  openCounts = computed(() => WORK_ITEM_STATUSES.filter(s => s !== 'Done')
    .map(status => ({ status, count: this.items().filter(w => w.status === status).length }))
    .filter(x => x.count > 0));

  constructor() {
    let lastId = '';
    effect(() => {
      const id = this.ref()?.id ?? '';
      if (!id || id === lastId) return;
      lastId = id;
      this.load();
    });
  }

  async load() {
    const r = this.ref();
    if (!r) return;
    this.loading.set(true);
    this.error.set(null);
    try {
      this.items.set(await this.workItemsService.list(this.scope === 'requirement' ? { requirementId: r.id } : { projectId: r.id }));
    } catch (err) {
      this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not load work items.');
    } finally {
      this.loading.set(false);
    }
  }

  overdue(w: WorkItem) { return isOverdue(w); }
}
