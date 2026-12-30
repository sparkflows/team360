import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { CapacityModel, Risk } from '../capacity-model';

/** Capacity risks computed from the snapshot: overallocation, overdue, unassigned, no estimate, won't fit, unscheduled. */
@Component({
  selector: 'app-overload-risks',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
  @if (model(); as m) {
    <div class="grid grid-cols-3 gap-4 mb-5">
      @for (s of severities; track s) {
        <button (click)="severity.set(severity() === s ? '' : s)" class="text-left border rounded-xl p-4 shadow-sm"
                [class]="severity() === s ? sevClass(s) + ' ring-2 ring-offset-1 ring-indigo-200' : 'bg-white border-slate-200 hover:border-slate-300'">
          <div class="text-[9px] font-bold uppercase tracking-widest mb-1 opacity-70">{{ s }}</div>
          <div class="text-3xl font-extrabold">{{ count(s) }}</div>
        </button>
      }
    </div>
    <div class="flex flex-wrap gap-2 mb-4 text-[11px] font-bold">
      @for (k of kinds(); track k.kind) {
        <button (click)="kind.set(kind() === k.kind ? '' : k.kind)" class="px-2.5 py-1 rounded-full border"
                [class]="kind() === k.kind ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'">{{ k.kind }} · {{ k.count }}</button>
      }
    </div>
    <div class="bg-white border border-slate-200 rounded-xl shadow-sm divide-y divide-slate-100">
      @for (r of shown(); track r.id) {
        <div class="px-5 py-3 flex items-start gap-4">
          <span class="px-2 py-0.5 rounded border text-[10px] font-bold uppercase w-20 text-center shrink-0" [class]="sevClass(r.severity)">{{ r.severity }}</span>
          <div class="flex-1 min-w-0">
            <div class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{{ r.kind }}</div>
            <div class="text-[13px] font-bold">{{ r.title }}</div>
            <div class="text-[12px] text-slate-500">{{ r.detail }}</div>
          </div>
          @if (r.itemCode) { <a [routerLink]="['/work-items/item', r.itemCode]" class="px-2 py-1 rounded-md border border-slate-200 text-[11px] font-bold text-slate-600 hover:bg-slate-50 shrink-0">{{ r.itemCode }}</a> }
        </div>
      } @empty {
        <p class="py-14 text-center text-[13px] text-slate-400"><i class="pi pi-check-circle text-emerald-500"></i> No risks@if (severity() || kind()) { match these filters}.</p>
      }
    </div>
    <p class="mt-3 text-[11px] text-slate-400">Rules: booked over 100% in a week (over 115% critical) · overdue items · unassigned items due within 14 days · items due within 14 days with no estimate · remaining work that can't fit before the due date at 8h/day · assigned work with no due date or estimate.</p>
  }`
})
export class OverloadRisksComponent {
  model = input.required<CapacityModel>();
  severity = signal<Risk['severity'] | ''>('');
  kind = signal('');
  readonly severities: Risk['severity'][] = ['critical', 'warning', 'info'];

  count(s: Risk['severity']) { return this.model().risks.filter(r => r.severity === s).length; }
  kinds = computed(() => {
    const m = new Map<string, number>();
    for (const r of this.model().risks) m.set(r.kind, (m.get(r.kind) ?? 0) + 1);
    return [...m].map(([kind, count]) => ({ kind, count }));
  });
  shown = computed(() => this.model().risks.filter(r => (!this.severity() || r.severity === this.severity()) && (!this.kind() || r.kind === this.kind())));

  sevClass(s: string) {
    return s === 'critical' ? 'bg-red-50 text-red-700 border-red-200' : s === 'warning' ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-sky-50 text-sky-700 border-sky-200';
  }
}
