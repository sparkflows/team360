import { Component, computed, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { WorkItemsService } from '../../../work-items/work-items.service';
import { AuthService } from '../../../auth/auth.service';
import { BAND_CLASS, CapacityModel, band, candidates, fmt, short } from '../capacity-model';
import { CapItem } from '../capacity.service';
import { errorMessage } from '../../../my-work/my-work-format';

type Queue = 'unassigned' | 'overloaded' | 'overdue' | 'all';

/**
 * Work that needs placing (unassigned, on someone overloaded, overdue) and ranked candidates for the selected item.
 * Assigning goes through the normal bulk-update path, so it's validated and logged in project activity.
 */
@Component({
  selector: 'app-assignment-planner',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
  @if (model(); as m) {
  <div class="flex gap-6 items-start">
    <div class="w-[42%] shrink-0 bg-white border border-slate-200 rounded-xl shadow-sm min-w-0">
      <div class="px-4 pt-3 border-b border-slate-100 flex flex-wrap gap-1">
        @for (q of queues; track q.key) {
          <button (click)="queue.set(q.key); selectedId.set(null)" class="px-2.5 py-2 text-[12px] font-bold border-b-2 -mb-px"
                  [class]="queue() === q.key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-700'">{{ q.label }} <span class="text-[10px] ml-0.5 px-1.5 rounded-full bg-slate-100">{{ list(q.key).length }}</span></button>
        }
      </div>
      @for (i of list(queue()); track i.id) {
        <button (click)="selectedId.set(i.id); message.set(null)" class="w-full text-left px-4 py-3 border-b last:border-b-0 border-slate-100 hover:bg-slate-50" [class.bg-indigo-50]="selected()?.id === i.id">
          <div class="flex items-center gap-2 text-[10px] font-bold">
            <span class="font-mono text-slate-500">{{ i.code }}</span>
            <span class="px-1 rounded border" [class]="i.priority <= 'P1' ? 'border-red-200 text-red-600' : 'border-slate-200 text-slate-500'">{{ i.priority }}</span>
            <span class="text-slate-400">{{ i.projectName || i.projectCode }}</span>
            @if (i.dueDate) { <span class="ml-auto" [class]="i.overdue ? 'text-red-600' : 'text-slate-500'">{{ i.overdue ? 'Overdue ' : 'Due ' }}{{ short(i.dueDate) }}</span> }
          </div>
          <div class="text-[13px] font-bold text-slate-800 mt-0.5">{{ i.title }}</div>
          <div class="text-[11px] text-slate-500">{{ i.remainingHours != null ? fmt(i.remainingHours) + ' left' : 'No estimate' }} · {{ i.assigneeName || 'Unassigned' }}
            @if (i.assigneeId && peak(i.assigneeId) > 100) { <span class="text-red-600 font-bold">({{ peak(i.assigneeId) }}%)</span> }
          </div>
        </button>
      } @empty {
        <p class="px-4 py-10 text-center text-[12px] text-slate-400"><i class="pi pi-check-circle text-emerald-500"></i> Nothing in this queue.</p>
      }
    </div>

    <div class="flex-1 min-w-0 bg-white border border-slate-200 rounded-xl shadow-sm">
      @if (selected(); as it) {
        <div class="px-5 py-4 border-b border-slate-100">
          <div class="flex items-center gap-2 text-[10px] font-bold text-slate-400">
            <a [routerLink]="['/work-items/item', it.code]" class="font-mono text-slate-500 hover:text-indigo-600">{{ it.code }}</a>
            <span>{{ it.projectName || it.projectCode }}</span>
            @for (t of it.techTags; track t) { <span class="px-1 rounded bg-slate-100 text-slate-600">{{ t }}</span> }
          </div>
          <h2 class="text-[16px] font-extrabold mt-0.5">{{ it.title }}</h2>
          <div class="text-[12px] text-slate-500 mt-1">
            {{ it.priority }} · {{ it.status }} · {{ it.remainingHours != null ? fmt(it.remainingHours) + ' left' : 'no estimate' }}
            @if (it.dueDate) { · due {{ short(it.dueDate) }} } · currently {{ it.assigneeName || 'unassigned' }}
          </div>
          @if (!it.scheduled) { <p class="mt-2 text-[11px] text-amber-700 bg-amber-50 rounded px-2 py-1">Without a due date and estimate it isn't on the plan; free hours below cover the next two weeks.</p> }
        </div>
        @if (!auth.canReassign(it.assigneeId)) {
          <p class="px-5 py-8 text-center text-[12px] text-slate-500"><i class="pi pi-lock"></i> {{ it.assigneeName }} isn't in your team, so you can't reassign this. Ask a project manager or administrator.</p>
        } @else {
        <div class="px-5 py-3 text-[11px] text-slate-400">Ranked by free hours in the item's window (55%), hours logged on this project (25%) and its tech tags (15%), and fewer open items (5%).</div>
        @if (message()) { <p class="mx-5 mb-3 px-3 py-2 rounded-md text-[12px]" [class]="message()!.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'">{{ message()!.text }}</p> }
        @for (c of ranked(); track c.person.userId; let first = $first) {
          <div class="px-5 py-3 border-t border-slate-100 flex items-center gap-4">
            <div class="w-12 h-12 rounded-full flex items-center justify-center text-[13px] font-extrabold shrink-0"
                 [class]="c.score >= 60 ? 'bg-emerald-50 text-emerald-700' : c.score >= 35 ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-500'">{{ c.score }}</div>
            <div class="flex-1 min-w-0">
              <div class="text-[13px] font-bold">{{ c.person.name }} @if (first) { <span class="ml-1 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[9px]">Best match</span> }</div>
              <div class="text-[11px] text-slate-500">{{ c.person.teamKey }} · {{ c.reasons.join(' · ') }}</div>
            </div>
            <span class="px-1.5 py-0.5 rounded text-[10px] font-bold" [class]="BAND_CLASS[band(c.person.peakNear)]" title="Peak load this/next week">{{ c.person.peakNear }}%</span>
            <button (click)="assign(it, c.person.userId, c.person.name)" [disabled]="busy()" class="px-3 py-1.5 rounded-md bg-indigo-600 text-white text-[12px] font-bold hover:bg-indigo-700 disabled:opacity-50">Assign</button>
          </div>
        } @empty {
          <p class="px-5 py-8 text-center text-[12px] text-slate-400">No one else in this view to assign to.</p>
        }
        @if (it.assigneeId) {
          <div class="px-5 py-3 border-t border-slate-100 text-right">
            <button (click)="assign(it, null, null)" [disabled]="busy()" class="text-[12px] font-bold text-slate-500 hover:text-red-600">Unassign {{ it.assigneeName }}</button>
          </div>
        }
        }
      } @else {
        <p class="py-16 text-center text-[13px] text-slate-400">Choose an item to see who could take it.</p>
      }
    </div>
  </div>
  }`
})
export class AssignmentPlannerComponent {
  readonly auth = inject(AuthService);
  private workItems = inject(WorkItemsService);
  model = input.required<CapacityModel>();
  changed = output<void>();

  readonly BAND_CLASS = BAND_CLASS;
  readonly band = band;
  readonly fmt = fmt;
  readonly short = short;
  readonly queues: { key: Queue; label: string }[] = [
    { key: 'unassigned', label: 'Unassigned' }, { key: 'overloaded', label: 'On overloaded people' }, { key: 'overdue', label: 'Overdue' }, { key: 'all', label: 'All open' }
  ];

  queue = signal<Queue>('unassigned');
  selectedId = signal<string | null>(null);
  busy = signal(false);
  message = signal<{ ok: boolean; text: string } | null>(null);

  private peaks = computed(() => new Map(this.model().people.map(p => [p.userId, p.peakNear])));
  peak(id: string) { return this.peaks().get(id) ?? 0; }

  list(q: Queue): CapItem[] {
    const items = this.model().items;
    return q === 'unassigned' ? items.filter(i => !i.assigneeId)
      : q === 'overloaded' ? items.filter(i => i.assigneeId && this.peak(i.assigneeId) > 100)
      : q === 'overdue' ? items.filter(i => i.overdue) : items;
  }

  selected = computed(() => this.model().items.find(i => i.id === this.selectedId()) ?? null);
  ranked = computed(() => this.selected() ? candidates(this.model(), this.selected()!).filter(c => this.auth.canReassign(c.person.userId)).slice(0, 8) : []);

  async assign(item: CapItem, userId: string | null, name: string | null) {
    this.busy.set(true);
    this.message.set(null);
    try {
      await this.workItems.bulkUpdate([item.id], { assigneeId: userId });
      this.message.set({ ok: true, text: userId ? `${item.code} assigned to ${name}.` : `${item.code} unassigned.` });
      this.changed.emit();
    } catch (err) {
      this.message.set({ ok: false, text: errorMessage(err) });
    } finally {
      this.busy.set(false);
    }
  }
}
