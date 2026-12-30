import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as M from './calendar-model';
import { LEAVE_TYPES, Leave, LeaveInput, LeavePerson, LeaveService, STATUS_CLASS } from './leave.service';
import { errorMessage, hours as fmtHours } from '../../my-work/my-work-format';
import { DurationInputComponent, durationProblem } from '../../components/duration-input/duration-input.component';

import { AuthService } from '../../auth/auth.service';
/**
 * Personal leave: approvals, who's out, upcoming leave, and this year's totals. Your own requests start Pending and
 * your manager (or an administrator) approves them; leave a manager records for their people is approved straight away. Only approved weekdays
 * reduce that person's capacity, timesheet standard and targets (other screens show it only as "Leave").
 */
@Component({
  selector: 'app-leave-panel',
  standalone: true,
  imports: [CommonModule, FormsModule, DurationInputComponent],
  template: `
  <div id="leave" class="bg-white rounded-xl shadow-sm border border-slate-200 mt-6">
    <div class="px-4 py-3 border-b border-slate-100 flex justify-between items-center gap-3 flex-wrap">
      <div>
        <h2 class="text-[15px] font-extrabold m-0"><i class="pi pi-user-minus text-sky-600 text-[13px]"></i> Personal leave</h2>
        <p class="text-[11px] text-slate-500 m-0">Approved weekdays on leave count as leave time on that person's timesheet and come off their capacity. Your own requests go to your manager for approval.</p>
      </div>
      <div class="flex items-center gap-2 text-[12px]">
        <select [ngModel]="person()" (ngModelChange)="person.set($event)" class="px-2 py-1.5 border border-slate-200 rounded-md bg-white">
          <option value="">Everyone</option>@for (p of people(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }
        </select>
        <label class="flex items-center gap-1 text-slate-500 font-bold"><input type="checkbox" [ngModel]="showPast()" (ngModelChange)="showPast.set($event)"> Past</label>
        @if (auth.can('Leave', 'create')) { <button (click)="openNew()" class="px-3 py-1.5 rounded-md bg-sky-600 text-white font-bold hover:bg-sky-700"><i class="pi pi-plus text-[10px]"></i> Record leave</button> }
      </div>
    </div>

    @if (toDecide().length) {
      <div class="border-b border-amber-200 bg-amber-50/40">
        <div class="px-4 pt-2.5 pb-1 text-[10px] font-bold text-amber-800 uppercase tracking-widest">Awaiting your approval · {{ toDecide().length }}</div>
        @for (l of toDecide(); track l.id) {
          <div class="px-4 py-2 border-t border-amber-100 text-[12px] flex items-start gap-4 flex-wrap">
            <div class="min-w-[160px]"><div class="font-bold">{{ l.userName }}</div><div class="text-[10px] text-slate-400">{{ l.team || 'No team' }}{{ l.region ? ' · ' + l.region : '' }}</div></div>
            <div><span class="px-1.5 py-0.5 rounded border text-[10px] font-bold" [class]="typeCls(l.type)">{{ typeLabel(l.type) }}</span></div>
            <div class="min-w-[160px]"><div class="font-bold">{{ range(l) }}</div><div class="text-[10px] text-slate-400">{{ length(l) }} · requested {{ ago(l.createdAt) }}</div></div>
            <div class="flex-1 min-w-[180px] text-[11px]">
              @if (l.note) { <div class="text-slate-600">"{{ l.note }}"</div> }
              @if (alsoOut(l).length) { <div class="text-amber-800"><i class="pi pi-users text-[10px]"></i> Also off then: {{ alsoOut(l).join(', ') }}</div> }
              @else { <div class="text-slate-400">Nobody else is off then.</div> }
            </div>
            <div class="flex items-center gap-2">
              @if (rejecting() === l.id) {
                <input [ngModel]="rejectNote()" (ngModelChange)="rejectNote.set($event)" placeholder="Reason (required)" maxlength="500" class="px-2 py-1 border border-slate-200 rounded-md w-48 bg-white">
                <button (click)="reject(l)" [disabled]="busy()" class="px-2.5 py-1 rounded-md bg-red-600 text-white font-bold disabled:opacity-50">Reject</button>
                <button (click)="rejecting.set(null)" class="text-slate-500 font-bold">Cancel</button>
              } @else {
                <button (click)="approve(l)" [disabled]="busy()" class="px-2.5 py-1 rounded-md bg-emerald-600 text-white font-bold disabled:opacity-50"><i class="pi pi-check text-[10px]"></i> Approve</button>
                <button (click)="rejecting.set(l.id); rejectNote.set('')" [disabled]="busy()" class="px-2.5 py-1 rounded-md border border-red-200 bg-white text-red-700 font-bold">Reject</button>
              }
            </div>
          </div>
        }
      </div>
    }

    @if (formOpen()) {
      <div class="px-4 py-3 border-b border-slate-100 bg-sky-50/40">
        <div class="grid grid-cols-6 gap-3 items-end text-[12px]">
          <label class="col-span-2 flex flex-col gap-1 font-bold text-slate-600">Person
            <select [ngModel]="form().userId" (ngModelChange)="patch({ userId: $event })" [disabled]="!!editingId() && !auth.user()?.isAdmin" class="px-2 py-1.5 border border-slate-200 rounded-md bg-white font-normal disabled:bg-slate-50 disabled:text-slate-500">
              @for (p of people(); track p.id) { <option [value]="p.id">{{ p.name }}{{ p.id === meId() ? ' (me)' : '' }}</option> }
            </select></label>
          <label class="flex flex-col gap-1 font-bold text-slate-600">Type
            <select [ngModel]="form().type" (ngModelChange)="patch({ type: $event })" class="px-2 py-1.5 border border-slate-200 rounded-md bg-white font-normal">
              @for (t of LEAVE_TYPES; track t.type) { <option [value]="t.type">{{ t.label }}</option> }
            </select></label>
          <div class="flex flex-col gap-1 font-bold text-slate-600">How long
            <div class="flex rounded-md border border-slate-200 overflow-hidden bg-white font-normal" role="radiogroup" aria-label="How long">
              <button type="button" role="radio" [attr.aria-checked]="!partDay()" (click)="setPartDay(false)" class="flex-1 px-2 py-1.5" [class]="!partDay() ? 'bg-sky-600 text-white font-bold' : 'text-slate-600 hover:bg-slate-50'">Full day(s)</button>
              <button type="button" role="radio" [attr.aria-checked]="partDay()" (click)="setPartDay(true)" class="flex-1 px-2 py-1.5" [class]="partDay() ? 'bg-sky-600 text-white font-bold' : 'text-slate-600 hover:bg-slate-50'">Part of a day</button>
            </div></div>
          @if (partDay()) {
            <label class="flex flex-col gap-1 font-bold text-slate-600">Date
              <input type="date" [ngModel]="form().startDate" (ngModelChange)="patch({ startDate: $event, endDate: $event })" class="px-2 py-1.5 border border-slate-200 rounded-md font-normal"></label>
            <div class="flex flex-col gap-1 font-bold text-slate-600">Time away
              <app-duration-input [value]="form().hours" (valueChange)="patch({ hours: $event })" label="Time away"></app-duration-input></div>
          } @else {
            <label class="flex flex-col gap-1 font-bold text-slate-600">From
              <input type="date" [ngModel]="form().startDate" (ngModelChange)="setStart($event)" class="px-2 py-1.5 border border-slate-200 rounded-md font-normal"></label>
            <label class="flex flex-col gap-1 font-bold text-slate-600">To
              <input type="date" [ngModel]="form().endDate" [min]="form().startDate" (ngModelChange)="patch({ endDate: $event })" class="px-2 py-1.5 border border-slate-200 rounded-md font-normal">
              <span class="text-[10px] font-normal text-slate-400">{{ formDays() }} working {{ formDays() === 1 ? 'day' : 'days' }}</span></label>
          }
          <label class="col-span-4 flex flex-col gap-1 font-bold text-slate-600">Note <span class="font-normal text-slate-400">(optional; only {{ form().userId === meId() ? 'you' : 'they' }} and people who approve leave see the type and note) · {{ form().userId === meId() || !auth.user()?.canApproveLeave ? 'goes to Pending until someone else approves it' : 'recorded for someone else, so approved by you' }}</span>
            <input [ngModel]="form().note ?? ''" (ngModelChange)="patch({ note: $event })" maxlength="500" [placeholder]="partDay() ? 'e.g. in at 11:00, doctor’s appointment' : ''" class="px-2 py-1.5 border border-slate-200 rounded-md font-normal"></label>
          <div class="col-span-2 flex gap-2 justify-end">
            <button (click)="formOpen.set(false)" class="px-3 py-1.5 rounded-md border border-slate-200 bg-white font-bold text-slate-600">Cancel</button>
            <button (click)="save()" [disabled]="busy()" class="px-3 py-1.5 rounded-md bg-sky-600 text-white font-bold disabled:opacity-50">{{ editingId() ? 'Save' : form().userId === meId() ? 'Request leave' : 'Add leave' }}</button>
          </div>
        </div>
        @if (error()) { <p class="text-[12px] text-red-600 font-bold mt-2 mb-0">{{ error() }}</p> }
      </div>
    } @else if (error()) { <p class="px-4 py-2 text-[12px] text-red-600 font-bold m-0">{{ error() }}</p> }

    @if (loading()) {
      <p class="px-4 py-8 text-center text-[12px] text-slate-400"><i class="pi pi-spin pi-spinner"></i> Loading leave…</p>
    } @else if (loadError()) {
      <p class="px-4 py-8 text-center text-[12px] text-red-600">{{ loadError() }}</p>
    } @else {
      <div class="flex gap-0 items-start">
        <div class="flex-1 min-w-0">
          <div class="px-4 py-2 text-[11px] border-b border-slate-100 flex flex-wrap gap-x-4 gap-y-1">
            <span><strong>{{ outToday().length }}</strong> out today@if (outToday().length) {: {{ names(outToday()) }} }</span>
            <span class="text-slate-500"><strong class="text-slate-700">{{ outSoon().length }}</strong> starting in the next 14 days</span>
            @if (pendingAll().length) { <span class="text-amber-700"><strong>{{ pendingAll().length }}</strong> pending approval</span> }
          </div>
          <table class="w-full text-[12px]">
            <tbody class="divide-y divide-slate-100">
              @for (l of shown(); track l.id) {
                <tr [class.opacity-60]="l.endDate < today">
                  <td class="px-4 py-2"><div class="font-bold">{{ l.userName }}</div><div class="text-[10px] text-slate-400">{{ l.team || 'No team' }}{{ l.region ? ' · ' + l.region : '' }}</div></td>
                  <td class="px-2 py-2 whitespace-nowrap">@if (l.type) { <span class="mr-1 px-1.5 py-0.5 rounded border text-[10px] font-bold" [class]="typeCls(l.type)">{{ typeLabel(l.type) }}</span> }
                    <span class="px-1.5 py-0.5 rounded border text-[10px] font-bold" [class]="STATUS_CLASS[l.status]" [title]="decisionTitle(l)">{{ l.status }}</span></td>
                  <td class="px-2 py-2 whitespace-nowrap"><div class="font-bold">{{ range(l) }}</div><div class="text-[10px] text-slate-400">{{ length(l) }} · {{ status(l) }}</div></td>
                  <td class="px-2 py-2 text-slate-500 max-w-[260px]"><div class="truncate" [title]="l.note ?? ''">{{ l.note }}</div>
                    @if (l.status === 'Rejected') { <div class="text-[10px] text-red-600 truncate" [title]="decisionTitle(l)">Rejected by {{ l.decidedByName }}{{ l.decisionNote ? ': ' + l.decisionNote : '' }}</div> }
                    @else if (l.status === 'Approved' && l.decidedByName) { <div class="text-[10px] text-slate-400">Approved by {{ l.decidedByName }}</div> }
                    @else if (l.status === 'Pending') { <div class="text-[10px] text-amber-700">{{ l.mine ? 'Waiting for your manager' : 'Waiting for approval' }}</div> }</td>
                  <td class="px-4 py-2 text-right whitespace-nowrap">
                    @if (canChange(l)) { <button (click)="edit(l)" class="text-[11px] font-bold text-indigo-600 hover:underline mr-3">Edit</button> }
                    @if (auth.can('Leave', l.userId === meId() ? 'edit' : 'delete')) { <button (click)="remove(l)" [disabled]="busy()" class="text-[11px] font-bold" [class]="confirmId() === l.id ? 'text-white bg-red-600 px-2 py-0.5 rounded' : 'text-red-600 hover:underline'">{{ confirmId() === l.id ? (l.mine ? 'Confirm withdraw' : 'Confirm delete') : (l.mine && l.status !== 'Rejected' ? 'Withdraw' : 'Delete') }}</button> }
                  </td>
                </tr>
              } @empty {
                <tr><td class="px-4 py-8 text-center text-slate-400">{{ showPast() ? 'No leave recorded.' : 'No upcoming leave.' }} @if (auth.can('Leave', 'create')) { <button (click)="openNew()" class="font-bold text-sky-700 hover:underline">Record leave</button> }</td></tr>
              }
            </tbody>
          </table>
        </div>
        <div class="w-[240px] shrink-0 border-l border-slate-100">
          <div class="px-4 py-2 text-[10px] font-bold text-slate-400 uppercase tracking-widest border-b border-slate-100">{{ year }} approved working days</div>
          @for (t of totals(); track t.id) {
            <div class="px-4 py-1.5 text-[12px] flex justify-between border-b border-slate-50"><span class="truncate">{{ t.name }}</span><span class="font-extrabold">{{ t.taken }}<span class="text-slate-400 font-medium">{{ t.planned ? ' +' + t.planned + ' planned' : '' }}</span>@if (t.pending) {<span class="text-amber-600 font-medium"> +{{ t.pending }} pending</span>}@if (t.partHours) {<div class="text-[10px] text-slate-400 font-medium text-right">+ {{ fmtHours(t.partHours) }} part-day</div>}</span></div>
          } @empty { <p class="px-4 py-4 text-[12px] text-slate-400">None this year.</p> }
        </div>
      </div>
    }
  </div>
  `
})
export class LeavePanelComponent implements OnInit {
  readonly auth = inject(AuthService);
  private api = inject(LeaveService);

