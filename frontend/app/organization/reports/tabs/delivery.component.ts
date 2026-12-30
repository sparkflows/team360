import { Component, computed, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Ctx, accuracy, csv, d10, delivery, h, inRange, num, p, short } from '../report-model';

/** Throughput, on-time delivery and cycle time for work items in the range. */
@Component({
  selector: 'app-report-delivery',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
  @if (s(); as s) {
    <div class="grid grid-cols-5 gap-4 mb-5">
      <div class="kpi"><div class="kpi-l">Completed</div><div class="kpi-v">{{ s.completed }}</div><div class="kpi-s">{{ s.created }} created in range</div></div>
      <div class="kpi"><div class="kpi-l">On time</div><div class="kpi-v">{{ p(s.onTimePct) }}</div><div class="kpi-s">{{ s.onTime }} of {{ s.withDue }} with a due date</div></div>
      <div class="kpi"><div class="kpi-l">Median cycle time</div><div class="kpi-v">{{ s.medianCycle == null ? '—' : num(s.medianCycle) + 'd' }}</div><div class="kpi-s">created → done</div></div>
      <div class="kpi"><div class="kpi-l">In progress now</div><div class="kpi-v">{{ s.wip }}</div><div class="kpi-s">{{ s.open }} open in total</div></div>
      <div class="kpi" [class.kpi-bad]="s.overdueOpen"><div class="kpi-l">Overdue now</div><div class="kpi-v">{{ s.overdueOpen }}</div><div class="kpi-s">open past their due date</div></div>
    </div>

    <div class="card mb-5 p-5">
      <div class="flex items-center justify-between mb-3">
        <h2 class="card-h">Created vs completed per week</h2>
        <div class="flex gap-3 text-[10px] font-bold text-slate-500"><span><span class="inline-block w-2.5 h-2.5 rounded-sm bg-slate-300"></span> Created</span><span><span class="inline-block w-2.5 h-2.5 rounded-sm bg-emerald-500"></span> Completed</span></div>
      </div>
      <div class="flex items-end gap-2 h-36">
        @for (w of weekly(); track w.week) {
          <div class="flex-1 flex flex-col items-center justify-end h-full gap-0.5" [title]="'Week of ' + short(w.week) + ': ' + w.created + ' created, ' + w.completed + ' completed'">
            <div class="text-[9px] font-bold text-slate-500">{{ w.completed || '' }}</div>
            <div class="w-full flex items-end gap-0.5 justify-center h-full">
              <div class="w-1/2 max-w-[18px] bg-slate-300 rounded-t" [style.height.%]="w.created / maxW() * 100"></div>
              <div class="w-1/2 max-w-[18px] bg-emerald-500 rounded-t" [style.height.%]="w.completed / maxW() * 100"></div>
            </div>
          </div>
        }
      </div>
      <div class="flex gap-2 mt-1">@for (w of weekly(); track w.week) { <div class="flex-1 text-center text-[9px] text-slate-400 font-bold">{{ short(w.week) }}</div> }</div>
    </div>

    <div class="grid grid-cols-3 gap-5">
      <div class="card col-span-2">
        <div class="card-head"><h2 class="card-h">By project</h2><button class="btn-sm" (click)="exportCsv()"><i class="pi pi-download text-[10px]"></i> CSV</button></div>
        <table class="tbl">
          <thead><tr><th class="text-left">Project</th><th>Created</th><th>Completed</th><th>On time</th><th>Median cycle</th><th>Open</th><th>Overdue</th><th>Est. accuracy</th></tr></thead>
          <tbody>
            @for (r of byProject(); track r.id) {
              <tr><td class="text-left font-bold">{{ r.name }}<div class="text-[10px] text-slate-400 font-medium">{{ r.company }}</div></td>
                <td>{{ r.s.created }}</td><td class="font-bold">{{ r.s.completed }}</td><td>{{ p(r.s.onTimePct) }}</td>
                <td>{{ r.s.medianCycle == null ? '—' : num(r.s.medianCycle) + 'd' }}</td><td>{{ r.s.open }}</td>
                <td [class.text-red-600]="r.s.overdueOpen">{{ r.s.overdueOpen }}</td><td>{{ p(r.acc.withinPct) }}</td></tr>
            } @empty { <tr><td colspan="8" class="empty">No projects in scope.</td></tr> }
          </tbody>
        </table>
      </div>
      <div class="card">
        <div class="card-head"><h2 class="card-h">By type (completed)</h2></div>
        @for (t of byType(); track t.type) {
          <div class="px-5 py-2 flex items-center gap-3 text-[12px]">
            <span class="w-20 font-bold truncate">{{ t.type }}</span>
            <div class="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden"><div class="h-full bg-indigo-500" [style.width.%]="t.n / maxType() * 100"></div></div>
            <span class="w-8 text-right font-bold">{{ t.n }}</span>
          </div>
        } @empty { <p class="empty">Nothing completed in range.</p> }
      </div>
    </div>
  }`
})
export class DeliveryReportComponent {
  ctx = input.required<Ctx>();
  readonly p = p; readonly num = num; readonly short = short; readonly h = h;

  s = computed(() => delivery(this.ctx()));
  weekly = computed(() => {
    const c = this.ctx();
    return c.weeks.map(w => {
      const end = w.slice(0, 10), next = new Date(new Date(end).getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
      const inWeek = (s: string | null) => { const d = d10(s); return !!d && d >= end && d < next && inRange(c, s); };
      return { week: w, created: c.items.filter(i => inWeek(i.createdAt)).length, completed: c.items.filter(i => i.status === 'Done' && inWeek(i.completedAt)).length };
    });
  });
  maxW = computed(() => Math.max(1, ...this.weekly().map(w => Math.max(w.created, w.completed))));
  byProject = computed(() => {
    const c = this.ctx();
    return c.projects.map(pr => {
      const items = c.items.filter(i => i.projectId === pr.id);
      return { id: pr.id, name: pr.name, company: pr.companyName ?? '', s: delivery(c, items), acc: accuracy(c, items) };
    }).filter(r => r.s.created || r.s.completed || r.s.open).sort((a, b) => b.s.completed - a.s.completed);
  });
  byType = computed(() => {
    const m = new Map<string, number>();
    for (const i of this.ctx().items) if (i.status === 'Done' && inRange(this.ctx(), i.completedAt)) m.set(i.type, (m.get(i.type) ?? 0) + 1);
    return [...m].map(([type, n]) => ({ type, n })).sort((a, b) => b.n - a.n);
  });
  maxType = computed(() => Math.max(1, ...this.byType().map(t => t.n)));

  exportCsv() {
    csv(`delivery-${this.ctx().ds.from}-${this.ctx().ds.to}.csv`, [['Project', 'Company', 'Created', 'Completed', 'On time %', 'Median cycle days', 'Open', 'Overdue', 'Within ±20% of estimate %']]
      .concat(this.byProject().map(r => [r.name, r.company, String(r.s.created), String(r.s.completed), String(r.s.onTimePct ?? ''),
        r.s.medianCycle == null ? '' : r.s.medianCycle.toFixed(1), String(r.s.open), String(r.s.overdueOpen), String(r.acc.withinPct ?? '')])));
  }
}
