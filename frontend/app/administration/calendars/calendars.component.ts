import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { CalendarsService, DAYS, DayHours, WorkingCalendar } from './calendars.service';
import { AdminAccessService } from '../admin-access.service';
import { errorMessage } from '../../my-work/my-work-format';
import { environment } from '../../../environments/environment';

const API = environment.apiUrl;
const ZONES = ['UTC', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Kolkata',
  'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney'];
const LEGACY: Record<string, string> = { UTC: 'UTC', GMT: 'UTC', EST: 'America/New_York', IST: 'Asia/Kolkata' };

interface Form {
  name: string; timezone: string; days: DayHours[]; coreOverlapEnabled: boolean; coreOverlapStart: string; coreOverlapEnd: string;
  weekendOvertime: boolean; links: string[];
}

/**
 * Working calendars: timezone, working hours per weekday and optional core hours, linked to the teams, departments or
 * companies that follow them. Used for shared working hours on the Calendars page. Holidays aren't set here: they're
 * events on the Calendars page, applied through each user's holiday region.
 */
@Component({
  selector: 'app-admin-calendars',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  template: `
  <div class="px-6 py-4 text-slate-800">
    <div class="flex justify-between items-start mb-5 gap-4">
      <div>
        <h1 class="text-2xl font-bold m-0">Working calendars</h1>
        <p class="text-slate-500 m-0 text-sm">Timezone and working hours for a location or team; the Calendars page uses them to find shared working hours.
          Holidays are set as events on <a routerLink="/calendars" class="font-bold text-indigo-600 hover:underline">Calendars</a> and applied by each user's holiday region.</p>
      </div>
      <button (click)="openNew()" [disabled]="!access.canEdit()" class="px-3 py-2 rounded-md bg-indigo-600 text-white text-[12px] font-bold hover:bg-indigo-700 disabled:opacity-40 whitespace-nowrap"><i class="pi pi-plus text-[11px]"></i> Add calendar</button>
    </div>

    @if (formOpen()) {
      <div class="bg-white border border-indigo-200 rounded-xl p-4 mb-5 shadow-sm text-[12px]">
        <div class="text-[14px] font-extrabold mb-3">{{ editingId() ? 'Edit calendar' : 'New working calendar' }}</div>
        <div class="grid grid-cols-2 gap-3">
          <label class="flex flex-col gap-1 font-bold text-slate-600">Name
            <input [ngModel]="form().name" (ngModelChange)="patch({ name: $event })" maxlength="120" placeholder="e.g. India office" class="px-2 py-1.5 border border-slate-200 rounded-md font-normal"></label>
          <label class="flex flex-col gap-1 font-bold text-slate-600">Timezone
            <select [ngModel]="form().timezone" (ngModelChange)="patch({ timezone: $event })" class="px-2 py-1.5 border border-slate-200 rounded-md bg-white font-normal">
              @for (z of zoneOptions(); track z) { <option [value]="z">{{ z }}{{ zoneHint(z) }}</option> }
            </select></label>
        </div>
        <div class="mt-3 font-bold text-slate-600 mb-1">Working hours (local time)</div>
        <div class="grid grid-cols-7 gap-2">
          @for (d of form().days; track d.name; let i = $index) {
            <div class="border rounded-md p-2" [class]="d.active ? 'border-indigo-200 bg-indigo-50/30' : 'border-slate-200 bg-slate-50'">
              <label class="flex items-center gap-1 font-bold"><input type="checkbox" [ngModel]="d.active" (ngModelChange)="setDay(i, { active: $event })"> {{ d.name.slice(0, 3) }}</label>
              @if (d.active) {
                <input type="time" [ngModel]="d.start" (ngModelChange)="setDay(i, { start: $event })" class="mt-1 w-full px-1 py-0.5 border border-slate-200 rounded text-[11px]">
                <input type="time" [ngModel]="d.end" (ngModelChange)="setDay(i, { end: $event })" class="mt-1 w-full px-1 py-0.5 border border-slate-200 rounded text-[11px]">
              } @else { <div class="text-[10px] text-slate-400 mt-1">Day off</div> }
            </div>
          }
        </div>
        <div class="text-[11px] text-slate-500 mt-1">{{ weeklyHours(form().days) }}h a week</div>
        <div class="grid grid-cols-2 gap-3 mt-3">
          <div>
            <label class="flex items-center gap-2 font-bold text-slate-600"><input type="checkbox" [ngModel]="form().coreOverlapEnabled" (ngModelChange)="patch({ coreOverlapEnabled: $event })"> Core hours (everyone available)</label>
            @if (form().coreOverlapEnabled) {
              <div class="flex items-center gap-2 mt-1"><input type="time" [ngModel]="form().coreOverlapStart" (ngModelChange)="patch({ coreOverlapStart: $event })" class="px-2 py-1 border border-slate-200 rounded-md">
                to <input type="time" [ngModel]="form().coreOverlapEnd" (ngModelChange)="patch({ coreOverlapEnd: $event })" class="px-2 py-1 border border-slate-200 rounded-md"></div>
            }
            <label class="flex items-center gap-2 font-bold text-slate-600 mt-2"><input type="checkbox" [ngModel]="form().weekendOvertime" (ngModelChange)="patch({ weekendOvertime: $event })"> Weekend work counts as overtime</label>
          </div>
          <div>
            <div class="font-bold text-slate-600 mb-1">Followed by <span class="font-normal text-slate-400">(teams, departments, companies)</span></div>
            <div class="max-h-36 overflow-y-auto border border-slate-200 rounded-md p-2 flex flex-col gap-1">
              @for (o of linkOptions(); track o.name) {
                <label class="flex items-center gap-2"><input type="checkbox" [checked]="form().links.includes(o.name)" (change)="toggleLink(o.name)"> {{ o.name }} <span class="text-[10px] text-slate-400">{{ o.kind }}</span></label>
              } @empty { <span class="text-slate-400">No teams, departments or companies yet.</span> }
            </div>
          </div>
        </div>
        @if (error()) { <p class="text-red-600 font-bold mt-2 mb-0">{{ error() }}</p> }
        <div class="flex justify-end gap-2 mt-3">
          <button (click)="formOpen.set(false)" class="px-3 py-1.5 rounded-md border border-slate-200 font-bold text-slate-600">Cancel</button>
          <button (click)="save()" [disabled]="busy()" class="px-3 py-1.5 rounded-md bg-indigo-600 text-white font-bold disabled:opacity-50">{{ editingId() ? 'Save' : 'Add calendar' }}</button>
        </div>
      </div>
    } @else if (error()) { <p class="text-[12px] text-red-600 font-bold mb-3">{{ error() }}</p> }

    @if (loading()) {
      <div class="py-16 text-center text-slate-400"><i class="pi pi-spin pi-spinner text-2xl"></i></div>
    } @else {
      <div class="grid grid-cols-2 gap-4">
        @for (c of service.calendars(); track c.id) {
          <div class="bg-white border border-slate-200 rounded-xl shadow-sm p-4 text-[12px]">
            <div class="flex items-start gap-3">
              <div class="flex-1">
                <div class="text-[15px] font-extrabold">{{ c.name }}</div>
                <div class="text-slate-500">{{ c.timezone }}{{ zoneHint(c.timezone) }}</div>
              </div>
              @if (access.canEdit()) {
                <button (click)="edit(c)" class="font-bold text-indigo-600 hover:underline">Edit</button>
                <button (click)="remove(c)" [disabled]="busy()" class="font-bold ml-2" [class]="confirmDelete() === c.id ? 'px-2 py-0.5 rounded bg-red-600 text-white' : 'text-red-600 hover:underline'">{{ confirmDelete() === c.id ? 'Confirm delete' : 'Delete' }}</button>
              }
            </div>
            <div class="mt-2 flex flex-wrap gap-1">
              @for (d of daysOf(c); track d.name) {
                <span class="px-1.5 py-0.5 rounded text-[10px] font-bold" [class]="d.active ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-50 text-slate-400'" [title]="d.active ? d.start + '–' + d.end : 'Day off'">{{ d.name.slice(0, 3) }}{{ d.active ? ' ' + d.start + '–' + d.end : '' }}</span>
              }
            </div>
            <div class="mt-2 text-slate-600">{{ weeklyHours(daysOf(c)) }}h a week{{ c.coreOverlapEnabled ? ' · core hours ' + c.coreOverlapStart + '–' + c.coreOverlapEnd : '' }}{{ c.weekendOvertime ? ' · weekend = overtime' : '' }}</div>
            <div class="mt-1 text-slate-500">Followed by:
              @for (l of c.linkedEntities ?? []; track l) {
                <span class="ml-1" [class]="isKnown(l) ? 'text-slate-700 font-bold' : 'text-amber-700 font-bold'" [title]="isKnown(l) ? '' : 'No team, department or company has this name'">{{ l }}@if (!isKnown(l)) { <i class="pi pi-exclamation-triangle text-[9px]"></i> }</span>
              } @empty { <span class="text-slate-400">nobody linked</span> }
            </div>
            @if (zoneNote(c); as n) { <div class="mt-1 text-[11px] text-amber-700"><i class="pi pi-info-circle text-[10px]"></i> {{ n }}</div> }
          </div>
        } @empty {
          <div class="col-span-2 bg-white border border-dashed border-slate-300 rounded-xl py-12 text-center text-[12px] text-slate-400">No working calendars yet.</div>
        }
      </div>
    }
  </div>
  `
})
export class CalendarsComponent implements OnInit {
  service = inject(CalendarsService);
  access = inject(AdminAccessService);
  private http = inject(HttpClient);

