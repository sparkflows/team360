import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { Severity, TimesheetFinding, TimesheetsService } from '../timesheets.service';
import * as F from '../ts-format';

/**
 * Rule-based findings for a week (overtime, long days, under-logging, unsubmitted, weekend work, time after an item
 * was finished, unclassified project time). Computed on the server each time; nothing is stored, so "resolving" one
 * means fixing the underlying time or timesheet.
 */
@Component({
  selector: 'app-exceptions',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './exceptions.component.html',
  styleUrls: ['./exceptions.component.scss']
})
export class ExceptionsComponent implements OnInit {
  private timesheets = inject(TimesheetsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly F = F;
  readonly severities: Severity[] = ['critical', 'warning', 'info'];

  today = F.todayIso();
  weekStart = signal(F.mondayOf(this.today));
  findings = signal<TimesheetFinding[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  severity = signal<Severity | ''>('');
  rule = signal('');
  person = signal('');

  rules = computed(() => {
    const m = new Map<string, number>();
    for (const f of this.findings()) m.set(f.rule, (m.get(f.rule) ?? 0) + 1);
    return [...m].map(([rule, count]) => ({ rule, count })).sort((a, b) => b.count - a.count);
  });
  bySeverity = computed(() => {
    const c: Record<Severity, number> = { critical: 0, warning: 0, info: 0 };
    for (const f of this.findings()) c[f.severity]++;
    return c;
  });
  personName = computed(() => this.findings().find(f => f.userId === this.person())?.userName ?? null);
  shown = computed(() => this.findings().filter(f => (!this.severity() || f.severity === this.severity())
    && (!this.rule() || f.rule === this.rule()) && (!this.person() || f.userId === this.person())));

  async ngOnInit() {
    const p = this.route.snapshot.queryParamMap;
    const w = p.get('week');
    if (w && /^\d{4}-\d{2}-\d{2}$/.test(w)) this.weekStart.set(F.mondayOf(w));
    const s = p.get('severity') as Severity | null;
    if (s && this.severities.includes(s)) this.severity.set(s);
    this.rule.set(p.get('rule') ?? '');
    this.person.set(p.get('person') ?? '');
    await this.load();
  }

  async load() {
    this.loading.set(true);
    try {
      this.findings.set(await this.timesheets.exceptions(this.weekStart()));
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not run the checks.'));
    } finally {
      this.loading.set(false);
    }
  }

  private sync() {
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: {
      week: this.weekStart() === F.mondayOf(this.today) ? null : this.weekStart(),
      severity: this.severity() || null, rule: this.rule() || null, person: this.person() || null
    } });
  }

  async go(weeks: number | 'now') {
    this.weekStart.set(weeks === 'now' ? F.mondayOf(this.today) : F.addDays(this.weekStart(), weeks * 7));
    this.sync();
    await this.load();
  }

  set(key: 'severity' | 'rule' | 'person', v: string) {
    if (key === 'severity') this.severity.set(this.severity() === v ? '' : v as Severity);
    else if (key === 'rule') this.rule.set(this.rule() === v ? '' : v);
    else this.person.set(v);
    this.sync();
  }

  sevClass(s: Severity) {
    return s === 'critical' ? 'bg-red-50 text-red-700 border-red-200' : s === 'warning' ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-sky-50 text-sky-700 border-sky-200';
  }

  exportCsv() {
    F.csvDownload(`timesheet-exceptions-${this.weekStart()}.csv`, [['Severity', 'Rule', 'Person', 'Finding', 'Detail', 'Date', 'Work item']]
      .concat(this.shown().map(f => [f.severity, f.rule, f.userName, f.title, f.detail, f.date ?? '', f.workItemCode ?? ''])));
  }
}
