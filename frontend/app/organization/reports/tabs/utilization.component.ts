import { Component, computed, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Ctx, addDays, capacityOf, csv, h, hoursByClass, p, pct, short, sum, teamOf } from '../report-model';

/** Logged hours vs capacity (8h × elapsed working days in range, less each person's holidays/closures), and the billable share, per person and team. */
@Component({
  selector: 'app-report-utilization',
  standalone: true,
  imports: [CommonModule],
  template: `
  @if (k(); as k) {
    <div class="grid grid-cols-5 gap-4 mb-5">
      <div class="kpi"><div class="kpi-l">Hours logged</div><div class="kpi-v">{{ h(k.logged) }}</div><div class="kpi-s">{{ people().length }} people</div></div>
      <div class="kpi"><div class="kpi-l">Utilization</div><div class="kpi-v">{{ p(k.util) }}</div><div class="kpi-s">of {{ h(k.capacity) }} available so far{{ k.offDays ? ' (' + k.offDays + ' holiday ' + (k.offDays === 1 ? 'day' : 'days') + ' excluded)' : '' }}{{ k.leaveDays ? ' · ' + k.leaveDays + ' leave ' + (k.leaveDays === 1 ? 'day' : 'days') : '' }}</div></div>
      <div class="kpi"><div class="kpi-l">Billable share</div><div class="kpi-v">{{ p(k.billPct) }}</div><div class="kpi-s">{{ h(k.cls.Billable) }} billable</div></div>
      <div class="kpi"><div class="kpi-l">CapEx / OpEx</div><div class="kpi-v text-[22px]">{{ h(k.cls.CapEx) }} / {{ h(k.cls.OpEx) }}</div><div class="kpi-s">{{ h(k.cls.Unclassified) }} unclassified</div></div>
      <div class="kpi" [class.kpi-bad]="k.over"><div class="kpi-l">Over 100%</div><div class="kpi-v">{{ k.over }}</div><div class="kpi-s">{{ k.idle }} logged nothing</div></div>
    </div>

    <div class="card mb-5">
      <div class="card-head"><h2 class="card-h">Team utilization by week</h2><span class="text-[10px] text-slate-400">logged ÷ (people × 40h)</span></div>
      <table class="tbl">
        <thead><tr><th class="text-left">Team</th>@for (w of ctx().weeks; track w) { <th>{{ short(w) }}</th> }</tr></thead>
        <tbody>
          @for (t of teamWeeks(); track t.team) {
            <tr><td class="text-left font-bold">{{ t.team }} <span class="text-[10px] text-slate-400">· {{ t.n }}</span></td>
              @for (v of t.pcts; track $index) { <td><span class="cell" [class]="band(v)">{{ v == null ? '—' : v + '%' }}</span></td> }</tr>
          }
        </tbody>
      </table>
    </div>

    <div class="card">
      <div class="card-head"><h2 class="card-h">By person</h2><button class="btn-sm" (click)="exportCsv()"><i class="pi pi-download text-[10px]"></i> CSV</button></div>
      <table class="tbl">
        <thead><tr><th class="text-left">Person</th><th class="text-left">Team</th><th>Logged</th><th>Capacity</th><th>Utilization</th><th>Billable</th><th>CapEx</th><th>OpEx</th><th>Unclassified</th><th>Days with time</th></tr></thead>
        <tbody>
          @for (r of people(); track r.id) {
            <tr><td class="text-left font-bold">{{ r.name }}</td><td class="text-left text-slate-500">{{ r.team }}</td>
              <td class="font-bold">{{ h(r.logged) }}</td><td>{{ h(r.capacity) }}</td>
              <td><span class="cell" [class]="band(r.util)">{{ p(r.util) }}</span></td>
              <td>{{ h(r.cls.Billable) }}</td><td>{{ h(r.cls.CapEx) }}</td><td>{{ h(r.cls.OpEx) }}</td><td>{{ h(r.cls.Unclassified) }}</td><td>{{ r.days }}</td></tr>
          } @empty { <tr><td colspan="10" class="empty">No people in scope.</td></tr> }
        </tbody>
      </table>
    </div>
  }`
})
export class UtilizationReportComponent {
  ctx = input.required<Ctx>();
  readonly h = h; readonly p = p; readonly short = short;

  people = computed(() => {
    const c = this.ctx();
    return c.people.map(pe => {
      const cap = capacityOf(c, pe);
      const t = c.time.filter(x => x.userId === pe.id);
      const logged = sum(t.map(x => x.hours));
      return { id: pe.id, name: pe.name, team: teamOf(pe), logged, capacity: cap, util: pct(logged, cap), cls: hoursByClass(c, t), days: new Set(t.map(x => x.date)).size };
    }).sort((a, b) => b.logged - a.logged);
  });
  k = computed(() => {
    const c = this.ctx(), rows = this.people(), logged = sum(rows.map(r => r.logged)), capacity = sum(rows.map(r => r.capacity));
    const cls = hoursByClass(c, c.time.filter(t => rows.some(r => r.id === t.userId)));
    const until = c.ds.to < c.ds.today ? c.ds.to : c.ds.today;
    const offDays = new Set(c.ds.daysOff.filter(d => !d.userId && d.date <= until).map(d => d.date)).size;
    const leaveDays = c.ds.daysOff.filter(d => !!d.userId && d.date <= until && rows.some(r => r.id === d.userId)).length;
    return { logged, capacity, offDays, leaveDays, util: pct(logged, capacity), cls, billPct: pct(cls.Billable, logged),
      over: rows.filter(r => (r.util ?? 0) > 100).length, idle: rows.filter(r => !r.logged).length };
  });
  teamWeeks = computed(() => {
    const c = this.ctx(), teams = new Map<string, string[]>();
    for (const pe of c.people) teams.set(teamOf(pe), [...(teams.get(teamOf(pe)) ?? []), pe.id]);
    return [...teams].map(([team, ids]) => ({ team, n: ids.length, pcts: c.weeks.map(w => {
      if (w > c.ds.today) return null;
      const end = new Date(new Date(w).getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
      const logged = sum(c.time.filter(t => ids.includes(t.userId ?? '') && t.date >= w && t.date < end).map(t => t.hours));
      // Whole week's capacity (as before), less each person's days off that week.
      return pct(logged, sum(ids.map(id => capacityOf(c, c.personById.get(id) ?? null, w, addDays(w, 6)))));
    }) })).sort((a, b) => a.team.localeCompare(b.team));
  });

  band(v: number | null) {
    return v == null ? 'text-slate-300' : v > 110 ? 'bg-red-100 text-red-700' : v >= 80 ? 'bg-emerald-50 text-emerald-700' : v >= 50 ? 'bg-sky-50 text-sky-700' : 'bg-slate-50 text-slate-500';
  }

  exportCsv() {
    csv(`utilization-${this.ctx().ds.from}-${this.ctx().ds.to}.csv`, [['Person', 'Team', 'Logged h', 'Capacity h', 'Utilization %', 'Billable h', 'CapEx h', 'OpEx h', 'Unclassified h', 'Days with time']]
      .concat(this.people().map(r => [r.name, r.team, r.logged.toFixed(2), r.capacity.toFixed(0), String(r.util ?? ''), r.cls.Billable.toFixed(2), r.cls.CapEx.toFixed(2), r.cls.OpEx.toFixed(2), r.cls.Unclassified.toFixed(2), String(r.days)])));
  }
}
