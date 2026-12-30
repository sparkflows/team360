import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Ctx, accuracy, csv, h, inRange, num, p, teamOf } from '../report-model';
import { RItem } from '../reports.service';

type By = 'project' | 'person' | 'type';

/** Items finished in the range: logged time against their estimate. ±20% counts as accurate. */
@Component({
  selector: 'app-report-estimation',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
  @if (a(); as a) {
    <div class="grid grid-cols-5 gap-4 mb-5">
      <div class="kpi"><div class="kpi-l">Within ±20%</div><div class="kpi-v">{{ p(a.withinPct) }}</div><div class="kpi-s">{{ a.within }} of {{ a.n }} measurable items</div></div>
      <div class="kpi"><div class="kpi-l">Logged ÷ estimated</div><div class="kpi-v">{{ a.ratio == null ? '—' : num(a.ratio * 100, 0) + '%' }}</div><div class="kpi-s">{{ a.ratio == null ? '' : a.ratio > 1 ? 'work ran over estimates' : 'work came in under' }}</div></div>
      <div class="kpi"><div class="kpi-l">Overran (&gt;120%)</div><div class="kpi-v text-red-700">{{ a.over }}</div></div>
      <div class="kpi"><div class="kpi-l">Under (&lt;80%)</div><div class="kpi-v text-amber-600">{{ a.under }}</div></div>
      <div class="kpi"><div class="kpi-l">Finished unestimated</div><div class="kpi-v">{{ a.unestimated }}</div><div class="kpi-s">can't be measured</div></div>
    </div>

    <div class="grid grid-cols-5 gap-5">
      <div class="card col-span-3">
        <div class="card-head">
          <div class="flex gap-1 text-[11px]">
            @for (b of bys; track b.key) { <button (click)="by.set(b.key)" class="px-2.5 py-1 rounded-md font-bold" [class]="by() === b.key ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:bg-slate-50'">By {{ b.label }}</button> }
          </div>
          <button class="btn-sm" (click)="exportCsv()"><i class="pi pi-download text-[10px]"></i> CSV</button>
        </div>
        <table class="tbl">
          <thead><tr><th class="text-left">{{ by() === 'project' ? 'Project' : by() === 'person' ? 'Assignee' : 'Type' }}</th><th>Items</th><th>Estimated</th><th>Logged</th><th>Logged ÷ est.</th><th>Within ±20%</th></tr></thead>
          <tbody>
            @for (r of groups(); track r.key) {
              <tr><td class="text-left font-bold">{{ r.label }}</td><td>{{ r.n }}</td><td>{{ h(r.est) }}</td><td>{{ h(r.logged) }}</td>
                <td [class]="r.ratio > 1.2 ? 'text-red-600 font-bold' : r.ratio < 0.8 ? 'text-amber-600 font-bold' : 'text-emerald-700 font-bold'">{{ num(r.ratio * 100, 0) }}%</td>
                <td>{{ p(r.withinPct) }}</td></tr>
            } @empty { <tr><td colspan="6" class="empty">No finished items with both an estimate and logged time in this range.</td></tr> }
          </tbody>
        </table>
      </div>
      <div class="card col-span-2">
        <div class="card-head"><h2 class="card-h">Biggest misses</h2></div>
        @for (x of worst(); track x.i.id) {
          <div class="px-5 py-2 border-t border-slate-100 flex items-center gap-3 text-[12px]">
            <div class="flex-1 min-w-0"><a [routerLink]="['/work-items/item', x.i.code]" class="font-mono text-[10px] font-bold text-slate-500 hover:text-indigo-600">{{ x.i.code }}</a> <span class="font-bold">{{ x.i.title }}</span></div>
            <span class="text-slate-500 shrink-0">{{ h(x.i.loggedHours) }} / {{ h(x.i.estimateHours) }}</span>
            <span class="w-14 text-right font-extrabold shrink-0" [class]="x.r > 1 ? 'text-red-600' : 'text-amber-600'">{{ x.r > 1 ? '+' : '' }}{{ num((x.r - 1) * 100, 0) }}%</span>
          </div>
        } @empty { <p class="empty">Nothing to show.</p> }
      </div>
    </div>
  }`
})
export class EstimationReportComponent {
  ctx = input.required<Ctx>();
  readonly h = h; readonly p = p; readonly num = num;
  readonly bys: { key: By; label: string }[] = [{ key: 'project', label: 'project' }, { key: 'person', label: 'assignee' }, { key: 'type', label: 'type' }];
  by = signal<By>('project');

  a = computed(() => accuracy(this.ctx()));
  private measurable = computed(() => this.ctx().items.filter(i => i.status === 'Done' && inRange(this.ctx(), i.completedAt)
    && (i.estimateHours ?? 0) > 0 && i.loggedHours > 0));

  groups = computed(() => {
    const c = this.ctx(), m = new Map<string, { label: string; items: RItem[] }>();
    for (const i of this.measurable()) {
      const [key, label] = this.by() === 'project' ? [i.projectId, c.projectById.get(i.projectId)?.name ?? '—']
        : this.by() === 'person' ? [i.assigneeId ?? '-', i.assigneeId ? (c.personById.get(i.assigneeId)?.name ?? 'Unknown') : 'Unassigned'] : [i.type, i.type];
      const g = m.get(key) ?? { label, items: [] };
      g.items.push(i);
      m.set(key, g);
    }
    return [...m].map(([key, g]) => {
      const est = g.items.reduce((s, i) => s + i.estimateHours!, 0), logged = g.items.reduce((s, i) => s + i.loggedHours, 0);
      const within = g.items.filter(i => Math.abs(i.loggedHours / i.estimateHours! - 1) <= 0.2).length;
      return { key, label: g.label, n: g.items.length, est, logged, ratio: logged / est, withinPct: Math.round(within / g.items.length * 100) };
    }).sort((a, b) => Math.abs(b.ratio - 1) - Math.abs(a.ratio - 1));
  });
  worst = computed(() => this.measurable().map(i => ({ i, r: i.loggedHours / i.estimateHours! }))
    .filter(x => Math.abs(x.r - 1) > 0.2).sort((a, b) => Math.abs(b.r - 1) - Math.abs(a.r - 1)).slice(0, 10));

  exportCsv() {
    const c = this.ctx();
    csv(`estimation-${c.ds.from}-${c.ds.to}.csv`, [['Code', 'Title', 'Project', 'Assignee', 'Team', 'Type', 'Estimate h', 'Logged h', 'Logged/Estimate']]
      .concat(this.measurable().map(i => {
        const pe = i.assigneeId ? c.personById.get(i.assigneeId) : undefined;
        return [i.code, i.title, c.projectById.get(i.projectId)?.name ?? '', pe?.name ?? '', teamOf(pe), i.type, String(i.estimateHours), String(i.loggedHours), (i.loggedHours / i.estimateHours!).toFixed(2)];
      })));
  }
}
