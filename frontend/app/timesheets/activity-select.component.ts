import { Component, computed, effect, inject, input, output } from '@angular/core';
import { WorkActivitiesService, byCategory } from './work-activities.service';

/**
 * Picks the activity for time on a project's work item. Shows nothing when the project doesn't use activities. With one
 * activity it's chosen by itself, and a choice from another project is cleared (unless `manual`).
 */
@Component({
  selector: 'app-activity-select',
  standalone: true,
  template: `
  @if (choices().length || kept()) {
    <select [attr.aria-label]="label()" (change)="pick($any($event.target))" [disabled]="disabled()"
            class="w-full min-w-0 border rounded-md" [class]="look()">
      <option value="" disabled [selected]="!value()">Choose an activity…</option>
      @if (kept(); as k) { <option [value]="k.id" [selected]="true">{{ k.name }}</option> }
      @for (g of groups(); track g.category) {
        <optgroup [label]="g.category">@for (a of g.items; track a.id) { <option [value]="a.id" [selected]="a.id === value()">{{ a.name }}</option> }</optgroup>
      }
    </select>
  }`,
  host: { '[class.hidden]': '!choices().length && !kept()', class: 'block' }
})
export class ActivitySelectComponent {
  private activities = inject(WorkActivitiesService);

  projectId = input<string | null | undefined>(null);
  value = input<string | null>(null);
  valueChange = output<string>();
  /** The entry's own activity: still offered when the project has dropped it. */
  own = input<{ id: string | null; name: string | null } | null>(null);
  compact = input(false);
  dark = input(false);
  disabled = input(false);
  /** Never choose or clear by itself (changing the value saves something). */
  manual = input(false);
  label = input('Activity');

  choices = computed(() => this.activities.choices(this.projectId()));
  groups = computed(() => byCategory(this.choices()));
  kept = computed(() => { const o = this.own(); return o?.id && !this.choices().some(c => c.id === o.id) ? o : null; });
  look = computed(() => (this.compact() ? 'px-1.5 py-1 text-[11px] ' : 'px-2 py-1.5 text-[12px] ')
    + (this.dark() ? 'bg-slate-800 border-slate-700 text-slate-100' : this.value() ? 'bg-white border-slate-200 text-slate-700' : 'bg-white border-amber-300 text-slate-700'));

  pick(el: HTMLSelectElement) {
    const v = el.value;
    if (this.manual()) el.value = this.value() ?? '';   // the parent saves first; show the new one once it has
    this.valueChange.emit(v);
  }

  constructor() {
    this.activities.load();
    effect(() => {
      if (this.manual() || !this.activities.byProject()) return;
      const c = this.choices(), v = this.value();
      if (v && v !== this.kept()?.id && !c.some(x => x.id === v)) this.valueChange.emit('');
      else if (!v && c.length === 1 && !this.kept()) this.valueChange.emit(c[0].id);
    });
  }
}
