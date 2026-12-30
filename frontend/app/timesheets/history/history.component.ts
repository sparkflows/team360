import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { STATUS_CLASS, TimesheetsService, WeekSummary, WeekView } from '../timesheets.service';
import { WeekDetailComponent } from '../week-detail.component';
import * as F from '../ts-format';
import { AuthService } from '../../auth/auth.service';

/** My past weeks (any with time or a timesheet), grouped by quarter, with the selected week's detail. ?week= selects. */
@Component({
  selector: 'app-history',
  standalone: true,
  imports: [CommonModule, RouterModule, WeekDetailComponent],
  templateUrl: './history.component.html',
  styleUrls: ['./history.component.scss']
})
export class HistoryComponent implements OnInit {
  readonly auth = inject(AuthService);
  private timesheets = inject(TimesheetsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly F = F;
  readonly STATUS_CLASS = STATUS_CLASS;

  weeks = signal<WeekSummary[]>([]);
  selected = signal<string | null>(null);
  detail = signal<WeekView | null>(null);
  loading = signal(true);
  detailLoading = signal(false);
  loadError = signal<string | null>(null);

  groups = computed(() => {
    const m = new Map<string, WeekSummary[]>();
    for (const w of this.weeks()) {
      const d = F.parseDate(w.weekStart);
      const key = `Q${Math.floor(d.getMonth() / 3) + 1} ${d.getFullYear()}`;
      m.set(key, [...(m.get(key) ?? []), w]);
    }
    return [...m].map(([label, weeks]) => ({ label, weeks, hours: weeks.reduce((s, w) => s + w.totalHours, 0) }));
  });
  totals = computed(() => {
    const ws = this.weeks();
    return {
      approved: ws.filter(w => w.status === 'Approved').length,
      pending: ws.filter(w => w.status === 'Submitted').length,
      open: ws.filter(w => (w.status === 'Draft' || w.status === 'Rejected') && w.totalHours > 0).length
    };
  });

  async ngOnInit() {
    try {
      this.weeks.set(await this.timesheets.history());
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load your history.'));
    } finally {
      this.loading.set(false);
    }
    const asked = this.route.snapshot.queryParamMap.get('week');
    const pick = this.weeks().find(w => w.weekStart === asked)?.weekStart ?? this.weeks()[0]?.weekStart;
    if (pick) await this.select(pick);
  }

  async select(weekStart: string) {
    this.selected.set(weekStart);
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { week: weekStart } });
    this.detailLoading.set(true);
    try {
      const d = await this.timesheets.myWeek(weekStart);
      if (this.selected() === weekStart) this.detail.set(d);
    } catch (err) {
      this.loadError.set(F.errorMessage(err));
    } finally {
      this.detailLoading.set(false);
    }
  }

  exportAll() {
    F.csvDownload(`timesheet-history-${F.todayIso()}.csv`, [['Week start', 'Week end', 'Status', 'Hours', 'Entries', 'Submitted', 'Decided', 'Decided by']]
      .concat(this.weeks().map(w => [w.weekStart, w.weekEnd, w.status, String(w.totalHours), String(w.entries),
        w.submittedAt ?? '', w.decidedAt ?? '', w.decidedByName ?? ''])));
  }
}
