import { Component, computed, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Ctx, accuracy, capacityOf, delivery, h, hoursByClass, num, p, pct, sum } from '../report-model';

/** Landing tab: headline numbers, the report catalog with each report's live headline, and data-quality gaps. */
@Component({
  selector: 'app-report-center',
  standalone: true,
  imports: [CommonModule],
  template: `
  @if (k(); as k) {
    <div class="grid grid-cols-6 gap-4 mb-6">
      <div class="kpi"><div class="kpi-l">Items completed</div><div class="kpi-v">{{ k.d.completed }}</div><div class="kpi-s">{{ p(k.d.onTimePct) }} on time</div></div>
      <div class="kpi"><div class="kpi-l">Hours logged</div><div class="kpi-v">{{ h(k.hours) }}</div><div class="kpi-s">{{ p(k.util) }} utilization</div></div>
      <div class="kpi"><div class="kpi-l">Billable share</div><div class="kpi-v">{{ p(k.billPct) }}</div><div class="kpi-s">{{ h(k.cls.Billable) }} billable</div></div>
      <div class="kpi"><div class="kpi-l">Estimates within ±20%</div><div class="kpi-v">{{ p(k.a.withinPct) }}</div><div class="kpi-s">{{ k.a.n }} measurable items</div></div>
      <div class="kpi" [class.kpi-bad]="k.d.overdueOpen"><div class="kpi-l">Overdue now</div><div class="kpi-v">{{ k.d.overdueOpen }}</div><div class="kpi-s">of {{ k.d.open }} open items</div></div>
      <div class="kpi"><div class="kpi-l">Timesheets approved</div><div class="kpi-v">{{ k.approved }}</div><div class="kpi-s">{{ k.pending }} waiting</div></div>
    </div>

    <div class="grid grid-cols-3 gap-5">
      <div class="card col-span-2">
        <div class="card-head"><h2 class="card-h">Reports</h2><span class="text-[11px] text-slate-400">All computed live from the data in range and filters above</span></div>
        @for (r of catalog(); track r.tab) {
          <button (click)="open.emit(r.tab)" class="w-full text-left px-5 py-3 border-t border-slate-100 hover:bg-slate-50 flex items-center gap-4">
            <div class="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0"><i class="pi" [class]="r.icon"></i></div>
            <div class="flex-1 min-w-0">
              <div class="text-[13px] font-extrabold">{{ r.tab }} <span class="ml-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider">{{ r.category }}</span></div>
              <div class="text-[12px] text-slate-500">{{ r.question }}</div>
            </div>
            <div class="text-right shrink-0"><div class="text-[14px] font-extrabold">{{ r.headline }}</div><div class="text-[10px] text-slate-400">{{ r.sub }}</div></div>
            <i class="pi pi-chevron-right text-[10px] text-slate-300"></i>
          </button>
        }
      </div>

      <div class="flex flex-col gap-5">
        <div class="card">
          <div class="card-head"><h2 class="card-h">Data in scope</h2></div>
          @for (x of coverage(); track x.label) {
            <div class="px-5 py-1.5 flex justify-between text-[12px]"><span class="text-slate-500">{{ x.label }}</span><span class="font-bold">{{ x.value }}</span></div>
          }
        </div>
        <div class="card">
          <div class="card-head"><h2 class="card-h">Gaps that weaken these reports</h2></div>
          @for (g of gaps(); track g.label) {
            <div class="px-5 py-2 border-t border-slate-100 text-[12px]">
              <div class="flex justify-between"><span class="font-bold">{{ g.label }}</span><span class="font-extrabold" [class]="g.n ? 'text-amber-600' : 'text-emerald-600'">{{ g.n }}</span></div>
              <div class="text-[11px] text-slate-400">{{ g.affects }}</div>
            </div>
          }
        </div>
      </div>
    </div>
  }`
})
export class ReportCenterComponent {
  ctx = input.required<Ctx>();
  open = output<string>();
  readonly h = h; readonly p = p;

