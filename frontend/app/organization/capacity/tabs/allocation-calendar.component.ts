import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { BAND_CLASS, BAND_LABEL, CapacityModel, NO_TEAM, band, fmt, short } from '../capacity-model';

/** Person × week grid (logged for past weeks, booked for this week, planned ahead). Click a cell for what's in it. */
@Component({
  selector: 'app-allocation-calendar',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
  @if (model(); as m) {
  <div class="flex gap-6 items-start">
    <div class="flex-1 min-w-0 bg-white border border-slate-200 rounded-xl shadow-sm overflow-x-auto">
      <table class="w-full text-[12px]">
        <thead><tr class="text-[10px] font-bold text-slate-400 uppercase border-b border-slate-100">
          <th class="text-left px-4 py-2">Person</th>
          @for (c of m.cols; track c.weekStart) {
            <th class="px-1 py-2 text-center" [class.text-indigo-700]="c.current" [class.bg-slate-50]="c.past">{{ c.current ? 'This wk' : short(c.weekStart) }}<div class="font-medium normal-case">{{ c.past ? 'logged' : c.current ? 'booked' : 'planned' }}</div></th>
          }
        </tr></thead>
        <tbody>
          @for (t of m.teams; track t.key) {
            <tr class="bg-slate-50 border-y border-slate-100"><td [attr.colspan]="m.cols.length + 1" class="px-4 py-1.5 text-[10px] font-bold text-slate-500 uppercase tracking-widest">{{ t.key }} · {{ t.members.length }}</td></tr>
            @for (p of t.members; track p.userId) {
              <tr class="border-b border-slate-100">
                <td class="px-4 py-1.5 font-bold whitespace-nowrap">{{ p.name }}</td>
                @for (c of m.cols; track c.weekStart) {
                  <td class="px-1 py-1.5 text-center" [class.bg-slate-50]="c.past">
                    <button (click)="pick(p.userId, c.index)" class="w-14 py-1 rounded font-bold" [class]="BAND_CLASS[band(p.pct[c.index])]"
                            [class.ring-2]="sel()?.userId === p.userId && sel()?.col === c.index" [class.ring-indigo-500]="sel()?.userId === p.userId && sel()?.col === c.index"
                            [title]="fmt(p.booked[c.index]) + ' of ' + fmt(p.capacity[c.index]) + (p.daysOff[c.index].length ? ' · off: ' + p.daysOff[c.index].join(', ') : '')">{{ p.booked[c.index] ? fmt(p.booked[c.index]) : '·' }}@if (p.daysOff[c.index].length) {<i class="pi pi-sun text-[8px] text-amber-500 ml-0.5"></i>}</button>
                  </td>
                }
              </tr>
            }
          }
        </tbody>
      </table>
    </div>

    <div class="w-[320px] shrink-0 bg-white border border-slate-200 rounded-xl shadow-sm">
      @if (detail(); as d) {
        <div class="px-4 py-3 border-b border-slate-100">
          <div class="text-[13px] font-extrabold">{{ d.person.name }}</div>
          <div class="text-[11px] text-slate-500">Week of {{ short(d.col.weekStart) }} · {{ fmt(d.person.booked[d.col.index]) }} of {{ fmt(d.person.capacity[d.col.index]) }}
            <span class="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold" [class]="BAND_CLASS[band(d.person.pct[d.col.index])]">{{ d.person.pct[d.col.index] }}%</span></div>
        </div>
        @if (d.person.daysOff[d.col.index].length) {
          <div class="px-4 py-2 text-[12px] border-b border-slate-100 bg-amber-50/50 text-amber-900"><i class="pi pi-sun mr-1"></i>Off: {{ d.person.daysOff[d.col.index].join(', ') }}</div>
        }
        @if (d.col.past || d.col.current) {
          <div class="px-4 py-2 text-[12px] border-b border-slate-100"><span class="text-slate-400">Logged:</span> <strong>{{ fmt(d.person.logged[d.col.index]) }}</strong></div>
        }
        @if (!d.col.past) {
          <div class="px-4 pt-2 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Planned work</div>
          @for (x of d.items; track x.item.id) {
            <div class="px-4 py-2 border-b last:border-b-0 border-slate-100 text-[12px] flex justify-between gap-2">
              <div class="min-w-0"><a [routerLink]="['/work-items/item', x.item.code]" class="font-mono text-[10px] font-bold text-slate-500 hover:text-indigo-600">{{ x.item.code }}</a>
                <div class="font-bold truncate">{{ x.item.title }}</div>
                <div class="text-[10px] text-slate-400">{{ x.item.overdue ? 'Overdue, all due now' : 'Due ' + short(x.item.dueDate!) }}</div></div>
              <span class="font-extrabold shrink-0">{{ fmt(x.hours) }}</span>
            </div>
          } @empty { <p class="px-4 py-3 text-[12px] text-slate-400">Nothing planned.</p> }
        }
      } @else {
        <p class="px-4 py-12 text-center text-[12px] text-slate-400">Click a cell to see the work behind it.</p>
      }
      <div class="px-4 py-3 border-t border-slate-100 flex flex-wrap gap-1.5 text-[10px] font-bold">
        @for (b of legend; track b) { <span class="px-1.5 py-0.5 rounded" [class]="BAND_CLASS[b]">{{ BAND_LABEL[b] }}</span> }
        <span class="text-slate-400 font-medium">(&lt;70 · ≤100 · ≤115 · &gt;115%)</span>
      </div>
    </div>
  </div>
  }`
})
export class AllocationCalendarComponent {
  model = input.required<CapacityModel>();
  sel = signal<{ userId: string; col: number } | null>(null);

  readonly BAND_CLASS = BAND_CLASS;
  readonly BAND_LABEL = BAND_LABEL;
  readonly legend = ['under', 'optimal', 'over', 'critical'] as const;
  readonly band = band;
  readonly fmt = fmt;
  readonly short = short;
  readonly NO_TEAM = NO_TEAM;

  pick(userId: string, col: number) { this.sel.set({ userId, col }); }

  detail = computed(() => {
    const s = this.sel(), m = this.model();
    if (!s) return null;
    const person = m.people.find(p => p.userId === s.userId);
    if (!person) return null;
    const col = m.cols[s.col];
    const off = s.col - m.currentIdx;
    const items = off >= 0 ? person.open.filter(i => (i.perWeek[off] ?? 0) > 0).map(i => ({ item: i, hours: i.perWeek[off] }))
      .sort((a, b) => b.hours - a.hours) : [];
    return { person, col, items };
  });
}
