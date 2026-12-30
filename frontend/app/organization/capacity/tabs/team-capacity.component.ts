import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { BAND_CLASS, BAND_LABEL, CapacityModel, band, fmt, short } from '../capacity-model';

/** One team's capacity vs booked hours per week (logged for past weeks), and each member's load. */
@Component({
  selector: 'app-team-capacity',
  standalone: true,
  imports: [CommonModule],
  template: `
  @if (team(); as t) {
    <div class="flex items-center gap-2 mb-5 flex-wrap">
      @for (x of model().teams; track x.key) {
        <button (click)="selected.set(x.key)" class="px-3 py-1.5 rounded-full border text-[12px] font-bold"
                [class]="t.key === x.key ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'">{{ x.key }} · {{ x.members.length }}</button>
      }
    </div>

    <div class="grid grid-cols-4 gap-4 mb-6">
      <div class="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">Capacity over horizon</div>
        <div class="text-3xl font-extrabold">{{ fmt(s().cap) }}</div>
        <div class="text-[11px] text-slate-500">{{ t.members.length }} {{ t.members.length === 1 ? 'person' : 'people' }} × {{ model().futureCols.length }} weeks{{ s().lost ? ', less ' + fmt(s().lost) + ' of days off' : '' }}</div>
      </div>
      <div class="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">Booked</div>
        <div class="text-3xl font-extrabold">{{ fmt(s().booked) }}</div>
        <div class="text-[11px] text-slate-500">{{ s().pct }}% of capacity</div>
      </div>
      <div class="bg-white border rounded-xl p-4 shadow-sm" [class]="s().booked > s().cap ? 'border-red-200 bg-red-50/40' : 'border-slate-200'">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">{{ s().booked > s().cap ? 'Deficit' : 'Slack' }}</div>
        <div class="text-3xl font-extrabold" [class.text-red-700]="s().booked > s().cap" [class.text-emerald-700]="s().booked <= s().cap">{{ fmt(Math.abs(s().cap - s().booked)) }}</div>
      </div>
      <div class="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">Not on the plan</div>
        <div class="text-3xl font-extrabold">{{ s().unscheduled }}</div>
        <div class="text-[11px] text-slate-500">open items with no due date or estimate ({{ fmt(s().unscheduledHours) }} estimated)</div>
      </div>
    </div>

    <div class="bg-white border border-slate-200 rounded-xl shadow-sm mb-6 p-5">
      <div class="flex items-center justify-between mb-4">
        <h2 class="text-[14px] font-extrabold">Week by week</h2>
        <div class="flex gap-3 text-[10px] font-bold text-slate-500">
          <span><span class="inline-block w-2.5 h-2.5 rounded-sm bg-slate-400"></span> Logged</span>
          <span><span class="inline-block w-2.5 h-2.5 rounded-sm bg-indigo-500"></span> Planned</span>
          <span><span class="inline-block w-4 border-t-2 border-dashed border-red-400 align-middle"></span> Capacity</span>
        </div>
      </div>
      <div class="flex items-end gap-3 h-48 relative">
        @for (c of model().cols; track c.weekStart) {
          <div class="flex-1 flex flex-col items-center h-full justify-end relative">
            <div class="absolute inset-x-0 border-t-2 border-dashed border-red-300" [style.bottom.%]="t.capacity[c.index] / scale() * 100"></div>
            <div class="text-[10px] font-bold mb-1" [class]="t.pct[c.index] > 100 ? 'text-red-600' : 'text-slate-500'">{{ t.pct[c.index] }}%</div>
            <div class="w-full max-w-[56px] flex flex-col-reverse rounded-t overflow-hidden" [style.height.%]="t.booked[c.index] / scale() * 100">
              <div class="bg-slate-400" [style.height.%]="t.booked[c.index] ? t.logged[c.index] / t.booked[c.index] * 100 : 0"></div>
              <div class="bg-indigo-500 flex-1"></div>
            </div>
          </div>
        }
      </div>
      <div class="flex gap-3 mt-2">
        @for (c of model().cols; track c.weekStart) {
          <div class="flex-1 text-center text-[10px] font-bold" [class]="c.current ? 'text-indigo-700' : 'text-slate-400'">{{ c.current ? 'This week' : short(c.weekStart) }}</div>
        }
      </div>
    </div>

    <div class="bg-white border border-slate-200 rounded-xl shadow-sm">
      <table class="w-full text-[12px]">
        <thead><tr class="text-[10px] font-bold text-slate-400 uppercase border-b border-slate-100">
          <th class="text-left px-5 py-2">Member</th>
          @for (c of model().futureCols; track c.weekStart) { <th class="px-1 py-2 text-center">{{ c.current ? 'This wk' : short(c.weekStart) }}</th> }
          <th class="px-3 py-2 text-right">Open</th><th class="px-5 py-2 text-right">Remaining</th>
        </tr></thead>
        <tbody class="divide-y divide-slate-100">
          @for (p of t.members; track p.userId) {
            <tr>
              <td class="px-5 py-2 font-bold">{{ p.name }}</td>
              @for (c of model().futureCols; track c.weekStart) {
                <td class="px-1 py-2 text-center"><span class="inline-block w-12 py-0.5 rounded font-bold" [class]="BAND_CLASS[band(p.pct[c.index])]" [title]="fmt(p.booked[c.index])">{{ p.pct[c.index] }}%</span></td>
              }
              <td class="px-3 py-2 text-right">{{ p.open.length }}</td>
              <td class="px-5 py-2 text-right font-bold">{{ fmt(p.remaining) }}</td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  } @else {
    <div class="py-16 text-center text-slate-400 text-sm">No teams in this view.</div>
  }`
})
export class TeamCapacityComponent {
  model = input.required<CapacityModel>();
  selected = signal<string | null>(null);

  readonly BAND_CLASS = BAND_CLASS;
  readonly BAND_LABEL = BAND_LABEL;
  readonly band = band;
  readonly fmt = fmt;
  readonly short = short;
  readonly Math = Math;

  team = computed(() => this.model().teams.find(t => t.key === this.selected()) ?? this.model().teams[0] ?? null);
  scale = computed(() => {
    const t = this.team();
    return t ? Math.max(1, ...t.capacity, ...t.booked) * 1.1 : 1;
  });
  s = computed(() => {
    const t = this.team()!, m = this.model();
    const idx = m.futureCols.map(c => c.index);
    const cap = idx.reduce((s, i) => s + t.capacity[i], 0), booked = idx.reduce((s, i) => s + t.booked[i], 0);
    const open = t.members.flatMap(p => p.open).filter(i => !i.scheduled);
    const lost = idx.length * t.members.length * m.snap.weeklyCapacity - cap;
    return { cap, booked, lost, pct: cap ? Math.round(booked / cap * 100) : 0, unscheduled: open.length,
      unscheduledHours: open.reduce((s, i) => s + (i.remainingHours ?? 0), 0) };
  });
}
