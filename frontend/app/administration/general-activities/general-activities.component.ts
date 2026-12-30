import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterModule } from '@angular/router';
import { AdminAccessService } from '../admin-access.service';
import { GeneralActivitiesService, GeneralActivity } from '../../timesheets/general-activities.service';

/**
 * Administration → General Activities: the standing non-project tasks (meetings, team building, …) that appear on
 * everyone's weekly timesheet. Archive keeps logged time; delete only works while nothing is logged.
 */
@Component({
  selector: 'app-general-activities',
  standalone: true,
  imports: [FormsModule, RouterModule, NgTemplateOutlet],
  template: `
  <div class="px-6 py-4 w-full">
    <div class="flex justify-between items-start gap-4 mb-5 flex-wrap">
      <div>
        <h1 class="text-2xl font-bold m-0 text-slate-800">General Activities</h1>
        <p class="text-slate-500 m-0 mt-1 text-sm max-w-2xl">Non-project tasks such as meetings and team building. Every active activity appears as
          a row on everyone's weekly timesheet, so anyone can log time against it. The time is reported under the
          built-in <strong>General Activities</strong> project (OpEx).</p>
      </div>
    </div>

    @if (error()) { <p class="mb-4 px-4 py-2 rounded-md bg-red-50 border border-red-200 text-[13px] text-red-700">{{ error() }}</p> }

    @if (access.canEdit()) {
      <form class="bg-white border border-slate-200 rounded-lg p-4 mb-5 flex gap-3 flex-wrap items-end" (ngSubmit)="add()">
        <label class="flex flex-col gap-1 text-[12px] font-semibold text-slate-600 flex-1 min-w-[180px]">Name
          <input name="t" [(ngModel)]="newTitle" maxlength="120" placeholder="e.g. Client workshops" class="px-3 py-2 border border-slate-300 rounded-md text-[13px] font-normal" /></label>
        <label class="flex flex-col gap-1 text-[12px] font-semibold text-slate-600 flex-[2] min-w-[220px]">Description <span class="font-normal text-slate-400">(optional, shown as a tooltip)</span>
          <input name="d" [(ngModel)]="newDescription" maxlength="1000" class="px-3 py-2 border border-slate-300 rounded-md text-[13px] font-normal" /></label>
        <button type="submit" [disabled]="!newTitle.trim() || busy()" class="px-4 py-2 rounded-md bg-indigo-600 text-white text-[13px] font-bold disabled:opacity-40"><i class="pi pi-plus text-[11px]"></i> Add activity</button>
      </form>
    } @else {
      <p class="mb-4 px-4 py-2 rounded-md bg-amber-50 border border-amber-200 text-[13px] text-amber-800">Only administrators can change general activities.</p>
    }

    @if (loading()) {
      <div class="text-slate-400 text-sm"><i class="pi pi-spin pi-spinner"></i> Loading…</div>
    } @else {
      <div class="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
        @for (a of active(); track a.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: a }"></ng-container> }
        @empty { <p class="p-4 text-sm text-slate-400 m-0">No active activities. Add one above.</p> }
      </div>
      @if (archived().length) {
        <h3 class="mt-6 mb-2 text-[12px] font-bold text-slate-400 uppercase tracking-wider">Archived · hidden from timesheets, time kept</h3>
        <div class="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 opacity-80">
          @for (a of archived(); track a.id) { <ng-container *ngTemplateOutlet="row; context: { $implicit: a }"></ng-container> }
        </div>
      }
    }

    <ng-template #row let-a>
      <div class="p-3 flex items-center gap-3 flex-wrap">
        @if (editing() === a.id) {
          <input [(ngModel)]="editTitle" maxlength="120" class="px-2 py-1.5 border border-slate-300 rounded-md text-[13px] font-bold flex-1 min-w-[160px]" />
          <input [(ngModel)]="editDescription" maxlength="1000" placeholder="Description" class="px-2 py-1.5 border border-slate-300 rounded-md text-[13px] flex-[2] min-w-[200px]" />
          <button (click)="save(a)" [disabled]="!editTitle.trim() || busy()" class="px-3 py-1.5 rounded-md bg-indigo-600 text-white text-[12px] font-bold disabled:opacity-40">Save</button>
          <button (click)="editing.set(null)" class="px-3 py-1.5 rounded-md border border-slate-200 text-[12px] font-bold text-slate-600">Cancel</button>
        } @else {
          <div class="w-8 h-8 rounded bg-violet-50 text-violet-600 flex items-center justify-center shrink-0"><i class="pi pi-users text-sm"></i></div>
          <div class="flex-1 min-w-[160px]">
            <div class="font-bold text-slate-800 text-[14px]">{{ a.title }}</div>
            <div class="text-[12px] text-slate-500">{{ a.description || 'No description' }}</div>
          </div>
          <span class="text-[12px] text-slate-500 whitespace-nowrap"><strong class="text-slate-700">{{ a.loggedHours }}h</strong> logged</span>
          @if (access.canEdit()) {
            <button (click)="startEdit(a)" title="Rename" class="w-8 h-8 rounded text-slate-400 hover:text-indigo-600 hover:bg-indigo-50"><i class="pi pi-pencil text-xs"></i></button>
            <button (click)="toggle(a)" [disabled]="busy()" class="px-2.5 py-1 rounded-md border border-slate-200 text-[12px] font-bold text-slate-600 hover:bg-slate-50">{{ a.active ? 'Archive' : 'Restore' }}</button>
            @if (!a.loggedHours) {
              <button (click)="remove(a)" [disabled]="busy()" title="Delete" class="w-8 h-8 rounded text-slate-400 hover:text-red-600 hover:bg-red-50"><i class="pi pi-trash text-xs"></i></button>
            }
          }
        }
      </div>
    </ng-template>
  </div>`,
  host: { class: 'block' }
})
export class GeneralActivitiesComponent implements OnInit {
  private service = inject(GeneralActivitiesService);
  access = inject(AdminAccessService);

