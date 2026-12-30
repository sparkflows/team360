import { Component, computed, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Ctx, csv, delivery, h, hoursByClass, money, p, pct, sum } from '../report-model';

/** Per company (the project's company): projects, hours, spend vs budget, delivery and open requirements. */
@Component({
  selector: 'app-report-customers',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="card">
      <div class="card-head"><h2 class="card-h">Customers</h2><button class="btn-sm" (click)="exportCsv()"><i class="pi pi-download text-[10px]"></i> CSV</button></div>
      <table class="tbl">
        <thead><tr><th class="text-left">Company</th><th>Projects</th><th>Hours (range)</th><th>Billable</th><th>Budget</th><th>Spent</th><th>Budget used</th><th>Completed</th><th>On time</th><th>Overdue</th><th>Open requirements</th></tr></thead>
        <tbody>
          @for (r of rows(); track r.company) {
            <tr><td class="text-left font-bold">{{ r.company }}</td><td>{{ r.projects }}<div class="text-[10px] text-slate-400">{{ r.active }} active</div></td>
              <td class="font-bold">{{ h(r.hours) }}</td><td>{{ h(r.billable) }}</td><td>{{ money(r.budget) }}</td><td>{{ money(r.spent) }}</td><td>{{ p(r.budgetPct) }}</td>
              <td class="font-bold">{{ r.s.completed }}</td><td>{{ p(r.s.onTimePct) }}</td><td [class.text-red-600]="r.s.overdueOpen" class="font-bold">{{ r.s.overdueOpen }}</td><td>{{ r.openReqs }}</td></tr>
          } @empty { <tr><td colspan="11" class="empty">No projects in scope.</td></tr> }
        </tbody>
      </table>
      <p class="px-5 py-3 text-[11px] text-slate-400 border-t border-slate-100">Customers are the companies set on projects. There's no customer satisfaction or SLA data, so this covers effort, spend and delivery.</p>
    </div>`
})
export class CustomersReportComponent {
  ctx = input.required<Ctx>();
  readonly h = h; readonly p = p; readonly money = money;

  rows = computed(() => {
    const c = this.ctx(), m = new Map<string, typeof c.projects>();
    for (const pr of c.projects) m.set(pr.companyName ?? 'No company', [...(m.get(pr.companyName ?? 'No company') ?? []), pr]);
    return [...m].map(([company, prs]) => {
      const ids = new Set(prs.map(x => x.id));
      const time = c.time.filter(t => ids.has(t.projectId!));
      const budget = sum(prs.map(x => x.budget ?? 0)), spent = sum(prs.map(x => x.spent));
      return { company, projects: prs.length, active: prs.filter(x => x.status === 'Active').length,
        hours: sum(time.map(t => t.hours)), billable: hoursByClass(c, time).Billable, budget, spent, budgetPct: budget ? pct(spent, budget) : null,
        s: delivery(c, c.items.filter(i => ids.has(i.projectId))),
        openReqs: c.ds.requirements.filter(r => ids.has(r.projectId) && r.status !== 'Approved' && r.status !== 'Declined').length };
    }).sort((a, b) => b.hours - a.hours || a.company.localeCompare(b.company));
  });

  exportCsv() {
    csv(`customers-${this.ctx().ds.from}-${this.ctx().ds.to}.csv`, [['Company', 'Projects', 'Active', 'Hours', 'Billable h', 'Budget', 'Spent', 'Budget %', 'Completed', 'On time %', 'Overdue', 'Open requirements']]
      .concat(this.rows().map(r => [r.company, String(r.projects), String(r.active), r.hours.toFixed(2), r.billable.toFixed(2), String(r.budget), String(r.spent),
        String(r.budgetPct ?? ''), String(r.s.completed), String(r.s.onTimePct ?? ''), String(r.s.overdueOpen), String(r.openReqs)])));
  }
}