  loading = signal(true);
  error = signal<string | null>(null);
  busy = signal(false);
  formOpen = signal(false);
  editingId = signal<string | null>(null);
  confirmDelete = signal<string | null>(null);
  form = signal<Form>(this.blank());
  linkOptions = signal<{ name: string; kind: string }[]>([]);

  zoneOptions = computed(() => [...new Set([this.form().timezone, ...ZONES].filter(Boolean))]);

  async ngOnInit() {
    try { await this.service.fetchCalendars(); } catch (e) { this.error.set(errorMessage(e, 'Could not load working calendars.')); }
    this.loading.set(false);
    const [teams, depts, comps] = await Promise.allSettled([
      firstValueFrom(this.http.get<{ content: { name: string }[] }>(`${API}/teams`, { params: { size: 500 } })),
      firstValueFrom(this.http.get<{ name: string }[]>(`${API}/departments`)),
      firstValueFrom(this.http.get<{ name: string }[]>(`${API}/companies`))]);
    const out: { name: string; kind: string }[] = [];
    if (teams.status === 'fulfilled') teams.value.content.forEach(t => out.push({ name: t.name, kind: 'team' }));
    if (depts.status === 'fulfilled') depts.value.forEach(d => out.push({ name: d.name, kind: 'department' }));
    if (comps.status === 'fulfilled') comps.value.forEach(c => out.push({ name: c.name, kind: 'company' }));
    this.linkOptions.set(out.filter(o => !!o.name));
  }

