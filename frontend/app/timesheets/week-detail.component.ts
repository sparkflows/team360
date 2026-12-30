import { Component, computed, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { CLASSES, CLASS_COLOR, Classification, STATUS_CLASS, WeekView, leaveRows } from './timesheets.service';
import * as F from './ts-format';

/** Read-only week: totals, classification split, item × day grid, entry notes and the audit trail. */
@Component({
  selector: 'app-week-detail',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
  @if (week(); as w) {
    <div class="flex flex-col gap-4">
      <div class="grid grid-cols-3 gap-3">
        <div class="rounded-lg border border-slate-200 p-3">
          <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest">Total</div>
          <div class="text-2xl font-extrabold">{{ F.hours(w.totalHours) }} <span class="text-[12px] text-slate-400">/ {{ F.hours(w.standardHours) }}</span></div>
          @if (offDays(w).length) { <div class="text-[11px] text-amber-700 mt-0.5"><i class="pi pi-sun text-[9px]"></i> {{ offDays(w).join(', ') }} off</div> }
        </div>
        <div class="rounded-lg border border-slate-200 p-3 col-span-2">
          <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Classification</div>
          @if (w.totalHours) {
            <div class="h-2 rounded-full overflow-hidden flex bg-slate-100">
              @for (c of classes; track c) { <div [class]="CLASS_COLOR[c]" [style.width.%]="w.byClassification[c] / w.totalHours * 100"></div> }
            </div>
            <div class="mt-1.5 flex flex-wrap gap-x-3 text-[11px] font-bold text-slate-600">
              @for (c of classes; track c) { @if (w.byClassification[c]) { <span><span class="inline-block w-2 h-2 rounded-full" [class]="CLASS_COLOR[c]"></span> {{ c }} {{ F.hours(w.byClassification[c]) }}</span> } }
            </div>
          } @else { <div class="text-[12px] text-slate-400">No time</div> }
        </div>
      </div>

      <div class="rounded-lg border border-slate-200 overflow-x-auto">
        <table class="w-full text-[12px]">
          <thead><tr class="bg-slate-50 text-[10px] font-bold text-slate-400 uppercase">
            <th class="text-left px-3 py-1.5">Work item</th>
            @for (d of w.days; track d.date) { <th class="px-1 py-1.5 w-12 text-center" [class.bg-amber-50]="d.dayOff" [class.text-amber-700]="d.dayOff" [title]="d.dayOff ? 'Day off: ' + d.dayOff : ''">{{ F.dayHead(d.date).dow.slice(0, 2) }} {{ F.dayHead(d.date).day }}@if (d.dayOff) { <i class="pi pi-sun text-[8px]"></i> }</th> }
            <th class="px-3 py-1.5 text-right w-16">Total</th>
          </tr></thead>
          <tbody class="divide-y divide-slate-100">
            @for (r of w.rows; track r.workItemId + (r.activityId ?? '')) {
              <tr>
                <td class="px-3 py-1.5">
                  @if (r.code) { <a [routerLink]="['/work-items/item', r.code]" class="font-mono text-[10px] font-bold text-slate-500 hover:text-indigo-600">{{ r.code }}</a> }
                  <span class="font-bold text-slate-800"> {{ r.title }}</span>
                  <div class="text-[10px] text-slate-400">@if (r.activity) { <span class="font-bold text-indigo-700" data-activity>{{ r.activity }}</span> · }{{ r.projectName || r.projectCode }} · {{ r.classification }}</div>
                </td>
                @for (h of r.days; track $index) { <td class="px-1 py-1.5 text-center font-bold" [class.text-slate-300]="!h" [class.text-red-600]="h > 10">{{ h ? F.hours(h) : '·' }}</td> }
                <td class="px-3 py-1.5 text-right font-extrabold">{{ F.hours(r.total) }}</td>
              </tr>
            } @empty { @if (!leave().length) { <tr><td colspan="9" class="px-3 py-6 text-center text-slate-400">No time logged.</td></tr> } }
            @for (l of leave(); track l.type) {
              <tr class="bg-violet-50/40" data-leave-row>
                <td class="px-3 py-1.5"><span class="font-bold text-violet-700"><i class="pi pi-sun text-[10px]"></i> {{ l.type }}</span><div class="text-[10px] text-slate-400">Approved leave</div></td>
                @for (h of l.days; track $index) { <td class="px-1 py-1.5 text-center font-bold text-violet-700" [class.text-slate-300]="!h">{{ h ? F.hours(h) : '·' }}</td> }
                <td class="px-3 py-1.5 text-right font-extrabold text-violet-700">{{ F.hours(l.total) }}</td>
              </tr>
            }
          </tbody>
          <tfoot><tr class="border-t border-slate-200 font-extrabold bg-slate-50/60">
            <td class="px-3 py-1.5 text-[10px] uppercase text-slate-500">Day total</td>
            @for (d of w.days; track d.date) { <td class="px-1 py-1.5 text-center" [class.text-red-600]="d.hours > 10" [class.text-slate-300]="!d.hours">{{ d.hours ? F.hours(d.hours) : '·' }}</td> }
            <td class="px-3 py-1.5 text-right">{{ F.hours(w.totalHours) }}</td>
          </tr></tfoot>
        </table>
      </div>

      @if (notes().length) {
        <div class="rounded-lg border border-slate-200 p-3">
          <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Entry notes</div>
          @for (l of notes(); track $index) {
            <div class="text-[12px] mb-1"><span class="text-slate-400 font-bold">{{ F.dayHead(l.date).dow.slice(0, 3) }} · {{ l.code }} · @if (l.activity) { {{ l.activity }} · }{{ F.hours(l.hours) }}</span> {{ l.note }}</div>
          }
        </div>
      }

      @if (w.trail.length) {
        <div class="rounded-lg border border-slate-200 p-3">
          <div class="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Trail</div>
          @for (t of w.trail; track $index) {
            <div class="text-[12px] mb-1"><span class="px-1.5 py-0.5 rounded border text-[10px] font-bold mr-1" [class]="trailClass(t.action)">{{ t.action }}</span>
              {{ t.byName }} <span class="text-slate-400">· {{ F.stamp(t.at) }}</span>@if (t.note) {<span class="text-slate-600"> · {{ t.note }}</span>}</div>
          }
        </div>
      }
      @if (w.fromSnapshot) { <p class="text-[10px] text-slate-400">Showing the entries as they were submitted.</p> }
    </div>
  }`
})
export class WeekDetailComponent {
  week = input<WeekView | null>(null);

  readonly F = F;
  readonly CLASS_COLOR = CLASS_COLOR;
  readonly STATUS_CLASS = STATUS_CLASS;
  readonly classes: Classification[] = CLASSES;
  leave = computed(() => this.week() ? leaveRows(this.week()!) : []);

  notes = computed(() => (this.week()?.lines ?? []).filter(l => l.note));

  offDays(w: WeekView) { return w.days.filter(d => d.dayOff).map(d => F.dayHead(d.date).dow.slice(0, 3) + ' ' + d.dayOff); }

  trailClass(action: string) {
    return action === 'Approved' ? STATUS_CLASS.Approved : action === 'Rejected' ? STATUS_CLASS.Rejected
      : action === 'Submitted' ? STATUS_CLASS.Submitted : STATUS_CLASS.Draft;
  }
}
