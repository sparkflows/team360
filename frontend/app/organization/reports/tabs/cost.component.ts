import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Ctx, csv, h, hoursByClass, inRange, money, num, p, pct, sum } from '../report-model';

const RATE_KEY = 'swos.reports.rates';
function readRates(): { cost: number | null; bill: number | null } {
  try { const r = JSON.parse(localStorage.getItem(RATE_KEY) ?? 'null'); return { cost: r?.cost ?? null, bill: r?.bill ?? null }; }
  catch { return { cost: null, bill: null }; }
}

/**
 * Budget vs spend per project from recorded expenses. Labour cost and revenue need rates, which the system doesn't
 * store: they're entered here as blended assumptions (kept in this browser only) and every derived figure says so.
 */
@Component({
  selector: 'app-report-cost',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="card p-4 mb-5 flex items-center gap-4 flex-wrap text-[12px]">
      <span class="font-bold text-slate-600"><i class="pi pi-sliders-h text-[11px]"></i> Assumptions (not stored in the system)</span>
      <label class="flex items-center gap-1.5">Blended cost rate / h <input type="number" min="0" step="1" [ngModel]="costRate()" (ngModelChange)="setRate('cost', $event)" placeholder="e.g. 60" class="w-24 px-2 py-1 border border-slate-200 rounded-md"></label>
      <label class="flex items-center gap-1.5">Bill rate / billable h <input type="number" min="0" step="1" [ngModel]="billRate()" (ngModelChange)="setRate('bill', $event)" placeholder="e.g. 120" class="w-24 px-2 py-1 border border-slate-200 rounded-md"></label>
      <span class="text-slate-400">Without rates, only recorded expenses are shown. Amounts are in each project's budget currency.</span>
    </div>

    @if (k(); as k) {
    <div class="grid grid-cols-5 gap-4 mb-5">
      <div class="kpi"><div class="kpi-l">Total budget</div><div class="kpi-v">{{ money(k.budget) }}</div><div class="kpi-s">{{ k.withBudget }} of {{ rows().length }} projects have one</div></div>
      <div class="kpi"><div class="kpi-l">Expenses (all time)</div><div class="kpi-v">{{ money(k.spent) }}</div><div class="kpi-s">{{ money(k.spentRange) }} in range</div></div>
      <div class="kpi"><div class="kpi-l">Labour cost (range)</div><div class="kpi-v">{{ costRate() ? money(k.laborRange) : '—' }}</div><div class="kpi-s">{{ h(k.hoursRange) }} × cost rate</div></div>
      <div class="kpi"><div class="kpi-l">Billable value (range)</div><div class="kpi-v">{{ billRate() ? money(k.revenueRange) : '—' }}</div><div class="kpi-s">{{ h(k.billableRange) }} × bill rate</div></div>
      <div class="kpi" [class.kpi-bad]="k.margin != null && k.margin < 0"><div class="kpi-l">Margin on billable work</div><div class="kpi-v">{{ k.margin == null ? '—' : money(k.margin) }}</div><div class="kpi-s">{{ k.margin == null ? 'needs both rates' : p(pct(k.margin, k.revenueRange)) + ' of billable value' }}</div></div>
    </div>

    <div class="grid grid-cols-3 gap-5">
      <div class="card col-span-2">
        <div class="card-head"><h2 class="card-h">By project</h2><button class="btn-sm" (click)="exportCsv()"><i class="pi pi-download text-[10px]"></i> CSV</button></div>
        <table class="tbl">
          <thead><tr><th class="text-left">Project</th><th>Budget</th><th>Expenses</th><th>Labour to date</th><th>Used</th><th>Remaining</th><th>Burn / week</th><th>Runway</th><th>Hours (range)</th></tr></thead>
          <tbody>
            @for (r of rows(); track r.id) {
              <tr><td class="text-left font-bold">{{ r.name }}<div class="text-[10px] text-slate-400 font-medium">{{ r.classification }}</div></td>
                <td>{{ money(r.budget) }}</td><td>{{ money(r.spent) }}</td><td>{{ costRate() ? money(r.laborAll) : '—' }}</td>
                <td><span class="cell" [class]="(r.usedPct ?? 0) > 100 ? 'bg-red-50 text-red-700' : (r.usedPct ?? 0) > 85 ? 'bg-amber-50 text-amber-700' : 'bg-slate-50 text-slate-600'">{{ p(r.usedPct) }}</span></td>
                <td [class.text-red-600]="(r.remaining ?? 0) < 0" class="font-bold">{{ money(r.remaining) }}</td>
                <td>{{ money(r.burn) }}</td><td>@if (r.remaining != null && r.remaining <= 0) { <span class="text-red-600 font-bold">Over budget</span> } @else { {{ r.runway == null ? '—' : r.runway > 104 ? '2y+' : num(r.runway, 0) + ' wk' }} }</td><td>{{ h(r.hoursRange) }}</td></tr>
            } @empty { <tr><td colspan="9" class="empty">No projects in scope.</td></tr> }
          </tbody>
        </table>
        <p class="px-5 py-3 text-[11px] text-slate-400 border-t border-slate-100">Used = (expenses + labour to date) ÷ budget. Labour to date = all hours logged on the project's items × cost rate. Burn and runway use this range's expenses and labour.</p>
      </div>
      <div class="card">
        <div class="card-head"><h2 class="card-h">Expenses by category (range)</h2></div>
        @for (c of categories(); track c.name) {
          <div class="px-5 py-2 flex items-center gap-3 text-[12px]">
            <span class="w-28 font-bold truncate">{{ c.name }}</span>
            <div class="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden"><div class="h-full bg-indigo-500" [style.width.%]="c.amount / maxCat() * 100"></div></div>
            <span class="w-20 text-right font-bold">{{ money(c.amount) }}</span>
          </div>
        } @empty { <p class="empty">No expenses recorded in this range.</p> }
      </div>
    </div>
    }`
})
export class CostReportComponent {
  ctx = input.required<Ctx>();
  readonly h = h; readonly p = p; readonly money = money; readonly num = num; readonly pct = pct;

  costRate = signal<number | null>(readRates().cost);
  billRate = signal<number | null>(readRates().bill);

  setRate(which: 'cost' | 'bill', v: number | null) {
    const val = v == null || Number.isNaN(+v) || +v <= 0 ? null : +v;
    (which === 'cost' ? this.costRate : this.billRate).set(val);
    try { localStorage.setItem(RATE_KEY, JSON.stringify({ cost: this.costRate(), bill: this.billRate() })); } catch { /* storage blocked */ }
  }

  private weeksElapsed = computed(() => Math.max(1, this.ctx().elapsedWorkdays / 5));

  rows = computed(() => {
    const c = this.ctx(), cost = this.costRate() ?? 0;
    return c.projects.map(pr => {
      const items = c.items.filter(i => i.projectId === pr.id);
      const time = c.time.filter(t => t.projectId === pr.id);
      const hoursRange = sum(time.map(t => t.hours));
      const spentRange = sum(c.ds.expenses.filter(e => e.projectId === pr.id && inRange(c, e.date)).map(e => e.amount));
      const laborAll = sum(items.map(i => i.loggedHours)) * cost;
      const used = pr.spent + laborAll;
      const remaining = pr.budget == null ? null : pr.budget - used;
      const burn = (spentRange + hoursRange * cost) / this.weeksElapsed();
      return { id: pr.id, name: pr.name, classification: pr.classification, budget: pr.budget, spent: pr.spent, spentRange, laborAll,
        usedPct: pr.budget ? pct(used, pr.budget) : null, remaining, burn, runway: remaining != null && burn > 0 ? remaining / burn : null,
        hoursRange, billableRange: pr.classification === 'Billable' ? hoursRange : 0 };
    }).sort((a, b) => (b.usedPct ?? -1) - (a.usedPct ?? -1));
  });

  k = computed(() => {
    const rows = this.rows(), c = this.ctx();
    const hoursRange = sum(rows.map(r => r.hoursRange)), billableRange = hoursByClass(c, c.time).Billable;
    const laborRange = hoursRange * (this.costRate() ?? 0), revenueRange = billableRange * (this.billRate() ?? 0);
    const billableLabor = billableRange * (this.costRate() ?? 0);
    return { budget: sum(rows.map(r => r.budget ?? 0)), withBudget: rows.filter(r => r.budget != null).length,
      spent: sum(rows.map(r => r.spent)), spentRange: sum(rows.map(r => r.spentRange)), hoursRange, billableRange, laborRange, revenueRange,
      margin: this.costRate() && this.billRate() ? revenueRange - billableLabor : null };
  });

  categories = computed(() => {
    const c = this.ctx(), ids = new Set(c.projects.map(p => p.id)), m = new Map<string, number>();
    for (const e of c.ds.expenses) if (ids.has(e.projectId) && inRange(c, e.date)) m.set(e.category || 'Uncategorised', (m.get(e.category || 'Uncategorised') ?? 0) + e.amount);
    return [...m].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
  });
  maxCat = computed(() => Math.max(1, ...this.categories().map(c => c.amount)));

  exportCsv() {
    csv(`cost-${this.ctx().ds.from}-${this.ctx().ds.to}.csv`, [['Project', 'Classification', 'Budget', 'Expenses (all)', 'Expenses (range)', 'Labour to date', 'Used %', 'Remaining', 'Burn/week', 'Runway weeks', 'Hours (range)', 'Cost rate', 'Bill rate']]
      .concat(this.rows().map(r => [r.name, r.classification, String(r.budget ?? ''), String(r.spent), String(r.spentRange), this.costRate() ? r.laborAll.toFixed(0) : '',
        String(r.usedPct ?? ''), r.remaining == null ? '' : r.remaining.toFixed(0), r.burn.toFixed(0), r.runway == null ? '' : r.runway.toFixed(1), r.hoursRange.toFixed(2),
        String(this.costRate() ?? ''), String(this.billRate() ?? '')])));
  }
}
