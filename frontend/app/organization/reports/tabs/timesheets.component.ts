import { Component, computed, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Ctx, addDays, csv, h, median, num, p, parse, pct, short, sum } from '../report-model';

/** Timesheet discipline over the range: submissions, approvals, turnaround, rejections, notes, weekend work. */
@Component({
  selector: 'app-report-timesheets',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
  @if (k(); as k) {
    <div class="grid grid-cols-6 gap-4 mb-5">
      <div class="kpi"><div class="kpi-l">Submitted</div><div class="kpi-v">{{ p(k.submittedPct) }}</div><div class="kpi-s">{{ k.submitted }} of {{ k.expected }} ended weeks with time</div></div>
      <div class="kpi"><div class="kpi-l">Approved</div><div class="kpi-v text-emerald-700">{{ k.approved }}</div><div class="kpi-s">{{ k.pending }} waiting</div></div>
      <div class="kpi" [class.kpi-bad]="k.rejected"><div class="kpi-l">Rejected (open)</div><div class="kpi-v">{{ k.rejected }}</div></div>
      <div class="kpi"><div class="kpi-l">Approval turnaround</div><div class="kpi-v">{{ k.turnaround == null ? '—' : h(k.turnaround) }}</div><div class="kpi-s">median, submit → decision</div></div>
      <div class="kpi"><div class="kpi-l">Late submissions</div><div class="kpi-v">{{ k.late }}</div><div class="kpi-s">submitted after the following Tuesday</div></div>
      <div class="kpi"><div class="kpi-l">Entries without notes</div><div class="kpi-v">{{ p(k.noNotePct) }}</div><div class="kpi-s">{{ h(k.weekend) }} on weekends</div></div>
    </div>

    <div class="card">
      <div class="card-head"><h2 class="card-h">Person × week</h2>
        <div class="flex items-center gap-3">
          <div class="flex gap-1.5 text-[10px] font-bold">@for (s of statuses; track s) { <span class="cell" [class]="scls(s)">{{ s === 'Draft' ? 'Not submitted' : s }}</span> }</div>
          <button class="btn-sm" (click)="exportCsv()"><i class="pi pi-download text-[10px]"></i> CSV</button>
        </div>
      </div>
      <div class="overflow-x-auto">
      <table class="tbl">
        <thead><tr><th class="text-left">Person</th>@for (w of ctx().weeks; track w) { <th>{{ short(w) }}</th> }<th>Total</th></tr></thead>
        <tbody>
          @for (r of grid(); track r.id) {
            <tr><td class="text-left font-bold whitespace-nowrap">{{ r.name }}</td>
              @for (c of r.cells; track c.week) {
                <td><span class="cell min-w-[52px]" [class]="c.hours || c.status !== 'Draft' ? scls(c.status) : 'text-slate-300'" [title]="c.status + (c.future ? ' (week not over)' : '')">{{ c.hours ? num(c.hours) : '·' }}</span></td>
              }
              <td class="font-extrabold">{{ h(r.total) }}</td></tr>
          } @empty { <tr><td [attr.colspan]="ctx().weeks.length + 2" class="empty">No people in scope.</td></tr> }
        </tbody>
      </table>
      </div>
      <p class="px-5 py-3 text-[11px] text-slate-400 border-t border-slate-100">Hours come from time entries; the colour is the timesheet's current status. Only weeks that have ended and have time logged count as expected submissions. Manage them in <a routerLink="/timesheets/team-overview" class="text-indigo-600 font-bold">Timesheets</a>.</p>
    </div>
  }`
})
export class TimesheetsReportComponent {
  ctx = input.required<Ctx>();
  readonly h = h; readonly p = p; readonly num = num; readonly short = short;
  readonly statuses = ['Draft', 'Submitted', 'Approved', 'Rejected'];

  grid = computed(() => {
    const c = this.ctx();
    const sheet = new Map(c.ds.timesheets.map(s => [s.userId + '|' + s.weekStart, s]));
    return c.people.map(pe => {
      const cells = c.weeks.map(w => {
        const end = addDays(w, 6);
        const hours = sum(c.time.filter(t => t.userId === pe.id && t.date >= w && t.date <= end).map(t => t.hours));
        const s = sheet.get(pe.id + '|' + w);
        return { week: w, hours, status: s?.status ?? 'Draft', sheet: s, ended: end < c.ds.today, future: end >= c.ds.today };
      });
      return { id: pe.id, name: pe.name, cells, total: sum(cells.map(x => x.hours)) };
    }).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  });

  k = computed(() => {
    const c = this.ctx(), cells = this.grid().flatMap(r => r.cells);
    const expected = cells.filter(x => x.ended && x.hours > 0);
    const submitted = expected.filter(x => x.status === 'Submitted' || x.status === 'Approved');
    const sheets = cells.map(x => x.sheet).filter(s => !!s);
    const turn = sheets.filter(s => s!.submittedAt && s!.decidedAt && s!.status !== 'Submitted')
      .map(s => (new Date(s!.decidedAt!).getTime() - new Date(s!.submittedAt!).getTime()) / 3_600_000);
    const late = sheets.filter(s => s!.submittedAt && s!.submittedAt.slice(0, 10) > addDays(s!.weekStart, 8)).length;
    const weekend = sum(c.time.filter(t => { const d = parse(t.date).getDay(); return d === 0 || d === 6; }).map(t => t.hours));
    return { expected: expected.length, submitted: submitted.length, submittedPct: pct(submitted.length, expected.length),
      approved: cells.filter(x => x.status === 'Approved').length, pending: cells.filter(x => x.status === 'Submitted').length,
      rejected: cells.filter(x => x.status === 'Rejected').length, turnaround: median(turn), late,
      noNotePct: pct(c.time.filter(t => !t.hasNote).length, c.time.length), weekend };
  });

  scls(s: string) {
    return s === 'Approved' ? 'bg-emerald-50 text-emerald-700' : s === 'Submitted' ? 'bg-amber-50 text-amber-700' : s === 'Rejected' ? 'bg-red-50 text-red-700' : 'bg-slate-100 text-slate-600';
  }

  exportCsv() {
    const rows: string[][] = [['Person', 'Week start', 'Hours', 'Status']];
    for (const r of this.grid()) for (const c of r.cells) rows.push([r.name, c.week, c.hours.toFixed(2), c.status]);
    csv(`timesheet-analysis-${this.ctx().ds.from}-${this.ctx().ds.to}.csv`, rows);
  }
}