  readonly LEAVE_TYPES = LEAVE_TYPES;
  readonly STATUS_CLASS = STATUS_CLASS;
  readonly today = M.todayIso();
  readonly year = this.today.slice(0, 4);

  leave = signal<Leave[]>([]);
  people = signal<LeavePerson[]>([]);
  meId = signal('');
  loading = signal(true);
  loadError = signal<string | null>(null);
  error = signal<string | null>(null);
  busy = signal(false);
  person = signal('');
  showPast = signal(false);
  formOpen = signal(false);
  editingId = signal<string | null>(null);
  confirmId = signal<string | null>(null);
  form = signal<LeaveInput>(this.blank());
  /** Every pending request (any dates), from /pending. */
  pendingAll = signal<Leave[]>([]);
  rejecting = signal<string | null>(null);
  rejectNote = signal('');

  toDecide = computed(() => this.pendingAll().filter(l => l.canDecide));
  private approved = computed(() => this.leave().filter(l => l.status === 'Approved'));

  private mine = computed(() => this.leave().filter(l => !this.person() || l.userId === this.person()));
  shown = computed(() => this.mine().filter(l => this.showPast() || l.endDate >= this.today)
    .sort((a, b) => this.showPast() ? b.startDate.localeCompare(a.startDate) : a.startDate.localeCompare(b.startDate)));
  /** Whole-day leave only: someone who's in late or on a break is still in today. */
  outToday = computed(() => this.approved().filter(l => !l.hours && l.startDate <= this.today && this.today <= l.endDate));
  outSoon = computed(() => { const end = M.addDays(this.today, 14); return this.approved().filter(l => l.startDate > this.today && l.startDate <= end); });
  /** This calendar year's working days per person: taken (up to today) and planned (after). */
  totals = computed(() => {
    const y0 = this.year + '-01-01', y1 = this.year + '-12-31', m = new Map<string, { id: string; name: string; taken: number; planned: number; pending: number; partHours: number }>();
    for (const l of this.mine()) {
      if (l.status === 'Rejected') continue;
      if (l.hours) {   // part-day leave: counted in hours, not days
        if (l.status === 'Approved' && l.startDate >= y0 && l.startDate <= y1) {
          const t = m.get(l.userId) ?? { id: l.userId, name: l.userName, taken: 0, planned: 0, pending: 0, partHours: 0 };
          t.partHours += l.hours;
          m.set(l.userId, t);
        }
        continue;
      }
      for (const d of M.eachDay(l.startDate < y0 ? y0 : l.startDate, l.endDate > y1 ? y1 : l.endDate)) {
        if (M.isWeekend(d)) continue;
        const t = m.get(l.userId) ?? { id: l.userId, name: l.userName, taken: 0, planned: 0, pending: 0, partHours: 0 };
        if (l.status === 'Pending') t.pending++; else if (d <= this.today) t.taken++; else t.planned++;
        m.set(l.userId, t);
      }
    }
    return [...m.values()].sort((a, b) => b.taken + b.planned + b.pending - a.taken - a.planned - a.pending);
  });
  formDays = computed(() => { const f = this.form(); return f.startDate && f.endDate >= f.startDate ? M.eachDay(f.startDate, f.endDate).filter(d => !M.isWeekend(d)).length : 0; });

