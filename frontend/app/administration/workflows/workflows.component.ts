import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { Lifecycle, LifecyclesService, STAGE_CLASS } from '../lifecycles.service';
import { errorMessage } from '../../my-work/my-work-format';

/** Read-only: the status lifecycles (workflows) the app actually enforces, with who can move items and live counts. */
@Component({
  selector: 'app-admin-workflows',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
  <div class="px-6 py-4 text-slate-800">
    <div class="mb-5">
      <h1 class="text-2xl font-bold m-0">Workflows</h1>
      <p class="text-slate-500 m-0 text-sm">How each kind of record moves between statuses, and who may move it. These are built into the app and can't be edited here yet.</p>
    </div>
    @if (loading()) {
      <div class="py-16 text-center text-slate-400"><i class="pi pi-spin pi-spinner text-2xl"></i></div>
    } @else if (error()) {
      <div class="py-12 text-center text-sm text-red-600">{{ error() }} <button (click)="load()" class="ml-2 font-bold text-indigo-600 hover:underline">Retry</button></div>
    } @else {
      <div class="flex flex-col gap-4">
        @for (l of lifecycles(); track l.key) {
          <div class="bg-white border border-slate-200 rounded-xl shadow-sm">
            <div class="px-4 py-3 border-b border-slate-100 flex items-start gap-3">
              <div class="flex-1">
                <div class="flex items-center gap-2"><span class="text-[15px] font-extrabold">{{ l.entity }}</span>
                  <span class="px-1.5 py-0.5 rounded border text-[10px] font-bold" [class]="l.enforced ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-slate-50 text-slate-500 border-slate-200'"
                        [title]="l.enforced ? 'Only the listed transitions are allowed' : 'Any status can follow any other'">{{ l.enforced ? 'Rules enforced' : 'Free movement' }}</span>
                  <span class="text-[11px] text-slate-400">{{ l.total }} {{ l.total === 1 ? 'record' : 'records' }}</span></div>
                <div class="text-[12px] text-slate-500">{{ l.summary }}</div>
              </div>
              <a [routerLink]="l.link" class="text-[11px] font-bold text-indigo-600 hover:underline whitespace-nowrap">Open →</a>
            </div>
            <div class="px-4 py-3 flex flex-wrap items-center gap-1.5">
              @for (s of l.statuses; track s.name; let last = $last) {
                <span class="px-2 py-1 rounded-md border text-[12px] font-bold" [class]="STAGE_CLASS[s.stage]" [title]="s.meaning">{{ s.name }} <span class="font-normal opacity-70">{{ s.count }}</span></span>
                @if (!last) { <i class="pi pi-angle-right text-slate-300 text-[11px]"></i> }
              }
            </div>
            <table class="w-full text-[12px] border-t border-slate-100">
              <thead><tr class="text-[10px] font-bold text-slate-400 uppercase tracking-wider"><th class="text-left px-4 py-1.5 w-32">From</th><th class="text-left px-2 py-1.5 w-32">To</th><th class="text-left px-2 py-1.5 w-48">Who</th><th class="text-left px-2 py-1.5">What happens</th></tr></thead>
              <tbody>
                @for (t of l.transitions; track $index) {
                  <tr class="border-t border-slate-50"><td class="px-4 py-1.5 font-bold">{{ t.from }}</td><td class="px-2 py-1.5 font-bold">{{ t.to }}</td><td class="px-2 py-1.5 text-slate-600">{{ t.who }}</td><td class="px-2 py-1.5 text-slate-600">{{ t.effect }}</td></tr>
                }
              </tbody>
            </table>
            @if (l.rules.length) {
              <ul class="m-0 px-8 py-2 border-t border-slate-100 text-[11px] text-slate-500 list-disc">@for (r of l.rules; track r) { <li>{{ r }}</li> }</ul>
            }
          </div>
        }
      </div>
    }
  </div>
  `
})
export class WorkflowsComponent implements OnInit {
  private api = inject(LifecyclesService);
  readonly STAGE_CLASS = STAGE_CLASS;
  lifecycles = signal<Lifecycle[]>([]);
  loading = signal(true);
  error = signal<string | null>(null);

  async ngOnInit() { await this.load(); }
  async load() {
    try { this.lifecycles.set(await this.api.list()); this.error.set(null); }
    catch (e) { this.error.set(errorMessage(e, 'Could not load workflows.')); }
    finally { this.loading.set(false); }
  }
}
