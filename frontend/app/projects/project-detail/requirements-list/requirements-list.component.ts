import { Component, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { ProjectsService } from '../../projects.service';
import { PRIORITIES, Requirement, RequirementsService } from '../../../requirements/requirements.service';
import { markdownPreviewLines } from '../../../components/markdown/markdown';

import { AuthService } from '../../../auth/auth.service';
/** The project's Requirements tab: real requirements stored for this project. */
@Component({
  selector: 'app-project-requirements',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
    <div class="panel" *ngIf="project() as p">
      <div class="head">
        <div>
          <h3>Requirements <span class="count">{{ items().length }}</span></h3>
          <div class="sub" *ngIf="items().length">
            <span *ngFor="let s of statusCounts()">{{ s.count }} {{ s.status }}</span>
          </div>
        </div>
        <a class="btn" routerLink="/requirements/create" [queryParams]="{ projectId: p.code }">@if (auth.can('Requirements', 'create')) { <i class="pi pi-plus"></i> } Add requirement</a>
      </div>

      <div class="error" *ngIf="error()"><i class="pi pi-exclamation-circle"></i> {{ error() }} <a (click)="load()">Retry</a></div>
      <div class="empty" *ngIf="loading()"><i class="pi pi-spin pi-spinner"></i> Loading requirements…</div>
      <div class="empty" *ngIf="!loading() && !error() && !items().length">
        No requirements yet. @if (auth.can('Requirements', 'create')) { <a routerLink="/requirements/create" [queryParams]="{ projectId: p.code }">Add the first one</a> }
      </div>

      <ul class="list" *ngIf="!loading() && items().length">
        <li *ngFor="let r of items()" [class.new]="r.code === justCreated">
          <div class="top">
            <button class="chev" (click)="toggle(r.code!)" [attr.aria-expanded]="expanded() === r.code" title="Show details" aria-label="Toggle details">
              <i class="pi" [ngClass]="expanded() === r.code ? 'pi-chevron-down' : 'pi-chevron-right'"></i>
            </button>
            <span class="prio" [ngClass]="'p-' + r.priority" [title]="priorityLabel(r.priority)">{{ r.priority }}</span>
            <span class="code">{{ r.code }}</span>
            <a class="title" [routerLink]="['/requirements', r.code]">{{ r.title }}</a>
            <span class="status" [ngClass]="statusClass(r.status)">{{ r.status }}</span>
          </div>
          <div class="preview" *ngIf="expanded() !== r.code && preview(r) as text" [title]="text">{{ text }}</div>
          <div class="meta">
            <span *ngIf="r.acceptanceCriteria?.length" [class.all-ok]="(r.verifiedCount ?? 0) === r.acceptanceCriteria!.length">
              <i class="pi pi-check-square"></i> {{ r.verifiedCount ?? 0 }}/{{ r.acceptanceCriteria!.length }} criteria verified</span>
            <span *ngIf="r.source"><i class="pi pi-user"></i> {{ r.source }}</span>
            <span *ngIf="r.targetDate"><i class="pi pi-calendar"></i> {{ r.targetDate | date:'mediumDate' }}</span>
            <span><i class="pi pi-clock"></i> Added {{ r.createdAt | date:'mediumDate' }}</span>
          </div>
          <div class="detail" *ngIf="expanded() === r.code">
            <p *ngIf="r.description">{{ r.description }}</p>
            <ol *ngIf="r.acceptanceCriteria?.length">
              <li *ngFor="let c of criteriaOf(r)" [class.done]="c.verified">{{ c.text }} <i *ngIf="c.verified" class="pi pi-check" title="Verified"></i></li>
            </ol>
            <p class="muted" *ngIf="!r.description && !r.acceptanceCriteria?.length">No description or acceptance criteria.</p>
          </div>
        </li>
      </ul>
    </div>
  `,
  styles: [`
    .panel { margin-top: 8px; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 16px; gap: 12px; }
    h3 { margin: 0; font-size: 15px; color: #0f172a; display: flex; align-items: center; gap: 8px; }
    .count { background: #e0e7ff; color: #4338ca; font-size: 11px; padding: 1px 8px; border-radius: 10px; }
    .sub { font-size: 12px; color: #64748b; margin-top: 4px; display: flex; gap: 12px; }
    .btn { display: inline-flex; align-items: center; gap: 6px; background: #4338ca; color: #fff; padding: 8px 14px; border-radius: 6px; font-size: 13px; font-weight: 600; text-decoration: none; white-space: nowrap; }
    .error { font-size: 13px; color: #b91c1c; margin-bottom: 12px; }
    .error a, .empty a { cursor: pointer; color: #4f46e5; font-weight: 600; margin-left: 4px; text-decoration: none; }
    .empty { font-size: 13px; color: #64748b; padding: 24px 0; text-align: center; }
    .list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .list > li { border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; }
    .chev { border: none; background: none; padding: 2px; cursor: pointer; color: #94a3b8; }
    .chev i { font-size: 11px; }
    .list > li:hover { border-color: #c7d2fe; }
    .list > li.new { border-color: #818cf8; background: #f5f7ff; }
    .top { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .prio { font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; background: #f1f5f9; color: #475569; }
    .prio.p-P0 { background: #fee2e2; color: #b91c1c; } .prio.p-P1 { background: #e0e7ff; color: #3730a3; }
    .code { font-size: 12px; font-weight: 700; color: #4f46e5; }
    .title { font-size: 13px; font-weight: 700; color: #0f172a; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-decoration: none; }
    .title:hover { color: #4338ca; }
    .status { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 10px; background: #f1f5f9; color: #475569; white-space: nowrap; }
    .status.review { background: #e0e7ff; color: #3730a3; } .status.approved { background: #dcfce7; color: #166534; } .status.declined { background: #fee2e2; color: #b91c1c; }
    .preview { margin-top: 6px; padding-left: 26px; font-size: 12px; line-height: 1.45; color: #64748b; white-space: pre-line;
               display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; }
    .meta { display: flex; gap: 16px; flex-wrap: wrap; margin-top: 6px; padding-left: 26px; font-size: 12px; color: #64748b; }
    .meta i { font-size: 11px; margin-right: 4px; color: #94a3b8; }
    .detail { margin-top: 10px; padding-top: 10px; border-top: 1px solid #f1f5f9; font-size: 13px; color: #334155; cursor: default; }
    .detail p { margin: 0 0 8px; line-height: 1.5; } .detail ol { margin: 0; padding-left: 20px; } .detail li { margin-bottom: 4px; }
    .muted { color: #94a3b8; }
    .meta .all-ok { color: #166534; font-weight: 600; } .meta .all-ok i { color: #16a34a; }
    .detail li.done { color: #64748b; } .detail li i { font-size: 10px; color: #16a34a; margin-left: 4px; }
  `]
})
export class RequirementsListComponent {
  readonly auth = inject(AuthService);
  private projectsService = inject(ProjectsService);
  private requirementsService = inject(RequirementsService);

  project = this.projectsService.current;
  items = signal<Requirement[]>([]);
  loading = signal(false);
  error = signal<string | null>(null);
  expanded = signal<string | null>(null);
  justCreated: string | null = history.state?.created ?? null;

  statusCounts = computed(() => {
    const order = ['Draft', 'In Review', 'Approved', 'Declined'];
    const counts = new Map<string, number>();
    this.items().forEach(r => counts.set(r.status ?? 'Draft', (counts.get(r.status ?? 'Draft') ?? 0) + 1));
    return order.filter(s => counts.has(s)).map(s => ({ status: s, count: counts.get(s)! }));
  });

  constructor() {
    if (this.justCreated) this.expanded.set(this.justCreated);
    let lastId = '';
    effect(() => {
      const id = this.project()?.id ?? '';
      if (!id || id === lastId) return;
      lastId = id;
      this.load();
    });
  }

  async load() {
    const id = this.project()?.id;
    if (!id) return;
    this.loading.set(true);
    this.error.set(null);
    try {
      this.items.set(await this.requirementsService.list(id));
    } catch (err) {
      this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not load requirements.');
    } finally {
      this.loading.set(false);
    }
  }

  /** First lines of the description as plain text, shown under the title while the row is collapsed. */
  preview(r: Requirement): string {
    return markdownPreviewLines(r.description);
  }

  /** Criteria with verification state; falls back to the plain list (e.g. before a backend restart). */
  criteriaOf(r: Requirement) {
    return r.criteria ?? (r.acceptanceCriteria ?? []).map((text, index) => ({ index, text, verified: false, verifiedAt: null, note: null }));
  }

  toggle(code: string) { this.expanded.set(this.expanded() === code ? null : code); }
  priorityLabel(p: string) { return PRIORITIES.find(x => x.value === p)?.label ?? p; }
  statusClass(s?: string) {
    return s === 'In Review' ? 'review' : s === 'Approved' ? 'approved' : s === 'Declined' ? 'declined' : 'draft';
  }
}