  async ngOnInit() {
    try {
      const p = await this.api.people();
      this.people.set(p.people);
      this.meId.set(p.meId);
    } catch { /* picker falls back to empty; list still loads */ }
    await this.load();
  }

  async load() {
    try {
      // From a year back (for "Past" and this year's totals) to a year ahead.
      const from = M.addDays(this.today, -366) < this.year + '-01-01' ? M.addDays(this.today, -366) : this.year + '-01-01';
      const [list, pending] = await Promise.all([this.api.list(from, M.addDays(this.today, 366)), this.api.pending()]);
      this.leave.set(list);
      this.pendingAll.set(pending);
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(errorMessage(err, 'Could not load leave.'));
    } finally {
      this.loading.set(false);
    }
  }

  private blank(): LeaveInput {
    const d = M.todayIso();
    return { userId: '', startDate: d, endDate: d, type: 'vacation', note: null, hours: null };
  }

  patch(p: Partial<LeaveInput>) {
    // late arrival / personal break are part-day by nature
    if (p.type && (p.type === 'late' || p.type === 'break') && !this.partDay()) this.setPartDay(true);
    this.form.update(f => ({ ...f, ...p }));
  }
  /** Whole days vs. a number of hours on one day. */
  partDay = signal(false);
  readonly fmtHours = fmtHours;
  setPartDay(on: boolean) {
    this.partDay.set(on);
    this.form.update(f => on ? { ...f, endDate: f.startDate } : { ...f, hours: null });
  }
  length(l: Leave) {
    return l.hours ? `${fmtHours(l.hours)} (part of the day)` : `${l.workingDays} working ${l.workingDays === 1 ? 'day' : 'days'}`;
  }
  setStart(v: string) { this.form.update(f => ({ ...f, startDate: v, endDate: !f.endDate || f.endDate < v ? v : f.endDate })); }

