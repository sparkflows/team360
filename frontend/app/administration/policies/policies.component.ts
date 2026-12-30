import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { AdminAccessService } from '../admin-access.service';
import { errorMessage } from '../../my-work/my-work-format';
import { environment } from '../../../environments/environment';

const API = `${environment.apiUrl}/admin/policies`;

interface Policy {
  key: string; category: string; label: string; description: string; unit: string; value: number; defaultValue: number;
  min: number; max: number; step: number; affects: string[]; customised: boolean; updatedByName: string | null; updatedAt: string | null;
}

/**
 * The rules the app enforces that admins can tune: working day length (capacity, timesheet standard, targets),
 * timesheet long-day warning and daily cap, longest single leave, idle-account threshold. Changes apply immediately.
 */
@Component({
  selector: 'app-admin-policies',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
  <div class="px-6 py-4 text-slate-800">
    <div class="flex justify-between items-start mb-5 gap-4">
      <div>
        <h1 class="text-2xl font-bold m-0">Policies</h1>
        <p class="text-slate-500 m-0 text-sm">Rules the app enforces. Changes apply straight away to every screen listed under each one.</p>
      </div>
      @if (dirty()) {
        <div class="flex gap-2">
          <button (click)="reset()" class="px-3 py-2 rounded-md border border-slate-200 bg-white text-[12px] font-bold text-slate-600">Discard</button>
          <button (click)="save()" [disabled]="busy()" class="px-3 py-2 rounded-md bg-indigo-600 text-white text-[12px] font-bold disabled:opacity-50">Save changes</button>
        </div>
      }
    </div>
    @if (error()) { <p class="text-[12px] text-red-600 font-bold mb-3">{{ error() }}</p> }
    @if (notice()) { <p class="text-[12px] text-emerald-700 font-bold mb-3"><i class="pi pi-check-circle"></i> {{ notice() }}</p> }

    @if (loading()) {
      <div class="py-16 text-center text-slate-400"><i class="pi pi-spin pi-spinner text-2xl"></i></div>
    } @else {
      @for (g of groups(); track g.category) {
        <div class="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2 mt-4">{{ g.category }}</div>
        <div class="bg-white border border-slate-200 rounded-xl shadow-sm divide-y divide-slate-100">
          @for (p of g.items; track p.key) {
            <div class="px-4 py-3 flex items-start gap-4">
              <div class="flex-1 min-w-0">
                <div class="text-[13px] font-bold">{{ p.label }}
                  @if (p.customised) { <span class="ml-1 px-1.5 py-0.5 rounded border text-[10px] font-bold bg-indigo-50 text-indigo-700 border-indigo-200">Changed</span> }</div>
                <div class="text-[12px] text-slate-500">{{ p.description }}</div>
                <div class="text-[11px] text-slate-400 mt-0.5">Affects: {{ p.affects.join(' · ') }}</div>
                @if (p.updatedByName && p.updatedAt) { <div class="text-[11px] text-slate-400">Last changed by {{ p.updatedByName }} on {{ p.updatedAt | date: 'mediumDate' }}</div> }
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <input type="number" [min]="p.min" [max]="p.max" [step]="p.step" [ngModel]="draft()[p.key]" (ngModelChange)="set(p.key, $event)"
                       [disabled]="!access.canEdit()" class="w-24 px-2 py-1.5 border rounded-md text-right font-bold text-[13px]"
                       [class]="draft()[p.key] !== p.value ? 'border-indigo-400 bg-indigo-50/40' : 'border-slate-200'">
                <span class="text-[12px] text-slate-500 w-10">{{ p.unit }}</span>
                @if (draft()[p.key] !== p.defaultValue && access.canEdit()) {
                  <button (click)="set(p.key, p.defaultValue)" class="text-[11px] font-bold text-slate-500 hover:text-indigo-600" [title]="'Default: ' + p.defaultValue + ' ' + p.unit">Reset</button>
                } @else { <span class="w-[34px]"></span> }
              </div>
            </div>
          }
        </div>
      }
      <p class="text-[11px] text-slate-400 mt-4 mb-0">Range checks: the daily cap can't be below the long-day warning, and the long-day warning can't be below the working day.</p>
    }
  </div>
  `
})
export class PoliciesComponent implements OnInit {
  private http = inject(HttpClient);
  access = inject(AdminAccessService);

  policies = signal<Policy[]>([]);
  draft = signal<Record<string, number>>({});
  loading = signal(true);
  busy = signal(false);
  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  groups = computed(() => {
    const m = new Map<string, Policy[]>();
    for (const p of this.policies()) m.set(p.category, [...(m.get(p.category) ?? []), p]);
    return [...m].map(([category, items]) => ({ category, items }));
  });
  dirty = computed(() => this.policies().some(p => this.draft()[p.key] !== p.value));

  async ngOnInit() {
    try { this.apply(await firstValueFrom(this.http.get<Policy[]>(API))); }
    catch (e) { this.error.set(errorMessage(e, 'Could not load policies.')); }
    finally { this.loading.set(false); }
  }

  private apply(ps: Policy[]) {
    this.policies.set(ps);
    this.draft.set(Object.fromEntries(ps.map(p => [p.key, p.value])));
  }
  set(key: string, v: number) { this.draft.update(d => ({ ...d, [key]: v == null ? NaN : +v })); this.notice.set(null); }
  reset() { this.apply(this.policies()); this.error.set(null); }

  async save() {
    const changes: Record<string, number | null> = {};
    for (const p of this.policies()) {
      const v = this.draft()[p.key];
      if (v === p.value) continue;
      if (v == null || Number.isNaN(v)) { this.error.set(`Enter a number for ${p.label}.`); return; }
      changes[p.key] = v === p.defaultValue ? null : v;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      this.apply(await firstValueFrom(this.http.put<Policy[]>(API, changes)));
      this.notice.set('Saved. The new values apply now.');
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
