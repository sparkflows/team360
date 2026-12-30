import { Component, OnDestroy, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { PRIORITIES, RequirementStatus, RequirementsService, STATUS_ACTIONS } from '../requirements.service';

import { AuthService } from '../../auth/auth.service';
type StatusAction = (typeof STATUS_ACTIONS)[RequirementStatus][number];

@Component({
  selector: 'app-req-detail',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule],
  templateUrl: './req-detail.component.html',
  styleUrls: ['./req-detail.component.scss']
})
export class ReqDetailComponent implements OnDestroy {
  readonly auth = inject(AuthService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private requirementsService = inject(RequirementsService);

  req = this.requirementsService.current;
  loading = signal(true);
  notFound = signal(false);
  loadError = signal<string | null>(null);
  actionError = signal<string | null>(null);

  /** Action awaiting confirmation (with an optional note). */
  pending = signal<StatusAction | null>(null);
  note = '';
  busy = signal<string | null>(null);   // the status being applied, or 'delete'

  private sub: Subscription;

  constructor() {
    this.sub = this.route.paramMap.subscribe(p => this.load(p.get('id')!));
  }

  async load(id: string) {
    this.loading.set(true);
    this.notFound.set(false);
    this.loadError.set(null);
    this.req.set(null);
    try {
      this.req.set(await this.requirementsService.get(id));
    } catch (err) {
      const e = err as HttpErrorResponse;
      if (e?.status === 404) this.notFound.set(true);
      else this.loadError.set(e?.error?.message || 'Could not load this requirement.');
    } finally {
      this.loading.set(false);
    }
  }

  actions(): StatusAction[] {
    const s = this.req()?.status as RequirementStatus | undefined;
    return s ? STATUS_ACTIONS[s] ?? [] : [];
  }

  priorityLabel(p?: string) { return PRIORITIES.find(x => x.value === p)?.label ?? p ?? ''; }

  isOverdue(): boolean {
    const r = this.req();
    if (!r?.targetDate || r.status === 'Approved' || r.status === 'Declined') return false;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return new Date(r.targetDate + 'T00:00:00') < today;
  }

  start(action: StatusAction) {
    this.actionError.set(null);
    if (action.askNote) {
      this.note = '';
      this.pending.set(action);
    } else {
      this.apply(action);
    }
  }

  cancelPending() { this.pending.set(null); }

  async apply(action: StatusAction) {
    const r = this.req();
    if (!r?.id) return;
    this.busy.set(action.to);
    this.actionError.set(null);
    try {
      await this.requirementsService.changeStatus(r.id, action.to, this.note.trim() || null);
      this.pending.set(null);
    } catch (err) {
      this.actionError.set((err as HttpErrorResponse)?.error?.message || 'Could not change the stage.');
    } finally {
      this.busy.set(null);
    }
  }

  async remove() {
    const r = this.req();
    if (!r?.id) return;
    if (!confirm(`Delete ${r.code} "${r.title}"? This can't be undone. It stays in the project's activity log.`)) return;
    this.busy.set('delete');
    try {
      await this.requirementsService.delete(r.id);
      this.router.navigate(['/requirements']);
    } catch (err) {
      this.actionError.set((err as HttpErrorResponse)?.error?.message || 'Could not delete the requirement.');
      this.busy.set(null);
    }
  }

  ngOnDestroy() {
    this.sub.unsubscribe();
    this.req.set(null);
  }
}