  openNew() {
    this.editingId.set(null);
    this.form.set({ ...this.blank(), userId: this.person() || this.meId() || this.people()[0]?.id || '' });
    this.partDay.set(false);
    this.error.set(null);
    this.formOpen.set(true);
  }

  /** Your own, or that of people you approve for (the server checks the same). */
  canChange(l: Leave) { return this.auth.can('Leave', 'edit') && (l.mine || l.canApprove); }

  edit(l: Leave) {
    this.editingId.set(l.id);
    this.form.set({ userId: l.userId, startDate: l.startDate, endDate: l.endDate, type: l.type ?? 'other', note: l.note, hours: l.hours });
    this.partDay.set(!!l.hours);
    this.error.set(null);
    this.formOpen.set(true);
  }

  async save() {
    const f = this.form();
    if (!f.userId) { this.error.set('Pick a person.'); return; }
    if (!f.startDate || !f.endDate) { this.error.set('Pick the dates.'); return; }
    if (f.endDate < f.startDate) { this.error.set("End date can't be before the start date."); return; }
    if (this.partDay()) {
      const problem = durationProblem(f.hours);
      if (problem) { this.error.set(problem.replace('the time', 'how long you’ll be away')); return; }
    }
    const body: LeaveInput = { ...f, endDate: this.partDay() ? f.startDate : f.endDate, hours: this.partDay() ? f.hours : null, note: f.note?.trim() || null };
    const ok = await this.run(() => this.editingId() ? this.api.update(this.editingId()!, body) : this.api.create(body));
    if (ok) this.formOpen.set(false);
  }

