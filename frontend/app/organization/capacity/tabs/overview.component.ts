import { Component, computed, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { BAND_CLASS, BAND_LABEL, CapacityModel, appliesTo, band, fmt, short } from '../capacity-model';

@Component({
  selector: 'app-capacity-overview',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
  @if (model(); as m) {
    @if (!m.people.length) {
      <div class="py-16 text-center text-slate-400 text-sm">No people in this view.</div>
    } @else {
    <div class="grid grid-cols-4 gap-4 mb-6">
      <div class="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">Booked this week</div>
        <div class="flex items-baseline gap-1"><span class="text-3xl font-extrabold">{{ k().thisPct }}%</span><span class="text-[12px] text-slate-400 font-bold">of {{ fmt(k().thisCap) }}</span></div>
        <div class="text-[11px] text-slate-500 mt-1">{{ fmt(k().thisBooked) }} logged + planned · next week {{ k().nextPct }}%</div>
      </div>
      <div class="border rounded-xl p-4 shadow-sm" [class]="k().overPeople.length ? 'bg-red-50/50 border-red-200' : 'bg-white border-slate-200'">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">Overallocated (this or next week)</div>
        <div class="text-3xl font-extrabold" [class.text-red-700]="k().overPeople.length">{{ k().overPeople.length }} <span class="text-[12px] text-slate-400">of {{ m.people.length }}</span></div>
        <div class="text-[11px] mt-1 flex flex-wrap gap-x-2">
          @for (p of k().overPeople.slice(0, 3); track p.userId) { <span class="font-bold text-red-700">{{ p.name }} {{ p.peakNear }}%</span> }
        </div>
      </div>
      <div class="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">Free hours (this + next week)</div>
        <div class="text-3xl font-extrabold text-emerald-700">{{ fmt(k().free) }}</div>
        <div class="text-[11px] text-slate-500 mt-1">
          @for (p of k().freePeople.slice(0, 2); track p.userId) { <span class="mr-2"><strong>{{ p.name }}</strong> {{ fmt(p.freeNear) }}</span> }
        </div>
      </div>
      <button (click)="navigate.emit('Assignment Planner')" class="text-left border rounded-xl p-4 shadow-sm hover:border-indigo-300" [class]="m.unassigned.length ? 'bg-amber-50/40 border-amber-200' : 'bg-white border-slate-200'">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">Needs placing</div>
        <div class="text-3xl font-extrabold">{{ m.unassigned.length }} <span class="text-[12px] text-slate-400">unassigned</span></div>
        <div class="text-[11px] text-slate-500 mt-1">{{ k().unscheduled }} assigned {{ k().unscheduled === 1 ? 'item' : 'items' }} not on the plan · open planner →</div>
      </button>
    </div>

    @if (k().upcoming.length || k().leaveDays) {
      <div class="mb-6 px-4 py-2.5 rounded-xl border border-amber-200 bg-amber-50/50 text-[12px] text-amber-900 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span class="font-bold"><i class="pi pi-sun mr-1"></i>Days off in this horizon cut {{ fmt(k().lost) }} of capacity:</span>
        @for (d of k().upcoming; track d.date + d.title) {
          <span>{{ short(d.date) }} {{ d.title }}<span class="text-amber-700/70">{{ d.region === 'Global' ? '' : ' (' + d.region + ')' }}</span></span>
        }
        @if (k().leaveDays) { <span>{{ k().leaveDays }} {{ k().leaveDays === 1 ? 'day' : 'days' }} of personal leave ({{ k().leavePeople }} {{ k().leavePeople === 1 ? 'person' : 'people' }})</span> }
        <a routerLink="/calendars" class="ml-auto font-bold text-amber-800 hover:underline">Calendars →</a>
      </div>
    }

    <div class="flex gap-6 items-start">
      <div class="w-[64%] shrink-0 flex flex-col gap-6 min-w-0">
        <div class="bg-white border border-slate-200 rounded-xl shadow-sm">
          <div class="px-5 py-3 border-b border-slate-100 flex items-center justify-between">
            <h2 class="text-[14px] font-extrabold">Team load by week</h2>
            <div class="flex gap-2 text-[10px] font-bold">
              @for (b of legend; track b) { <span class="px-1.5 py-0.5 rounded" [class]="BAND_CLASS[b]">{{ BAND_LABEL[b] }}</span> }
            </div>
          </div>
          <table class="w-full text-[12px]">
            <thead><tr class="text-[10px] font-bold text-slate-400 uppercase">
              <th class="text-left px-5 py-2">Team</th>
              @for (c of m.cols; track c.weekStart) { <th class="px-1 py-2 text-center" [class.text-indigo-700]="c.current">{{ c.current ? 'This wk' : short(c.weekStart) }}<div class="font-medium normal-case">{{ c.past ? 'logged' : c.current ? 'booked' : 'planned' }}</div></th> }
            </tr></thead>
            <tbody class="divide-y divide-slate-100">
              @for (t of m.teams; track t.key) {
                <tr>
                  <td class="px-5 py-2"><div class="font-bold">{{ t.key }}</div><div class="text-[10px] text-slate-400">{{ t.members.length }} {{ t.members.length === 1 ? 'person' : 'people' }}</div></td>
                  @for (c of m.cols; track c.weekStart) {
                    <td class="px-1 py-2 text-center"><span class="inline-block w-12 py-1 rounded font-bold" [class]="BAND_CLASS[band(t.pct[c.index])]" [class.opacity-60]="c.past"
                      [title]="fmt(t.booked[c.index]) + ' of ' + fmt(t.capacity[c.index])">{{ t.pct[c.index] }}%</span></td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>

        <div class="grid grid-cols-2 gap-4">
          @for (t of m.teams; track t.key) {
            <div class="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
              <div class="flex items-center justify-between">
                <span class="font-extrabold text-[13px]">{{ t.key }}</span>
                <span class="px-1.5 py-0.5 rounded text-[10px] font-bold" [class]="BAND_CLASS[band(t.pct[m.currentIdx])]">{{ t.pct[m.currentIdx] }}% · {{ BAND_LABEL[band(t.pct[m.currentIdx])] }}</span>
              </div>
              <div class="text-[11px] text-slate-500 mt-1">{{ fmt(t.booked[m.currentIdx]) }} / {{ fmt(t.capacity[m.currentIdx]) }} this week</div>
              <div class="mt-2 h-1.5 bg-slate-100 rounded-full overflow-hidden"><div class="h-full rounded-full" [class]="t.pct[m.currentIdx] > 100 ? 'bg-red-500' : 'bg-indigo-500'" [style.width.%]="t.pct[m.currentIdx]"></div></div>
              <div class="mt-2 flex gap-3 text-[10px] font-bold">
                <span class="text-red-600">{{ t.over }} over</span><span class="text-emerald-600">{{ t.optimal }} optimal</span><span class="text-sky-600">{{ t.under }} under/idle</span>
              </div>
            </div>
          }
        </div>
      </div>

      <div class="flex-1 min-w-0 bg-white border border-slate-200 rounded-xl shadow-sm">
        <div class="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h3 class="text-[13px] font-extrabold"><i class="pi pi-exclamation-triangle text-amber-500 text-[12px]"></i> Top risks</h3>
          <button (click)="navigate.emit('Overload & Risks')" class="text-[11px] font-bold text-indigo-600 hover:underline">All {{ m.risks.length }} →</button>
        </div>
        @for (r of m.risks.slice(0, 7); track r.id) {
          <div class="px-4 py-2.5 border-b last:border-b-0 border-slate-100">
            <div class="text-[10px] font-bold uppercase tracking-wider" [class]="r.severity === 'critical' ? 'text-red-600' : r.severity === 'warning' ? 'text-amber-600' : 'text-sky-600'">{{ r.kind }}</div>
            <div class="text-[12px] font-bold text-slate-800">
              @if (r.itemCode) { <a [routerLink]="['/work-items/item', r.itemCode]" class="hover:text-indigo-700">{{ r.title }}</a> } @else { {{ r.title }} }
            </div>
            <div class="text-[11px] text-slate-500">{{ r.detail }}</div>
          </div>
        } @empty {
          <p class="px-4 py-8 text-center text-[12px] text-slate-400"><i class="pi pi-check-circle text-emerald-500"></i> No capacity risks.</p>
        }
      </div>
    </div>
    }
  }`
})
export class CapacityOverviewComponent {
  model = input.required<CapacityModel>();
  navigate = output<string>();

  readonly BAND_CLASS = BAND_CLASS;
  readonly BAND_LABEL = BAND_LABEL;
  readonly legend = ['under', 'optimal', 'over', 'critical'] as const;
  readonly band = band;
  readonly fmt = fmt;
  readonly short = short;

  k = computed(() => {
    const m = this.model(), i = m.currentIdx;
    const thisBooked = m.people.reduce((s, p) => s + p.booked[i], 0);
    const hasNext = i + 1 < m.cols.length;
    const nextBooked = hasNext ? m.people.reduce((s, p) => s + p.booked[i + 1], 0) : 0;
    const total = m.people.reduce((s, p) => s + p.capacity[i], 0);
    const nextTotal = hasNext ? m.people.reduce((s, p) => s + p.capacity[i + 1], 0) : 0;
    // Hours lost to holidays/closures across the horizon, for the people in view.
    const lost = m.people.reduce((s, p) => s + m.futureCols.reduce((t, c) => t + (m.snap.weeklyCapacity - p.capacity[c.index]), 0), 0);
    const seen = new Set<string>();
    const upcoming = m.snap.daysOff.filter(d => !d.userId && d.date >= m.snap.currentWeek && m.people.some(p => appliesTo(d, p))
      && !seen.has(d.date + d.title) && !!seen.add(d.date + d.title));
    const inView = new Set(m.people.map(p => p.userId));
    const leave = m.snap.daysOff.filter(d => d.userId && inView.has(d.userId) && d.date >= m.snap.currentWeek);
    const leaveDays = new Set(leave.map(d => d.userId + d.date)).size, leavePeople = new Set(leave.map(d => d.userId)).size;
    const assignedOpen = m.people.flatMap(p => p.open);
    return {
      thisBooked, thisCap: total, thisPct: total ? Math.round(thisBooked / total * 100) : 0,
      nextPct: nextTotal ? Math.round(nextBooked / nextTotal * 100) : 0, lost, upcoming, leaveDays, leavePeople,
      overPeople: m.people.filter(p => p.peakNear > 100).sort((a, b) => b.peakNear - a.peakNear),
      freePeople: [...m.people].sort((a, b) => b.freeNear - a.freeNear),
      free: m.people.reduce((s, p) => s + p.freeNear, 0),
      unscheduled: assignedOpen.filter(x => !x.scheduled).length,
      unscheduledHours: m.people.reduce((s, p) => s + p.unscheduledHours, 0)
    };
  });
}
