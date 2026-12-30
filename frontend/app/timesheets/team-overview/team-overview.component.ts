import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { STATUS_CLASS, TeamRow, TeamWeek, TimesheetStatus, TimesheetsService } from '../timesheets.service';
import * as F from '../ts-format';

type StatusFilter = 'all' | TimesheetStatus | 'flagged';

/** Everyone's week at a glance: daily hours, totals vs 40h, billable share, timesheet status, exception counts. */
@Component({
  selector: 'app-team-overview',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './team-overview.component.html',
  styleUrls: ['./team-overview.component.scss']
})
export class TeamOverviewComponent implements OnInit {
  private timesheets = inject(TimesheetsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly F = F;
  readonly STATUS_CLASS = STATUS_CLASS;
  readonly statusTabs: { key: StatusFilter; label: string }[] = [
    { key: 'all', label: 'Everyone' }, { key: 'Draft', label: 'Not submitted' }, { key: 'Submitted', label: 'Pending' },
    { key: 'Approved', label: 'Approved' }, { key: 'Rejected', label: 'Rejected' }, { key: 'flagged', label: 'With exceptions' }
  ];

  today = F.todayIso();
  weekStart = signal(F.mondayOf(this.today));
  data = signal<TeamWeek | null>(null);
  loading = signal(true);
  loadError = signal<string | null>(null);
  department = signal('');
  team = signal('');
  status = signal<StatusFilter>('all');
  q = signal('');

  private base = computed(() => (this.data()?.rows ?? []).filter(r => !this.q().trim() || r.userName.toLowerCase().includes(this.q().trim().toLowerCase())));
  /** "Not submitted" is only for people who have something to submit. */
  private hasStatus = (r: TeamRow) => r.status !== 'Draft' || r.expected;
  counts = computed(() => {
    const c: Record<string, number> = { all: 0, Draft: 0, Submitted: 0, Approved: 0, Rejected: 0, flagged: 0 };
    for (const r of this.base()) { c['all']++; if (this.hasStatus(r)) c[r.status]++; if (r.exceptions) c['flagged']++; }
    return c;
  });
  rows = computed(() => this.base().filter(r => this.status() === 'all' ? true : this.status() === 'flagged' ? r.exceptions > 0 : r.status === this.status() && this.hasStatus(r)));
  kpis = computed(() => {
    const rs = this.base();
    const logged = rs.reduce((s, r) => s + r.totalHours, 0), billable = rs.reduce((s, r) => s + r.billableHours, 0);
    return {
      due: rs.filter(r => r.expected).length,
      submitted: rs.filter(r => r.status === 'Submitted' || r.status === 'Approved').length,
      logged, capacity: rs.reduce((s, r) => s + r.standardHours, 0),
      billablePct: logged ? Math.round(billable / logged * 100) : 0,
      pendingHours: rs.filter(r => r.status === 'Submitted').reduce((s, r) => s + r.totalHours, 0),
      overtime: rs.reduce((s, r) => s + Math.max(0, r.totalHours - r.standardHours), 0),
      flagged: rs.filter(r => r.exceptions).length
    };
  });

  async ngOnInit() {
    const p = this.route.snapshot.queryParamMap;
    const w = p.get('week');
    if (w && /^\d{4}-\d{2}-\d{2}$/.test(w)) this.weekStart.set(F.mondayOf(w));
    this.department.set(p.get('department') ?? '');
    this.team.set(p.get('team') ?? '');
    const s = p.get('status') as StatusFilter | null;
    if (s && this.statusTabs.some(t => t.key === s)) this.status.set(s);
    await this.load();
  }

  async load() {
    try {
      this.data.set(await this.timesheets.team(this.weekStart(), { department: this.department(), team: this.team() }));
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load the team overview.'));
    } finally {
      this.loading.set(false);
    }
  }

  private sync() {
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: {
      week: this.weekStart() === F.mondayOf(this.today) ? null : this.weekStart(),
      department: this.department() || null, team: this.team() || null, status: this.status() === 'all' ? null : this.status()
    } });
  }

  async go(weeks: number | 'now') {
    this.weekStart.set(weeks === 'now' ? F.mondayOf(this.today) : F.addDays(this.weekStart(), weeks * 7));
    this.sync();
    await this.load();
  }

  async setFilter(key: 'department' | 'team', v: string) {
    (key === 'department' ? this.department : this.team).set(v);
    this.sync();
    await this.load();
  }

  setStatus(s: StatusFilter) {
    this.status.set(s);
    this.sync();
  }

  exportCsv() {
    const d = this.data();
    if (!d) return;
    const days = Array.from({ length: 7 }, (_, i) => F.addDays(d.weekStart, i));
    F.csvDownload(`team-timesheets-${d.weekStart}.csv`, [['Person', 'Department', 'Team', ...days, 'Total', 'Billable', 'Status', 'Exceptions']]
      .concat(this.rows().map(r => [r.userName, r.department ?? '', r.team ?? '', ...r.days.map(String), String(r.totalHours),
        String(r.billableHours), this.hasStatus(r) ? r.status : 'Nothing to submit', String(r.exceptions)])));
  }

  orgLabel(r: { department: string | null; team: string | null }) {
    return [r.department, r.team].filter(x => !!x).join(' · ') || '—';
  }

  cellClass(h: number) {
    return h > 10 ? 'bg-red-100 text-red-700' : h >= 8 ? 'bg-emerald-50 text-emerald-700' : h > 0 ? 'bg-indigo-50 text-indigo-700' : 'text-slate-300';
  }
}