  k = computed(() => {
    const c = this.ctx(), hours = sum(c.time.map(t => t.hours)), cls = hoursByClass(c, c.time);
    const ids = new Set(c.people.map(x => x.id));
    const sheets = c.ds.timesheets.filter(s => ids.has(s.userId));
    return { d: delivery(c), a: accuracy(c), hours, cls, billPct: pct(cls.Billable, hours), util: pct(hours, sum(c.people.map(pe => capacityOf(c, pe)))),
      approved: sheets.filter(s => s.status === 'Approved').length, pending: sheets.filter(s => s.status === 'Submitted').length };
  });

  catalog = computed(() => {
    const c = this.ctx(), k = this.k();
    const projects = c.projects.length, budgeted = c.projects.filter(x => x.budget).length;
    const overBudget = c.projects.filter(x => x.budget && x.spent > x.budget).length;
    const companies = new Set(c.projects.map(x => x.companyName ?? 'No company')).size;
    const teams = new Set(c.people.map(x => x.team || x.department || 'No team')).size;
    return [
      { tab: 'Delivery', category: 'Delivery', icon: 'pi-send', question: 'How much got done, how fast, and on time?', headline: `${k.d.completed} done`, sub: `${p(k.d.onTimePct)} on time · median ${k.d.medianCycle == null ? '—' : num(k.d.medianCycle) + 'd'}` },
      { tab: 'Utilization', category: 'Capacity', icon: 'pi-chart-bar', question: 'How much of people\'s time is logged, and how much is billable?', headline: p(k.util), sub: `${h(k.hours)} logged · ${p(k.billPct)} billable` },
      { tab: 'Estimation Accuracy', category: 'Delivery', icon: 'pi-calculator', question: 'How close is logged time to estimates?', headline: p(k.a.withinPct), sub: `within ±20% · ${k.a.over} overran` },
      { tab: 'Project Performance', category: 'Portfolio', icon: 'pi-briefcase', question: 'Which projects are on track for scope, schedule and budget?', headline: `${projects} projects`, sub: `${overBudget} over budget · ${budgeted} budgeted` },
      { tab: 'Team Performance', category: 'People', icon: 'pi-users', question: 'How are teams delivering and estimating?', headline: `${teams} teams`, sub: `${c.people.length} people` },
      { tab: 'Customer Performance', category: 'Portfolio', icon: 'pi-building', question: 'Effort, spend and delivery per customer company', headline: `${companies} customers`, sub: 'by project company' },
      { tab: 'Timesheet Analysis', category: 'Governance', icon: 'pi-clock', question: 'Are timesheets submitted, approved and well documented?', headline: `${k.approved} approved`, sub: `${k.pending} waiting` },
      { tab: 'Cost & Profitability', category: 'Financial', icon: 'pi-wallet', question: 'Budget vs spend, burn rate and runway (labour with your rates)', headline: `${overBudget} over`, sub: 'budget, from expenses' }
    ];
  });

  coverage = computed(() => {
    const c = this.ctx();
    return [
      { label: 'Projects', value: c.projects.length }, { label: 'Work items', value: c.items.length },
      { label: 'Time entries in range', value: c.time.length }, { label: 'People', value: c.people.length },
      { label: 'Expenses in range', value: c.ds.expenses.filter(e => c.projects.some(x => x.id === e.projectId) && e.date >= c.ds.from && e.date <= c.ds.to).length },
      { label: 'Timesheets in range', value: c.ds.timesheets.length }
    ];
  });

  gaps = computed(() => {
    const c = this.ctx(), open = c.items.filter(i => i.status !== 'Done');
    return [
      { label: 'Open items without an estimate', n: open.filter(i => i.estimateHours == null).length, affects: 'Estimation accuracy, capacity planning' },
      { label: 'Open items without a due date', n: open.filter(i => !i.dueDate).length, affects: 'On-time delivery, overdue counts' },
      { label: 'Projects without a budget', n: c.projects.filter(x => !x.budget).length, affects: 'Project performance, cost' },
      { label: 'Projects without an accounting model', n: c.projects.filter(x => x.classification === 'Unclassified').length, affects: 'Billable / CapEx / OpEx split' },
      { label: 'Projects without start/end dates', n: c.projects.filter(x => !x.startDate || !x.endDate).length, affects: 'Schedule health' },
      { label: 'People without a team or department', n: c.people.filter(x => !x.team && !x.department).length, affects: 'Team performance, utilization by team' }
    ];
  });
}