  private blank(): Form {
    return { name: '', timezone: 'Asia/Kolkata', days: DAYS.map((name, i) => ({ name, active: i < 5, start: '09:00', end: '17:30' })),
      coreOverlapEnabled: true, coreOverlapStart: '10:00', coreOverlapEnd: '15:00', weekendOvertime: false, links: [] };
  }
  patch(p: Partial<Form>) { this.form.update(f => ({ ...f, ...p })); }
  setDay(i: number, p: Partial<DayHours>) { this.form.update(f => ({ ...f, days: f.days.map((d, j) => j === i ? { ...d, ...p } : d) })); }
  toggleLink(name: string) { this.form.update(f => ({ ...f, links: f.links.includes(name) ? f.links.filter(x => x !== name) : [...f.links, name] })); }

  daysOf(c: WorkingCalendar): DayHours[] {
    return DAYS.map(name => c.workingDays?.[name] ?? { name, active: false, start: '09:00', end: '17:00' });
  }
  weeklyHours(days: DayHours[]) {
    const mins = days.filter(d => d.active).reduce((s, d) => s + Math.max(0, toMin(d.end) - toMin(d.start)), 0);
    return +(mins / 60).toFixed(1);
  }
  isKnown(name: string) { return this.linkOptions().some(o => o.name.toLowerCase() === name.toLowerCase()); }
  /** Hints for timezones that are probably wrong or ambiguous. */
  zoneNote(c: WorkingCalendar) {
    if (c.timezone === 'UTC' && /india|\bist\b|bengaluru|bangalore|mumbai|delhi|chennai|pune|hyderabad/i.test(c.name))
      return 'Set to UTC, but the name suggests India (Asia/Kolkata). Edit it if that office keeps IST hours.';
    if (LEGACY[c.timezone] && c.timezone !== 'UTC') return `Uses the short code "${c.timezone}"; edit to pick a named zone (handles daylight saving).`;
    return null;
  }
  zoneHint(z: string) {
    try {
      const tz = LEGACY[z] ?? z;
      const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(new Date()).find(p => p.type === 'timeZoneName');
      return part ? ` (${part.value})` : '';
    } catch { return ''; }
  }

