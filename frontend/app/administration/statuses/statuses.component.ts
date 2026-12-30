import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { Lifecycle, LifecyclesService, STAGE_CLASS } from '../lifecycles.service';
import { errorMessage } from '../../my-work/my-work-format';

/** Read-only: every status the app uses, by record type, with its meaning and how many records are in it now. */
@Component({
  selector: 'app-admin-statuses',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  template: `
  <div class="px-6 py-4 text-slate-800">
    <div class="flex justify-between items-end mb-5 gap-4">
      <div>
        <h1 class="text-2xl font-bold m-0">Statuses</h1>
        <p class="text-slate-500 m-0 text-sm">Every status in use, what it means and how many records are in it now. Built into the app; see <a routerLink="../workflows" class="font-bold text-indigo-600 hover:underline">Workflows</a> for how records move between them.</p>
      </div>
      <select [ngModel]="entity()" (ngModelChange)="entity.set($event)" class="px-2 py-1.5 border border-slate-200 rounded-md bg-white text-[12px]">
        <option value="">All record types</option>@for (l of lifecycles(); track l.key) { <option [value]="l.key">{{ l.entity }}</option> }
      </select>
    </div>
    @if (loading()) {
      <div class="py-16 text-center text-slate-400"><i class="pi pi-spin pi-spinner text-2xl"></i></div>
    } @else if (error()) {
      <div class="py-12 text-center text-sm text-red-600">{{ error() }} <button (click)="load()" class="ml-2 font-bold text-indigo-600 hover:underline">Retry</button></div>
    } @else {
      <div class="bg-white border border-slate-200 rounded-xl shadow-sm">
        <table class="w-full text-[12px]">
          <thead><tr class="text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-100">
            <th class="text-left px-4 py-2">Status</th><th class="text-left px-2 py-2">Record type</th><th class="text-left px-2 py-2">Stage</th>
            <th class="text-left px-2 py-2">Meaning</th><th class="text-center px-2 py-2">Final</th><th class="text-right px-4 py-2">Records now</th></tr></thead>
          <tbody class="divide-y divide-slate-50">
            @for (r of rows(); track r.entity + r.name) {
              <tr>
                <td class="px-4 py-2"><span class="px-2 py-0.5 rounded border text-[11px] font-bold" [class]="STAGE_CLASS[r.stage]">{{ r.name }}</span></td>
                <td class="px-2 py-2 font-bold">{{ r.entity }}</td>
                <td class="px-2 py-2 text-slate-500 capitalize">{{ r.stage }}</td>
                <td class="px-2 py-2 text-slate-600">{{ r.meaning }}</td>
                <td class="px-2 py-2 text-center">@if (r.terminal) { <i class="pi pi-check text-emerald-600 text-[11px]"></i> }</td>
                <td class="px-4 py-2 text-right font-extrabold" [class.text-slate-300]="!r.count">{{ r.count }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  </div>
  `
})
export class StatusesComponent implements OnInit {
  private api = inject(LifecyclesService);
  readonly STAGE_CLASS = STAGE_CLASS;
  lifecycles = signal<Lifecycle[]>([]);
  entity = signal('');
  loading = signal(true);
  error = signal<string | null>(null);
  rows = computed(() => this.lifecycles().filter(l => !this.entity() || l.key === this.entity())
    .flatMap(l => l.statuses.map(s => ({ ...s, entity: l.entity }))));

  async ngOnInit() { await this.load(); }
  async load() {
    try { this.lifecycles.set(await this.api.list()); this.error.set(null); }
    catch (e) { this.error.set(errorMessage(e, 'Could not load statuses.')); }
    finally { this.loading.set(false); }
  }
}
