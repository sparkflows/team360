import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CapacityModel, fmt, short } from '../capacity-model';

type Dim = 'tags' | 'projects';

/** Hours of hands-on experience: from time logged on projects and their tech tags. */
const EXPERIENCED_HOURS = 8;

/**
 * Experience matrix (there is no skills data, so this is derived from logged time): person × project tech tag or
 * project. A tag/project with open work and at most one experienced person is a single point of failure.
 */
@Component({
  selector: 'app-skill-matching',
  standalone: true,
  imports: [CommonModule],
  template: `
  @if (model(); as m) {
    <div class="grid grid-cols-4 gap-4 mb-5">
      <div class="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">{{ dim() === 'tags' ? 'Tech tags' : 'Projects' }} with logged time</div>
        <div class="text-3xl font-extrabold">{{ cols().length }}</div>
      </div>
      <div class="border rounded-xl p-4 shadow-sm" [class]="spofs().length ? 'bg-red-50/50 border-red-200' : 'bg-white border-slate-200'">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">Single points of failure</div>
        <div class="text-3xl font-extrabold" [class.text-red-700]="spofs().length">{{ spofs().length }}</div>
        <div class="text-[11px] text-slate-500 truncate">{{ spofs().map(s => s.label).join(', ') || 'None' }}</div>
      </div>
      <div class="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">No experience yet</div>
        <div class="text-3xl font-extrabold">{{ noExperience().length }}</div>
        <div class="text-[11px] text-slate-500">{{ dim() === 'tags' ? 'tags' : 'projects' }} with open work but nobody experienced</div>
      </div>
      <div class="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">People with experience</div>
        <div class="text-3xl font-extrabold">{{ rows().length }} <span class="text-[12px] text-slate-400">/ {{ m.people.length }}</span></div>
      </div>
    </div>

    <div class="flex items-center justify-between mb-3">
      <div class="flex gap-1 bg-white border border-slate-200 rounded-lg p-0.5 text-[12px]">
        <button (click)="dim.set('tags')" class="px-3 py-1 rounded-md font-bold" [class]="dim() === 'tags' ? 'bg-indigo-600 text-white' : 'text-slate-500'">By tech tag</button>
        <button (click)="dim.set('projects')" class="px-3 py-1 rounded-md font-bold" [class]="dim() === 'projects' ? 'bg-indigo-600 text-white' : 'text-slate-500'">By project</button>
      </div>
      <p class="text-[11px] text-slate-400">Derived from time logged (no skills data exists). "Experienced" = {{ threshold }}h+ logged. Tech tags come from each project's settings.</p>
    </div>

    @if (!cols().length) {
      <div class="bg-white border border-slate-200 rounded-xl shadow-sm py-14 text-center text-[13px] text-slate-400">
        No logged time{{ dim() === 'tags' ? ' on projects with tech tags' : '' }} yet. Experience appears here as people log time.
      </div>
    } @else {
    <div class="bg-white border border-slate-200 rounded-xl shadow-sm overflow-x-auto">
      <table class="w-full text-[12px]">
        <thead>
          <tr class="text-[10px] font-bold text-slate-400 uppercase border-b border-slate-100">
            <th class="text-left px-4 py-2 sticky left-0 bg-white">Person</th>
            @for (c of cols(); track c.key) {
              <th class="px-2 py-2 text-center min-w-[90px]">
                <div class="normal-case text-slate-700 truncate max-w-[120px] mx-auto" [title]="c.label">{{ c.label }}</div>
                @if (c.spof) { <div class="text-red-600">SPOF</div> } @else if (c.openHours && !c.experienced) { <div class="text-amber-600">No one</div> }
                <div class="font-medium normal-case">{{ c.experienced }} exp · {{ fmt(c.openHours) }} open</div>
              </th>
            }
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          @for (r of rows(); track r.userId) {
            <tr>
              <td class="px-4 py-2 font-bold sticky left-0 bg-white">{{ r.name }}<div class="text-[10px] text-slate-400 font-medium">{{ r.team }}</div></td>
              @for (c of cols(); track c.key) {
                <td class="px-2 py-2 text-center">
                  @if (r.hours.get(c.key); as h) {
                    <span class="inline-block min-w-[52px] px-1.5 py-1 rounded font-bold" [class]="cellClass(h)" [title]="'Last logged ' + (r.last.get(c.key) ? short(r.last.get(c.key)!) : '—')">{{ fmt(h) }}</span>
                  } @else { <span class="text-slate-200">·</span> }
                </td>
              }
            </tr>
          }
        </tbody>
      </table>
    </div>
    }
  }`
})
export class SkillMatchingComponent {
  model = input.required<CapacityModel>();
  dim = signal<Dim>('tags');
  readonly threshold = EXPERIENCED_HOURS;
  readonly fmt = fmt;
  readonly short = short;

  private exp = computed(() => {
    const ids = new Set(this.model().people.map(p => p.userId));
    return (this.dim() === 'tags' ? this.model().snap.tagExperience : this.model().snap.projectExperience).filter(e => ids.has(e.userId));
  });

  /** Remaining open hours per tag/project (items count once per tag). */
  private openHours = computed(() => {
    const m = new Map<string, { label: string; hours: number }>();
    for (const i of this.model().items) {
      const keys = this.dim() === 'tags' ? i.techTags.map(t => [t, t]) : [[i.projectId, i.projectName || i.projectCode || i.projectId]];
      for (const [k, label] of keys) {
        const e = m.get(k) ?? { label, hours: 0 };
        e.hours += i.remainingHours ?? 0;
        m.set(k, e);
      }
    }
    return m;
  });

  cols = computed(() => {
    const keys = new Map<string, string>();
    for (const e of this.exp()) keys.set(e.key, e.label);
    for (const [k, v] of this.openHours()) if (!keys.has(k)) keys.set(k, v.label);
    return [...keys].map(([key, label]) => {
      const experienced = this.exp().filter(e => e.key === key && e.hours >= EXPERIENCED_HOURS).length;
      const openHours = this.openHours().get(key)?.hours ?? 0;
      return { key, label, experienced, openHours, spof: openHours > 0 && experienced === 1 };
    }).filter(c => this.exp().some(e => e.key === c.key) || c.openHours > 0)
      .sort((a, b) => Number(b.spof) - Number(a.spof) || b.openHours - a.openHours || a.label.localeCompare(b.label));
  });

  spofs = computed(() => this.cols().filter(c => c.spof));
  noExperience = computed(() => this.cols().filter(c => c.openHours > 0 && c.experienced === 0));

  rows = computed(() => this.model().people.map(p => {
    const mine = this.exp().filter(e => e.userId === p.userId);
    return { userId: p.userId, name: p.name, team: p.teamKey,
      hours: new Map(mine.map(e => [e.key, e.hours])), last: new Map(mine.map(e => [e.key, e.lastLogged])) };
  }).filter(r => r.hours.size > 0));

  cellClass(h: number) {
    return h >= 80 ? 'bg-indigo-600 text-white' : h >= 40 ? 'bg-indigo-400 text-white' : h >= EXPERIENCED_HOURS ? 'bg-indigo-100 text-indigo-800' : 'bg-slate-100 text-slate-500';
  }
}