  openNew() { this.editingId.set(null); this.form.set(this.blank()); this.error.set(null); this.formOpen.set(true); }
  edit(c: WorkingCalendar) {
    this.editingId.set(c.id!);
    this.form.set({ name: c.name, timezone: c.timezone, days: this.daysOf(c), coreOverlapEnabled: !!c.coreOverlapEnabled,
      coreOverlapStart: c.coreOverlapStart || '10:00', coreOverlapEnd: c.coreOverlapEnd || '15:00', weekendOvertime: !!c.weekendOvertime,
      links: [...(c.linkedEntities ?? [])] });
    this.error.set(null);
    this.formOpen.set(true);
  }

  async save() {
    const f = this.form();
    if (!f.name.trim()) { this.error.set('Give the calendar a name.'); return; }
    const existing = this.service.calendars().find(c => c.id === this.editingId());
    const body: WorkingCalendar = {
      name: f.name.trim(), type: existing?.type ?? 'Regional / Entity', timezone: f.timezone, linkedEntities: f.links,
      workingDays: Object.fromEntries(f.days.map(d => [d.name, d])), weekendOvertime: f.weekendOvertime,
      coreOverlapEnabled: f.coreOverlapEnabled, coreOverlapStart: f.coreOverlapStart, coreOverlapEnd: f.coreOverlapEnd
    };
    if (await this.run(() => this.editingId() ? this.service.updateCalendar(this.editingId()!, body) : this.service.createCalendar(body))) this.formOpen.set(false);
  }
  async remove(c: WorkingCalendar) {
    if (this.confirmDelete() !== c.id) { this.confirmDelete.set(c.id!); return; }
    if (await this.run(() => this.service.deleteCalendar(c.id!))) this.confirmDelete.set(null);
  }
  private async run(action: () => Promise<unknown>) {
    this.busy.set(true);
    this.error.set(null);
    try { await action(); await this.service.fetchCalendars(); return true; }
    catch (e) { this.error.set(errorMessage(e)); return false; }
    finally { this.busy.set(false); }
  }
}

function toMin(t: string) { const [h, m] = (t || '0:0').split(':').map(Number); return h * 60 + (m || 0); }
