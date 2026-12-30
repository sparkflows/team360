import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '../auth/auth.service';
import { AppNotification, NotificationsService } from './notifications.service';

/** The signed-in user's notifications: comments on work they're involved in, work assigned to them, leave and timesheets. */
@Component({
  selector: 'app-notifications',
  standalone: true,
  imports: [CommonModule],
  template: `
  <div class="px-6 py-6 w-full text-slate-800">
    <div class="flex flex-wrap items-center gap-2 mb-4">
      <h1 class="text-2xl font-bold m-0 mr-auto">Notifications</h1>
      <label class="flex items-center gap-1.5 text-[13px] text-slate-600"><input type="checkbox" [checked]="unreadOnly()" (change)="unreadOnly.set(!unreadOnly())"> Unread only</label>
      <button type="button" (click)="load()" [disabled]="loading()" title="Refresh" aria-label="Refresh" class="px-2.5 py-1.5 border border-slate-200 rounded-md bg-white"><i class="pi pi-sync text-[11px]" [class.pi-spin]="loading()"></i></button>
      <button type="button" (click)="readAll()" [disabled]="!api.unread()" class="px-3 py-1.5 border border-slate-200 rounded-md bg-white text-[13px] font-bold text-slate-600 disabled:opacity-50">Mark all as read</button>
    </div>
    @if (error()) { <p class="text-[13px] text-red-700" role="alert">{{ error() }}</p> }
    <ul class="list-none m-0 p-0 bg-white border border-slate-200 rounded-xl shadow-sm divide-y divide-slate-100">
      @for (n of shown(); track n.id) {
        <li>
          <button type="button" (click)="open(n)" class="w-full text-left px-5 py-3.5 flex gap-3 hover:bg-slate-50" [class.bg-indigo-50]="!n.readAt">
            <span class="mt-1.5 w-2 h-2 rounded-full shrink-0" [class.bg-indigo-600]="!n.readAt" [attr.aria-label]="n.readAt ? null : 'Unread'"></span>
            <span class="min-w-0 flex-1 text-[13px]">
              <span class="block">@if (n.kind === 'TIMESHEET_MISSING') { Your timesheet isn't submitted: } @else if (n.kind === 'JOB_MISSED') { {{ n.itemCount > 1 ? 'Regular jobs' : 'Regular job' }} missed: } @else { <strong>{{ n.actorName || 'Someone' }}</strong> {{ did(n) }} } <strong class="text-indigo-700">{{ n.subjectCode }} {{ n.subjectTitle }}</strong>@if (n.itemCount > 1) { and {{ n.itemCount - 1 }} more }</span>
              @if (n.preview) { <span class="block mt-0.5 text-slate-600 whitespace-pre-wrap break-words">{{ n.preview }}</span> }
              <span class="block mt-1 text-[11px] text-slate-400">{{ n.createdAt | date:'MMM d, y, h:mm a' }}{{ why(n) ? ' · ' + why(n) : '' }}</span>
            </span>
          </button>
        </li>
      } @empty { @if (!loading() && !error()) {
        <li class="px-5 py-10 text-center text-[13px] text-slate-400">{{ all().length ? 'Nothing unread.' : 'No notifications yet. Comments, work assigned to you, leave and timesheet updates show up here.' }}</li> } }
    </ul>
  </div>
  `
})
export class NotificationsComponent implements OnInit {
  readonly api = inject(NotificationsService);
  private auth = inject(AuthService);
  private router = inject(Router);

  all = signal<AppNotification[]>([]);
  loading = signal(false);
  error = signal<string | null>(null);
  unreadOnly = signal(false);
  shown = computed(() => this.all().filter(n => !this.unreadOnly() || !n.readAt));

  ngOnInit() { this.load(); }

  async load() {
    this.loading.set(true);
    this.error.set(null);
    try { this.all.set(await this.api.list()); } catch (e) { this.fail(e, 'Could not load your notifications.'); } finally { this.loading.set(false); }
  }

