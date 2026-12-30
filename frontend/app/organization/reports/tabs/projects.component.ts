import { Component, computed, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Ctx, csv, daysBetween, delivery, h, money, p, pct, sum } from '../report-model';

type Health = 'On track' | 'At risk' | 'Off track' | 'No plan';
const RANK: Record<Health, number> = { 'Off track': 0, 'At risk': 1, 'On track': 2, 'No plan': 3 };

/**
 * Per project: budget burn, estimated vs logged hours, work done, requirements and schedule. Health compares work
 * done against time elapsed and budget used (no earned-value data beyond that exists).
 */
@Component({
  selector: 'app-report-projects',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
    <div class="grid grid-cols-4 gap-4 mb-5">
      @for (hl of healths; track hl) {
        <div class="kpi"><div class="kpi-l">{{ hl }}</div><div class="kpi-v" [class]="hcls(hl).split(' ')[1]">{{ count(hl) }}</div><div class="kpi-s">projects</div></div>
      }
    </div>
    <div class="card">
      <div class="card-head"><h2 class="card-h">Projects</h2><button class="btn-sm" (click)="exportCsv()"><i class="pi pi-download text-[10px]"></i> CSV</button></div>
      <table class="tbl">
        <thead><tr><th class="text-left">Project</th><th>Health</th><th>Work done</th><th>Time elapsed</th><th>Budget used</th><th>Hours used</th><th>Done in range</th><th>Overdue</th><th>Requirements</th><th>Criteria verified</th></tr></thead>
        <tbody>
          @for (r of rows(); track r.id) {
            <tr>
              <td class="text-left"><a [routerLink]="['/projects', r.id]" class="font-bold hover:text-indigo-700">{{ r.name }}</a><div class="text-[10px] text-slate-400">{{ r.code }} · {{ r.company || 'No company' }} · {{ r.status || '—' }}</div></td>
              <td><span class="cell" [class]="hcls(r.health)" [title]="r.why">{{ r.health }}</span></td>
              <td>{{ p(r.workPct) }}<div class="text-[10px] text-slate-400">{{ r.done }}/{{ r.total }} items</div></td>
              <td>{{ p(r.timePct) }}<div class="text-[10px] text-slate-400">{{ r.endDate ? (r.daysLeft! >= 0 ? r.daysLeft + 'd left' : -r.daysLeft! + 'd past end') : 'no end date' }}</div></td>
              <td>{{ p(r.budgetPct) }}<div class="text-[10px] text-slate-400">{{ money(r.spent) }} / {{ r.budget == null ? '—' : money(r.budget) }}</div></td>
              <td>{{ p(r.hoursPct) }}<div class="text-[10px] text-slate-400">{{ h(r.logged) }} / {{ r.estHours == null ? '—' : h(r.estHours) }}</div></td>
              <td class="font-bold">{{ r.s.completed }}<div class="text-[10px] text-slate-400 font-medium">{{ p(r.s.onTimePct) }} on time</div></td>
              <td [class.text-red-600]="r.s.overdueOpen" class="font-bold">{{ r.s.overdueOpen }}</td>
              <td>{{ r.reqApproved }}/{{ r.reqTotal }}<div class="text-[10px] text-slate-400">approved</div></td>
              <td>{{ r.criteriaTotal ? r.criteriaVerified + '/' + r.criteriaTotal : '—' }}</td>
            </tr>
          } @empty { <tr><td colspan="10" class="empty">No projects in scope.</td></tr> }
        </tbody>
      </table>
      <p class="px-5 py-3 text-[11px] text-slate-400 border-t border-slate-100">Health: <b>Off track</b> if the end date has passed with work open, or budget/hours used run 25+ points ahead of work done · <b>At risk</b> if time elapsed runs 15+ points ahead of work done, or anything is overdue · <b>No plan</b> without work items. Hours used = hours logged on its items ÷ the project's estimated hours.</p>
    </div>`
})
export class ProjectsReportComponent {
  ctx = input.required<Ctx>();
  readonly h = h; readonly p = p; readonly money = money;
  readonly healths: Health[] = ['On track', 'At risk', 'Off track', 'No plan'];

  rows = computed(() => {
    const c = this.ctx(), today = c.ds.today;
    return c.projects.map(pr => {
      const items = c.items.filter(i => i.projectId === pr.id);
      const done = items.filter(i => i.status === 'Done').length;
      const logged = sum(items.map(i => i.loggedHours));
      const reqs = c.ds.requirements.filter(r => r.projectId === pr.id);
      const workPct = pct(done, items.length);
      const timePct = pr.startDate && pr.endDate ? Math.max(0, Math.min(100, Math.round(daysBetween(pr.startDate, today) / Math.max(1, daysBetween(pr.startDate, pr.endDate)) * 100))) : null;
      const budgetPct = pr.budget ? pct(pr.spent, pr.budget) : null;
      const hoursPct = pr.estimatedHours ? pct(logged, pr.estimatedHours) : null;
      const s = delivery(c, items);
      const daysLeft = pr.endDate ? daysBetween(today, pr.endDate) : null;
      let health: Health = 'On track', why = 'Work done keeps pace with time and spend';
      const w = workPct ?? 0;
      if (!items.length) { health = 'No plan'; why = 'No work items yet'; }
      else if (daysLeft != null && daysLeft < 0 && done < items.length) { health = 'Off track'; why = 'End date passed with work open'; }
      else if ((budgetPct ?? 0) - w >= 25 || (hoursPct ?? 0) - w >= 25) { health = 'Off track'; why = 'Spend or hours running well ahead of work done'; }
      else if ((timePct ?? 0) - w >= 15 || s.overdueOpen > 0) { health = 'At risk'; why = s.overdueOpen ? `${s.overdueOpen} overdue items` : 'Time elapsed ahead of work done'; }
      return { id: pr.id, code: pr.code, name: pr.name, company: pr.companyName, status: pr.status, endDate: pr.endDate, daysLeft,
        total: items.length, done, workPct, timePct, budget: pr.budget, spent: pr.spent, budgetPct, estHours: pr.estimatedHours, logged, hoursPct, s,
        reqTotal: reqs.length, reqApproved: reqs.filter(r => r.status === 'Approved').length,
        criteriaTotal: sum(reqs.map(r => r.criteria)), criteriaVerified: sum(reqs.map(r => r.verified)), health, why };
    }).sort((a, b) => RANK[a.health] - RANK[b.health] || a.name.localeCompare(b.name));
  });

  count(hl: Health) { return this.rows().filter(r => r.health === hl).length; }
  hcls(hl: Health) {
    return hl === 'On track' ? 'bg-emerald-50 text-emerald-700' : hl === 'At risk' ? 'bg-amber-50 text-amber-700' : hl === 'Off track' ? 'bg-red-50 text-red-700' : 'bg-slate-50 text-slate-500';
  }

  exportCsv() {
    csv(`project-performance-${this.ctx().ds.to}.csv`, [['Project', 'Company', 'Status', 'Health', 'Reason', 'Items done', 'Items total', 'Work %', 'Time elapsed %', 'Budget', 'Spent', 'Budget %', 'Est hours', 'Logged hours', 'Hours %', 'Completed in range', 'Overdue open', 'Requirements approved', 'Requirements total']]
      .concat(this.rows().map(r => [r.name, r.company ?? '', r.status ?? '', r.health, r.why, String(r.done), String(r.total), String(r.workPct ?? ''), String(r.timePct ?? ''),
        String(r.budget ?? ''), String(r.spent), String(r.budgetPct ?? ''), String(r.estHours ?? ''), r.logged.toFixed(2), String(r.hoursPct ?? ''),
        String(r.s.completed), String(r.s.overdueOpen), String(r.reqApproved), String(r.reqTotal)])));
  }
}
