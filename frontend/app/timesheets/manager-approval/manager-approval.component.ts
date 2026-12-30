import { AuthService } from '../../auth/auth.service';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { InboxItem, STATUS_CLASS, TimesheetsService, WeekView } from '../timesheets.service';
import { WeekDetailComponent } from '../week-detail.component';
import * as F from '../ts-format';

/**
 * Others' submitted timesheets to approve or reject (reason required), plus ones decided in the last 14 days, which
 * can be reopened. The person's manager or an administrator decides; team leads also see their team's. Selected timesheet in the URL (?id=).
 */
@Component({
  selector: 'app-manager-approval',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, WeekDetailComponent],
  templateUrl: './manager-approval.component.html',
  styleUrls: ['./manager-approval.component.scss']
})
export class ManagerApprovalComponent implements OnInit {
  private timesheets = inject(TimesheetsService);
  auth = inject(AuthService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly F = F;
  readonly STATUS_CLASS = STATUS_CLASS;

  pending = signal<InboxItem[]>([]);
  recent = signal<InboxItem[]>([]);
  selectedId = signal<string | null>(null);
  detail = signal<WeekView | null>(null);
  loading = signal(true);
  loadError = signal<string | null>(null);
  busy = signal<string | null>(null);
  error = signal<string | null>(null);
  note = signal('');
  bulkResult = signal<string | null>(null);

  selected = computed(() => [...this.pending(), ...this.recent()].find(i => i.id === this.selectedId()) ?? null);
  clean = computed(() => this.pending().filter(i => i.canDecide && i.warnings.length === 0));
  /** Not in the lists (an old link): offer it and let the server decide. */
  canDecide = computed(() => this.selected()?.canDecide ?? !!this.auth.user()?.canApproveTimesheets);
  stats = computed(() => ({
    hours: this.pending().reduce((s, i) => s + i.totalHours, 0),
    flagged: this.pending().filter(i => i.warnings.length).length,
    oldest: this.pending()[0]?.submittedAt ?? null
  }));

  async ngOnInit() {
    await this.load();
    const asked = this.route.snapshot.queryParamMap.get('id');
    const pick = asked ?? this.pending()[0]?.id ?? null;
    if (pick) await this.select(pick);
  }

  async load() {
    try {
      const inbox = await this.timesheets.inbox();
      this.pending.set(inbox.pending);
      this.recent.set(inbox.recent);
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load the inbox.'));
    } finally {
      this.loading.set(false);
    }
  }

  async select(id: string) {
    this.selectedId.set(id);
    this.note.set('');
    this.error.set(null);
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { id } });
    try {
      const d = await this.timesheets.get(id);
      if (this.selectedId() === id) this.detail.set(d);
    } catch (err) {
      this.detail.set(null);
      this.error.set(F.errorMessage(err, 'Could not load this timesheet.'));
    }
  }

  async decide(kind: 'approve' | 'reject' | 'reopen') {
    const id = this.selectedId();
    if (!id) return;
    const note = this.note().trim();
    if (kind !== 'approve' && !note) {
      this.error.set(kind === 'reject' ? 'Say what needs fixing.' : 'Say why it is being reopened.');
      return;
    }
    this.busy.set(kind);
    this.error.set(null);
    try {
      const d = kind === 'approve' ? await this.timesheets.approve(id, note || null)
        : kind === 'reject' ? await this.timesheets.reject(id, note) : await this.timesheets.reopen(id, note);
      this.detail.set(d);
      this.note.set('');
      await this.load();
      // Move on to the next pending one, if any.
      const next = this.pending().find(i => i.canDecide);
      if (next && kind !== 'reopen') await this.select(next.id);
    } catch (err) {
      this.error.set(F.errorMessage(err));
    } finally {
      this.busy.set(null);
    }
  }

  /** Approves, one by one, every pending timesheet with no warnings. Stops reporting what failed. */
  async approveClean() {
    const targets = this.clean();
    if (!targets.length) return;
    this.busy.set('bulk');
    this.bulkResult.set(null);
    let ok = 0;
    const failed: string[] = [];
    for (const t of targets) {
      try { await this.timesheets.approve(t.id, null); ok++; }
      catch (err) { failed.push(`${t.userName}: ${F.errorMessage(err)}`); }
    }
    this.bulkResult.set(`Approved ${ok} of ${targets.length}.` + (failed.length ? ' Failed: ' + failed.join('; ') : ''));
    await this.load();
    if (this.selectedId()) await this.select(this.selectedId()!);
    this.busy.set(null);
  }

  ago(dt: string | null) {
    if (!dt) return '';
    const mins = Math.max(0, Math.round((Date.now() - new Date(dt).getTime()) / 60000));
    if (mins < 60) return `${mins}m ago`;
    if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
    return `${Math.round(mins / 1440)}d ago`;
  }

  initials(name: string) {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]!.toUpperCase()).join('');
  }
}
