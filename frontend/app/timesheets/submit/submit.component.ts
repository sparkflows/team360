import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { CLASSES, CLASS_COLOR, Classification, LeaveDay, STATUS_CLASS, TimesheetLine, TimesheetsService, WeekSummary, WeekView } from '../timesheets.service';
import * as F from '../ts-format';
import { AuthService } from '../../auth/auth.service';

/** One day of the week as the review shows it. */
interface DayReview {
  date: string; hours: number; weekend: boolean; future: boolean; today: boolean; dayOff: string | null; leaveHours: number;
  lines: TimesheetLine[]; leave: LeaveDay[]; missing: boolean; target: number;
}

/** The one-line answer to "where am I and what do I do next?" */
interface Headline { tone: 'ok' | 'warn' | 'error' | 'info'; icon: string; title: string; detail: string; }

/**
 * Review & submit one week: a status line saying what to do next, the things that need attention, the week day by day
 * with every entry, and a single submit panel (note, confirmation, submit / recall). Week in the URL (?week=).
 */
@Component({
  selector: 'app-submit',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './submit.component.html',
  styleUrls: ['./submit.component.scss']
})
export class SubmitComponent implements OnInit {
  /** Submitting, recalling and the week grid need Edit on Timesheets; logging time only needs My Work. */
  private auth = inject(AuthService);
  mayEdit = computed(() => this.auth.can('Timesheets', 'edit'));
  private timesheets = inject(TimesheetsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly F = F;
  readonly STATUS_CLASS = STATUS_CLASS;
  readonly CLASS_COLOR = CLASS_COLOR;
  readonly classes: Classification[] = CLASSES;

  today = F.todayIso();
  weekStart = signal(F.mondayOf(this.today));
  week = signal<WeekView | null>(null);
  history = signal<WeekSummary[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  busy = signal(false);
  error = signal<string | null>(null);
  note = signal('');
  attested = signal(false);
  showPassed = signal(false);

  /** Past weeks with time that still need submitting (other than the one shown). */
  outstanding = computed(() => this.history().filter(h => (h.status === 'Draft' || h.status === 'Rejected')
    && h.totalHours > 0 && h.weekStart !== this.weekStart() && F.addDays(h.weekStart, 4) < this.today));

  isThisWeek = computed(() => this.weekStart() === F.mondayOf(this.today));
  editable = computed(() => { const s = this.week()?.status; return s === 'Draft' || s === 'Rejected'; });
  errors = computed(() => (this.week()?.checks ?? []).filter(c => c.level === 'error'));
  warnings = computed(() => (this.week()?.checks ?? []).filter(c => c.level === 'warn'));
  passed = computed(() => (this.week()?.checks ?? []).filter(c => c.level === 'ok'));

  /** Working-day target: the week's standard spread over its working days, leave days included (8h if none). */
  private dayTarget = computed(() => {
    const w = this.week();
    if (!w) return 8;
    const working = w.days.filter(d => !d.weekend && (!d.dayOff || d.leaveHours > 0)).length;
    return working ? w.standardHours / working : 8;
  });

  /** Mon–Fri always; weekend days only when they have time. */
  days = computed<DayReview[]>(() => {
    const w = this.week();
    if (!w) return [];
    return w.days.filter(d => !d.weekend || d.hours > 0).map(d => ({
      ...d,
      lines: w.lines.filter(l => l.date === d.date),
      leave: (w.leave ?? []).filter(l => l.date === d.date),
      missing: !d.weekend && !d.future && !d.dayOff && d.hours === 0,
      target: d.weekend || (d.dayOff && !d.leaveHours) ? 0 : this.dayTarget()
    }));
  });

  byProject = computed(() => {
    const m = new Map<string, { name: string; hours: number }>();
    for (const r of this.week()?.rows ?? []) {
      const k = r.projectId ?? '—';
      const e = m.get(k) ?? { name: r.projectName || r.projectCode || 'Unknown project', hours: 0 };
      e.hours += r.total;
      m.set(k, e);
    }
    const out = [...m.values()].sort((a, b) => b.hours - a.hours);
    if (this.week()?.leaveHours) out.push({ name: 'Leave', hours: this.week()!.leaveHours });
    return out;
  });

  /** Review → Submitted → Approved, with where this week is. */
  steps = computed(() => {
    const s = this.week()?.status ?? 'Draft';
    const at = s === 'Approved' ? 2 : s === 'Submitted' ? 1 : 0;
    return [
      { label: s === 'Rejected' ? 'Returned' : 'Review', state: at > 0 ? 'done' : s === 'Rejected' ? 'error' : 'current' },
      { label: 'Submitted', state: at > 1 ? 'done' : at === 1 ? 'current' : 'todo' },
      { label: 'Approved', state: at === 2 ? 'done' : 'todo' }
    ];
  });

  headline = computed<Headline | null>(() => {
    const w = this.week();
    if (!w) return null;
    const total = F.hours(w.totalHours), std = F.hours(w.standardHours);
    if (w.status === 'Approved') {
      return { tone: 'ok', icon: 'pi-check-circle', title: `Approved by ${w.decidedByName ?? 'an approver'}`,
        detail: `${F.stamp(w.decidedAt)}. This week is closed; ask an approver to reopen it if something is wrong.` };
    }
    if (w.status === 'Submitted') {
      return { tone: 'info', icon: 'pi-send', title: 'Submitted — waiting for approval',
        detail: `Sent ${F.stamp(w.submittedAt)} with ${total}. Its time is locked${this.mayEdit() ? '; recall it if you need to change something' : ''}.` };
    }
    if (!this.mayEdit()) {
      return { tone: 'info', icon: 'pi-info-circle', title: "Your role doesn't submit timesheets",
        detail: `You logged ${total} this week. There's nothing for you to submit.` };
    }
    const returned = w.status === 'Rejected' ? `Returned by ${w.decidedByName ?? 'your approver'}: “${w.decisionNote ?? ''}”. ` : '';
    if (this.errors().length) {
      const e = this.errors()[0];
      return { tone: 'error', icon: 'pi-times-circle', title: `Can't submit yet: ${e.title}`,
        detail: returned + (e.detail || 'Fix this first, then come back.') };
    }
    if (w.status === 'Rejected') {
      const n = this.warnings().length;
      return { tone: 'error', icon: 'pi-replay', title: `Returned by ${w.decidedByName ?? 'your approver'}: “${w.decisionNote ?? 'no reason given'}”`,
        detail: `Fix what they asked, then submit again. ${total} logged of ${std}` + (n ? ` · ${n} ${n === 1 ? 'thing' : 'things'} to double-check below.` : '.') };
    }
    if (this.warnings().length) {
      const n = this.warnings().length;
      return { tone: 'warn', icon: 'pi-exclamation-triangle', title: `Ready to submit — ${n} ${n === 1 ? 'thing' : 'things'} to double-check`,
        detail: returned + `${total} logged of ${std}. You can still submit; your approver sees the same notes.` };
    }
    return { tone: 'ok', icon: 'pi-check-circle', title: 'Ready to submit',
      detail: returned + `${total} logged of ${std}. Everything looks good.` };
  });

  async ngOnInit() {
    const w = this.route.snapshot.queryParamMap.get('week');
    if (w && /^\d{4}-\d{2}-\d{2}$/.test(w)) this.weekStart.set(F.mondayOf(w));
    await Promise.all([this.load(), this.loadHistory()]);
  }

  async load() {
    try {
      this.week.set(await this.timesheets.myWeek(this.weekStart()));
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load this week.'));
    } finally {
      this.loading.set(false);
    }
  }

  private async loadHistory() {
    try { this.history.set(await this.timesheets.history()); } catch { /* the outstanding list just stays empty */ }
  }

  async go(weekStart: string) {
    this.weekStart.set(weekStart);
    this.attested.set(false);
    this.note.set('');
    this.error.set(null);
    this.showPassed.set(false);
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { week: weekStart === F.mondayOf(this.today) ? null : weekStart } });
    await this.load();
  }

  async submit() {
    if (!this.attested()) { this.error.set('Tick the confirmation box first.'); return; }
    await this.run(() => this.timesheets.submit(this.weekStart(), this.note().trim() || null, true));
  }

  async recall() {
    await this.run(() => this.timesheets.recall(this.weekStart()));
  }

  private async run(action: () => Promise<WeekView>) {
    this.busy.set(true);
    this.error.set(null);
    try {
      this.week.set(await action());
      this.attested.set(false);
      this.note.set('');
      await this.loadHistory();
    } catch (err) {
      this.error.set(F.errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  dayName(iso: string) {
    return F.parseDate(iso).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
  }
}