  list = signal<GeneralActivity[]>([]);
  active = computed(() => this.list().filter(a => a.active));
  archived = computed(() => this.list().filter(a => !a.active));
  loading = signal(true);
  busy = signal(false);
  error = signal<string | null>(null);
  editing = signal<string | null>(null);
  newTitle = '';
  newDescription = '';
  editTitle = '';
  editDescription = '';

  async ngOnInit() {
    this.access.refresh();
    await this.load();
  }

  async load() {
    try { this.list.set(await this.service.list(true)); this.error.set(null); }
    catch (e) { this.error.set(this.msg(e, 'Could not load general activities.')); }
    finally { this.loading.set(false); }
  }

  add() { return this.run(async () => {
    await this.service.create(this.newTitle.trim(), this.newDescription.trim() || null);
    this.newTitle = ''; this.newDescription = '';
  }); }

  startEdit(a: GeneralActivity) { this.editing.set(a.id); this.editTitle = a.title; this.editDescription = a.description ?? ''; }
  save(a: GeneralActivity) { return this.run(async () => {
    await this.service.update(a.id, { title: this.editTitle.trim(), description: this.editDescription.trim() || null });
    this.editing.set(null);
  }); }
  toggle(a: GeneralActivity) { return this.run(() => this.service.update(a.id, { active: !a.active })); }
  remove(a: GeneralActivity) {
    if (!confirm(`Delete "${a.title}"?`)) return;
    return this.run(() => this.service.delete(a.id));
  }

  private async run(fn: () => Promise<unknown>) {
    this.busy.set(true);
    this.error.set(null);
    try { await fn(); await this.load(); }
    catch (e) { this.error.set(this.msg(e, 'That didn\'t work.')); }
    finally { this.busy.set(false); }
  }

  private msg(e: unknown, fallback: string) {
    const err = e as HttpErrorResponse;
    return err?.status === 0 ? 'Could not reach the backend.' : (err?.error?.message || fallback);
  }
}