  async open(n: AppNotification) {
    if (!n.readAt) {
      try { await this.api.markRead(n.id); } catch { /* still open it; it just stays unread */ }
      this.api.refreshCount();
    }
    const link = this.link(n);
    if (link) this.router.navigateByUrl(link);
    else this.all.update(l => l.map(x => x.id === n.id ? { ...x, readAt: x.readAt ?? new Date().toISOString() } : x));
  }

  async readAll() {
    try {
      await this.api.markAllRead();
      const now = new Date().toISOString();
      this.all.update(l => l.map(n => n.readAt ? n : { ...n, readAt: now }));
    } catch (e) { this.fail(e, 'Could not mark them as read.'); }
  }

  did(n: AppNotification) {
    switch (n.kind) {
      case 'ASSIGNED': return n.reason === 'member' ? 'added you to' : 'assigned you';
      case 'LEAVE_REQUEST': return 'requested leave:';
      case 'LEAVE_APPROVED': return 'approved your leave:';
      case 'LEAVE_REJECTED': return 'rejected your leave:';
      case 'LEAVE_RECORDED': return 'entered or changed your leave:';
      case 'LEAVE_REMOVED': return 'removed your leave:';
      case 'TIMESHEET_SUBMITTED': return 'submitted a timesheet:';
      case 'TIMESHEET_APPROVED': return 'approved your timesheet:';
      case 'TIMESHEET_REJECTED': return 'rejected your timesheet:';
      case 'TIMESHEET_REOPENED': return 'reopened your timesheet:';
      default: return 'commented on';
    }
  }

  why(n: AppNotification) {
    if (n.kind === 'LEAVE_REQUEST' || n.kind === 'TIMESHEET_SUBMITTED') return 'you can approve this';
    if (n.kind === 'JOB_MISSED') return n.reason === 'approver' ? 'still not done after a reminder' : 'yours to do';
    if (n.kind !== 'COMMENT') return '';
    switch (n.reason) {
      case 'assigned': return n.subjectType === 'workItem' ? 'assigned to you' : 'you have work on this requirement';
      case 'member': return "you're working on this";
      case 'commented': return 'you commented here';
      case 'lead': return 'you lead this team';
      case 'sponsor': return 'you sponsor this project';
      default: return '';
    }
  }

  /** The item itself if the active role can open it, else My Work (own items), else the project's Comments tab. Null: nowhere to go. */
  private link(n: AppNotification): string | null {
    if (n.subjectType === 'leave') return this.auth.canView('/leave') ? '/leave' : null;
    if (n.subjectType === 'timesheet') {
      if (!this.auth.canView('/timesheets')) return null;
      if (n.kind === 'TIMESHEET_MISSING') return `/timesheets/submit?week=${n.weekStart}`;
      return n.reason === 'approver' ? `/timesheets/manager-approval?id=${n.subjectId}` : `/timesheets/history?week=${n.weekStart}`;
    }
    if (n.subjectType === 'job') return n.reason === 'approver' && this.auth.canView('/company') ? '/company/jobs' : this.auth.canView('/my-work') ? '/my-work/regular-jobs' : this.auth.canView('/company') ? '/company/jobs' : null;
    if (n.itemCount > 1) return this.auth.canView('/my-work') ? '/my-work' : this.auth.canView('/work-items') ? '/work-items' : null;
    const code = encodeURIComponent(n.subjectCode ?? '');
    if (n.subjectType === 'requirement' && this.auth.canView('/requirements')) return `/requirements/${code}/overview`;
    if (n.subjectType === 'workItem') {
      if (this.auth.canView('/work-items')) return `/work-items/item/${code}`;
      if ((n.reason === 'assigned' || n.reason === 'member') && this.auth.canView('/my-work')) return `/my-work/focus?item=${code}`;
    }
    return n.kind === 'COMMENT' ? `/projects/${n.projectId}/comments` : null;
  }

  private fail(e: unknown, fallback: string) { this.error.set((e as HttpErrorResponse)?.error?.message || fallback); }
}
