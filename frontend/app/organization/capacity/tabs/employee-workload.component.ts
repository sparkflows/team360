import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { BAND_CLASS, BAND_LABEL, Band, CapacityModel, PersonLoad, band, fmt, short } from '../capacity-model';
import { csvDownload } from '../../../timesheets/ts-format';

type Filter = 'all' | 'over' | 'optimal' | 'under';

/** Per-person load: this week (logged + planned), next week, open work; expand a row to see the items behind it. */
@Component({
  selector: 'app-employee-workload',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
  @if (model(); as m) {
    <div class="grid grid-cols-4 gap-4 mb-5">
      <div class="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">Average load this week</div>
        <div class="text-3xl font-extrabold">{{ k().avg }}%</div>
      </div>
      <div class="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">Overallocated</div>
        <div class="text-3xl font-extrabold text-red-700">{{ k().over }} <span class="text-[12px] text-slate-400">/ {{ m.people.length }}</span></div>
      </div>
      <div class="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">Free (this + next week)</div>
        <div class="text-3xl font-extrabold text-emerald-700">{{ fmt(k().free) }}</div>
        <div class="text-[11px] text-slate-500">{{ k().under }} under-allocated</div>
      </div>
      <div class="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">Logged vs planned (last week)</div>
        <div class="text-3xl font-extrabold">{{ fmt(k().lastLogged) }}</div>
        <div class="text-[11px] text-slate-500">logged across {{ m.people.length }} people</div>
      </div>
    </div>

    <div class="bg-white border border-slate-200 rounded-xl shadow-sm">
      <div class="px-4 pt-3 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
        <div class="flex gap-1">
          @for (f of filters; track f.key) {
            <button (click)="filter.set(f.key)" class="px-3 py-2 text-[12px] font-bold border-b-2 -mb-px"
                    [class]="filter() === f.key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-700'">{{ f.label }} <span class="text-[10px] ml-1 px-1.5 rounded-full bg-slate-100">{{ count(f.key) }}</span></button>
          }
        </div>
        <button (click)="exportCsv()" class="mb-2 px-3 py-1.5 rounded-md border border-slate-200 text-[12px] font-bold text-slate-600 hover:bg-slate-50"><i class="pi pi-download text-[11px]"></i> CSV</button>
      </div>
      <table class="w-full text-[12px]">
        <thead><tr class="text-[10px] font-bold text-slate-400 uppercase border-b border-slate-100">
          <th class="text-left px-4 py-2">Person</th><th class="px-2 py-2 text-left">Team</th>
          <th class="px-2 py-2 text-right">Logged this wk</th><th class="px-2 py-2 text-right">Planned left</th>
          <th class="px-2 py-2 text-center">This week</th><th class="px-2 py-2 text-center">Next week</th>
          <th class="px-2 py-2 text-right">Open</th><th class="px-2 py-2 text-right">Remaining</th><th class="px-4 py-2 text-left">Notes</th>
        </tr></thead>
        <tbody>
          @for (p of rows(); track p.userId) {
            <tr class="border-b border-slate-100 hover:bg-slate-50/60 cursor-pointer" (click)="toggle(p.userId)">
              <td class="px-4 py-2.5 font-bold"><i class="pi text-[9px] text-slate-400 mr-1" [class]="open() === p.userId ? 'pi-chevron-down' : 'pi-chevron-right'"></i>{{ p.name }}</td>
              <td class="px-2 py-2.5 text-slate-500">{{ p.teamKey }}</td>
              <td class="px-2 py-2.5 text-right">{{ fmt(p.logged[m.currentIdx]) }}</td>
              <td class="px-2 py-2.5 text-right">{{ fmt(p.planned[m.currentIdx]) }}</td>
              <td class="px-2 py-2.5 text-center"><span class="inline-block w-14 py-0.5 rounded font-bold" [class]="BAND_CLASS[band(p.pct[m.currentIdx])]">{{ p.pct[m.currentIdx] }}%</span></td>
              <td class="px-2 py-2.5 text-center">@if (m.currentIdx + 1 < m.cols.length) { <span class="inline-block w-14 py-0.5 rounded font-bold" [class]="BAND_CLASS[band(p.pct[m.currentIdx + 1])]">{{ p.pct[m.currentIdx + 1] }}%</span> }</td>
              <td class="px-2 py-2.5 text-right">{{ p.open.length }}</td>
              <td class="px-2 py-2.5 text-right font-bold">{{ fmt(p.remaining) }}</td>
              <td class="px-4 py-2.5 text-[11px] text-slate-500">
                @if (p.unscheduled) { <span class="mr-2">{{ p.unscheduled }} unscheduled</span> }
                @if (p.unestimated) { <span class="text-amber-600">{{ p.unestimated }} unestimated</span> }
              </td>
            </tr>
            @if (open() === p.userId) {
              <tr class="bg-slate-50/60 border-b border-slate-100"><td colspan="9" class="px-8 py-3">
                @if (p.open.length) {
                  <table class="w-full text-[11px]">
                    <thead><tr class="text-[9px] font-bold text-slate-400 uppercase"><th class="text-left py-1">Item</th><th class="text-left">Priority</th><th class="text-left">Status</th><th class="text-left">Due</th><th class="text-right">Est</th><th class="text-right">Logged</th><th class="text-right">Left</th><th class="text-right">This week</th></tr></thead>
                    <tbody>
                      @for (i of p.open; track i.id) {
                        <tr class="border-t border-slate-100">
                          <td class="py-1.5"><a [routerLink]="['/work-items/item', i.code]" (click)="$event.stopPropagation()" class="font-mono font-bold text-slate-500 hover:text-indigo-600">{{ i.code }}</a> {{ i.title }}</td>
                          <td>{{ i.priority }}</td><td>{{ i.status }}</td>
                          <td [class.text-red-600]="i.overdue">{{ i.dueDate ? short(i.dueDate) : '—' }}</td>
                          <td class="text-right">{{ i.estimateHours != null ? fmt(i.estimateHours) : '—' }}</td>
                          <td class="text-right">{{ fmt(i.loggedHours) }}</td>
                          <td class="text-right font-bold">{{ i.remainingHours != null ? fmt(i.remainingHours) : '—' }}</td>
                          <td class="text-right">{{ i.perWeek[0] ? fmt(i.perWeek[0]) : (i.scheduled ? '—' : 'unscheduled') }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                } @else { <p class="text-[12px] text-slate-400">No open work assigned.</p> }
              </td></tr>
            }
          } @empty {
            <tr><td colspan="9" class="py-10 text-center text-slate-400">Nobody in this group.</td></tr>
          }
        </tbody>
      </table>
    </div>
  }`
})
export class EmployeeWorkloadComponent {
  model = input.required<CapacityModel>();
  filter = signal<Filter>('all');
  open = signal<string | null>(null);

  readonly BAND_CLASS = BAND_CLASS;
  readonly BAND_LABEL = BAND_LABEL;
  readonly band = band;
  readonly fmt = fmt;
  readonly short = short;
  readonly filters: { key: Filter; label: string }[] = [
    { key: 'all', label: 'Everyone' }, { key: 'over', label: 'Overallocated' }, { key: 'optimal', label: 'Optimal' }, { key: 'under', label: 'Under / idle' }
  ];

  private group(p: PersonLoad): Filter {
    const b: Band = band(p.peakNear);
    return b === 'over' || b === 'critical' ? 'over' : b === 'optimal' ? 'optimal' : 'under';
  }

  rows = computed(() => this.model().people.filter(p => this.filter() === 'all' || this.group(p) === this.filter())
    .sort((a, b) => b.peakNear - a.peakNear || a.name.localeCompare(b.name)));

  count(f: Filter) { return this.model().people.filter(p => f === 'all' || this.group(p) === f).length; }

  k = computed(() => {
    const m = this.model(), i = m.currentIdx, ps = m.people;
    return {
      avg: ps.length ? Math.round(ps.reduce((s, p) => s + p.pct[i], 0) / ps.length) : 0,
      over: ps.filter(p => this.group(p) === 'over').length,
      under: ps.filter(p => this.group(p) === 'under').length,
      free: ps.reduce((s, p) => s + p.freeNear, 0),
      lastLogged: i > 0 ? ps.reduce((s, p) => s + p.logged[i - 1], 0) : 0
    };
  });

  toggle(id: string) { this.open.set(this.open() === id ? null : id); }

  exportCsv() {
    const m = this.model(), i = m.currentIdx;
    csvDownload(`workload-${m.snap.currentWeek}.csv`, [['Person', 'Team', 'Logged this week', 'Planned left this week', 'This week %', 'Next week %', 'Open items', 'Remaining h', 'Unscheduled', 'Unestimated']]
      .concat(this.rows().map(p => [p.name, p.teamKey, String(p.logged[i]), String(p.planned[i]), String(p.pct[i]),
        i + 1 < m.cols.length ? String(p.pct[i + 1]) : '', String(p.open.length), String(p.remaining), String(p.unscheduled), String(p.unestimated)])));
  }
}