  async approve(l: Leave) { await this.run(() => this.api.approve(l.id, null)); }

  async reject(l: Leave) {
    const note = this.rejectNote().trim();
    if (!note) { this.error.set('Give a reason for rejecting.'); return; }
    if (await this.run(() => this.api.reject(l.id, note))) this.rejecting.set(null);
  }

  /** Other people with approved or pending leave overlapping this request (same team first). */
  alsoOut(l: Leave) {
    const others = [...this.leave(), ...this.pendingAll()].filter(o => o.userId !== l.userId && o.status !== 'Rejected'
      && o.startDate <= l.endDate && o.endDate >= l.startDate);
    const seen = new Set<string>();
    return others.sort((a, b) => (b.team === l.team ? 1 : 0) - (a.team === l.team ? 1 : 0))
      .filter(o => !seen.has(o.userId) && !!seen.add(o.userId))
      .map(o => o.userName + (o.team && o.team === l.team ? ' (same team)' : '') + (o.status === 'Pending' ? ' (pending)' : ''));
  }

  decisionTitle(l: Leave) {
    return l.decidedByName ? `${l.status} by ${l.decidedByName}${l.decisionNote ? ': ' + l.decisionNote : ''}` : '';
  }

  ago(ts: string | null) {
    if (!ts) return '';
    const days = M.diffDays(ts.slice(0, 10), this.today);
    return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  }

