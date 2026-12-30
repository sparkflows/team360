import { Component, computed, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Ctx, accuracy, capacityOf, csv, delivery, h, hoursByClass, num, p, pct, sum, teamOf } from '../report-model';

/** Per team (User.team, else department): hours, utilization, delivery, estimate accuracy, open/overdue work. */
@Component({
  selector: 'app-report-teams',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="card">
      <div class="card-head"><h2 class="card-h">Teams</h2><button class="btn-sm" (click)="exportCsv()"><i class="pi pi-download text-[10px]"></i> CSV</button></div>
      <table class="tbl">
        <thead><tr><th class="text-left">Team</th><th>People</th><th>Logged</th><th>Utilization</th><th>Billable</th><th>Completed</th><th>On time</th><th>Median cycle</th><th>Within ±20%</th><th>Open</th><th>Overdue</th></tr></thead>
        <tbody>
          @for (r of rows(); track r.team) {
            <tr><td class="text-left font-bold">{{ r.team }}</td><td>{{ r.n }}</td><td class="font-bold">{{ h(r.logged) }}</td><td>{{ p(r.util) }}</td><td>{{ p(r.billPct) }}</td>
              <td class="font-bold">{{ r.s.completed }}</td><td>{{ p(r.s.onTimePct) }}</td><td>{{ r.s.medianCycle == null ? '—' : num(r.s.medianCycle) + 'd' }}</td>
              <td>{{ p(r.acc.withinPct) }}</td><td>{{ r.s.open }}</td><td [class.text-red-600]="r.s.overdueOpen" class="font-bold">{{ r.s.overdueOpen }}</td></tr>
          } @empty { <tr><td colspan="11" class="empty">No teams in scope.</td></tr> }
        </tbody>
      </table>
      <p class="px-5 py-3 text-[11px] text-slate-400 border-t border-slate-100">Work items count toward their assignee's team; unassigned items aren't in any team. People are grouped by their team, or department when no team is set.</p>
    </div>`
})
export class TeamsReportComponent {
  ctx = input.required<Ctx>();
  readonly h = h; readonly p = p; readonly num = num;

  rows = computed(() => {
    const c = this.ctx(), groups = new Map<string, string[]>();
    for (const pe of c.people) groups.set(teamOf(pe), [...(groups.get(teamOf(pe)) ?? []), pe.id]);
    return [...groups].map(([team, ids]) => {
      const set = new Set(ids);
      const time = c.time.filter(t => set.has(t.userId ?? ''));
      const items = c.items.filter(i => i.assigneeId && set.has(i.assigneeId));
      const logged = sum(time.map(t => t.hours));
      return { team, n: ids.length, logged, util: pct(logged, sum(ids.map(id => capacityOf(c, c.personById.get(id) ?? null)))), billPct: pct(hoursByClass(c, time).Billable, logged),
        s: delivery(c, items), acc: accuracy(c, items) };
    }).sort((a, b) => b.logged - a.logged);
  });

  exportCsv() {
    csv(`team-performance-${this.ctx().ds.from}-${this.ctx().ds.to}.csv`, [['Team', 'People', 'Logged h', 'Utilization %', 'Billable %', 'Completed', 'On time %', 'Median cycle days', 'Within ±20% %', 'Open', 'Overdue']]
      .concat(this.rows().map(r => [r.team, String(r.n), r.logged.toFixed(2), String(r.util ?? ''), String(r.billPct ?? ''), String(r.s.completed),
        String(r.s.onTimePct ?? ''), r.s.medianCycle == null ? '' : r.s.medianCycle.toFixed(1), String(r.acc.withinPct ?? ''), String(r.s.open), String(r.s.overdueOpen)])));
  }
}
