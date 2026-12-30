import { Component, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ProjectActivityEntry } from '../../../projects/projects.service';
import { toFeedItem } from '../../../projects/project-detail/activity/activity.component';
import { RequirementsService } from '../../requirements.service';

/** This requirement's own log: created, edits (with before/after), stage changes (with notes), moves. */
@Component({
  selector: 'app-req-history',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="panel">
      <div class="head">
        <h3>History</h3>
        <button class="icon" (click)="load()" [disabled]="loading()" title="Refresh" aria-label="Refresh"><i class="pi pi-sync" [class.pi-spin]="loading()"></i></button>
      </div>
      <div class="error" *ngIf="error()"><i class="pi pi-exclamation-circle"></i> {{ error() }} <a (click)="load()">Retry</a></div>
      <div class="empty" *ngIf="!loading() && !error() && !items().length">No history recorded yet.</div>
      <ul class="feed" *ngIf="items().length">
        <li *ngFor="let e of items()">
          <span class="dot" [ngClass]="e.tone"><i class="pi" [ngClass]="e.icon"></i></span>
          <div class="body">
            <strong>{{ e.title }}</strong>
            <div class="note" *ngIf="e.detail"><i class="pi pi-comment"></i> {{ e.detail }}</div>
            <ul class="changes" *ngIf="e.changes?.length">
              <li *ngFor="let c of e.changes">
                <span class="f">{{ c.field }}</span>
                <span class="vals"><span class="from">{{ c.from }}</span> <i class="pi pi-arrow-right"></i> <span class="to">{{ c.to }}</span></span>
              </li>
            </ul>
            <div class="prog" *ngIf="e.progress">{{ e.progress }}</div>
            <div class="cleared" *ngIf="e.cleared?.length"><i class="pi pi-info-circle"></i> Verification cleared (criterion reworded or removed): {{ e.cleared!.join('; ') }}</div>
            <div class="time" [title]="e.at | date:'full'">{{ e.at | date:'medium' }}</div>
          </div>
        </li>
      </ul>
      <p class="foot">Entries don't record who made the change yet.</p>
    </div>
  `,
  styles: [`
    .panel { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; }
    .head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
    h3 { margin: 0; font-size: 14px; color: #0f172a; }
    .icon { border: 1px solid #e2e8f0; background: #fff; border-radius: 6px; padding: 5px 8px; cursor: pointer; color: #64748b; }
    .icon:disabled { cursor: default; opacity: 0.7; }
    .error { font-size: 13px; color: #b91c1c; margin-bottom: 12px; } .error a { cursor: pointer; color: #4f46e5; margin-left: 6px; }
    .empty { font-size: 13px; color: #64748b; padding: 16px 0; }
    .feed { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 18px; }
    .feed > li { display: flex; gap: 12px; }
    .dot { width: 30px; height: 30px; flex-shrink: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: #eef2ff; }
    .dot i { font-size: 13px; color: #4f46e5; }
    .dot.add { background: #dcfce7; } .dot.add i { color: #15803d; }
    .dot.edit { background: #fef3c7; } .dot.edit i { color: #b45309; }
    .dot.delete { background: #fee2e2; } .dot.delete i { color: #dc2626; }
    .body { min-width: 0; flex: 1; }
    strong { font-size: 13px; color: #0f172a; }
    .note { margin-top: 4px; font-size: 12px; color: #334155; background: #f8fafc; border-left: 3px solid #c7d2fe; padding: 6px 10px; border-radius: 4px; white-space: pre-wrap; }
    .note i { font-size: 10px; color: #94a3b8; margin-right: 4px; }
    .changes { list-style: none; margin: 6px 0 0; padding: 8px 10px; background: #f8fafc; border-radius: 6px; font-size: 12px; display: flex; flex-direction: column; gap: 6px; }
    .changes li { display: flex; gap: 8px; }
    .changes .f { min-width: 130px; color: #64748b; font-weight: 600; }
    .changes .vals { white-space: pre-wrap; min-width: 0; overflow-wrap: anywhere; }
    .changes .from { color: #94a3b8; text-decoration: line-through; }
    .changes .to { color: #0f172a; font-weight: 600; }
    .changes i { font-size: 9px; color: #94a3b8; margin: 0 4px; }
    .time { font-size: 11px; color: #94a3b8; margin-top: 4px; }
    .prog { font-size: 12px; color: #166534; margin-top: 3px; }
    .cleared { font-size: 12px; color: #92400e; background: #fffbeb; border-radius: 4px; padding: 4px 8px; margin-top: 4px; }
    .foot { margin: 20px 0 0; font-size: 12px; color: #94a3b8; }
  `]
})
export class ReqHistoryComponent {
  private requirementsService = inject(RequirementsService);
  req = this.requirementsService.current;
  entries = signal<ProjectActivityEntry[]>([]);
  loading = signal(false);
  error = signal<string | null>(null);
  items = computed(() => this.entries().map(toFeedItem));

  constructor() {
    // Reload when the requirement changes or is updated in place (e.g. a stage change in the header).
    let lastKey = '';
    effect(() => {
      const r = this.req();
      const key = r?.id ? `${r.id}@${r.updatedAt ?? ''}` : '';
      if (!key || key === lastKey) return;
      lastKey = key;
      this.load();
    });
  }

  async load() {
    const id = this.req()?.id;
    if (!id) return;
    this.loading.set(true);
    this.error.set(null);
    try {
      this.entries.set(await this.requirementsService.history(id));
    } catch (err) {
      this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not load history.');
    } finally {
      this.loading.set(false);
    }
  }
}