  async remove(l: Leave) {
    if (this.confirmId() !== l.id) { this.confirmId.set(l.id); return; }
    if (await this.run(() => this.api.delete(l.id))) this.confirmId.set(null);
  }

  private async run(action: () => Promise<unknown>) {
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
      await this.load();
      return true;
    } catch (err) {
      this.error.set(errorMessage(err));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  typeLabel(t: string | null) { return LEAVE_TYPES.find(x => x.type === t)?.label ?? 'Leave'; }
  typeCls(t: string | null) { return LEAVE_TYPES.find(x => x.type === t)?.cls ?? ''; }
  names(ls: Leave[]) { return [...new Set(ls.map(l => l.userName))].join(', '); }
  range(l: Leave) {
    const y = (d: string) => d.slice(0, 4) === this.year ? M.fmt(d) : M.fmt(d, { month: 'short', day: 'numeric', year: 'numeric' });
    return l.startDate === l.endDate ? y(l.startDate) : `${y(l.startDate)} – ${y(l.endDate)}`;
  }
  status(l: Leave) {
    if (l.startDate <= this.today && this.today <= l.endDate) return 'On leave now';
    if (l.endDate < this.today) return 'Taken';
    const n = M.diffDays(this.today, l.startDate);
    return n === 1 ? 'Starts tomorrow' : `Starts in ${n} days`;
  }
}
