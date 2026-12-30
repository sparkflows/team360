import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { todayIso } from '../my-work/my-work-format';
import { CompanyService, JobRun, JobView, Person, PlanArea, RecurringJob, errorText, every } from './company.service';
import { FocusDirective } from './focus.directive';
import { PersonSelectComponent } from './person-select.component';

/** Regular jobs with "Done today". Under My Work (route data `mine`) it lists only the jobs you own or back up. */
@Component({
  selector: 'app-regular-jobs',
  standalone: true,
  imports: [DatePipe, PersonSelectComponent, FocusDirective],
  styleUrl: './company.scss',
  template: `
  <div [class]="mine ? 'px-6 py-6' : ''">
  <div class="head">
    <h1>{{ mine ? 'My regular jobs' : 'Regular jobs' }}</h1>
    @if (loaded()) { <span class="sub">{{ missed() ? missed() + ' missed' : 'None missed' }}</span> }
    <input class="push" type="search" placeholder="Search" aria-label="Search jobs" [value]="q()" (input)="q.set($any($event.target).value)">
    @if (!mine) {
      <select aria-label="Show" (change)="show.set($any($event.target).value)"><option value="">All jobs</option><option value="todo">Missed or due today</option><option value="mine">Mine</option></select>
      @if (canAdd) { <button type="button" class="btn main" (click)="edit(null)">Add job</button> }
    }
  </div>
  @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
  <section class="card">
    <div class="scroll"><table>
      <thead><tr><th>Job</th><th>How often</th><th>Owner</th><th>Last done</th><th>Next</th><th></th></tr></thead>
      <tbody>
      @for (v of shown(); track v.job.id) {
        <tr>
          <td>
            <span class="title">{{ v.job.title }}</span>
            <div class="small muted">{{ v.areaName }}@if (v.job.link) { {{ v.areaName ? ' · ' : '' }}<a class="link" [href]="v.job.link" target="_blank" rel="noopener noreferrer">Open link</a> }</div>
            @if (v.job.note) { <div class="small muted pre">{{ v.job.note }}</div> }
          </td>
          <td class="nowrap">{{ every(v.job) }}</td>
          <td>{{ v.job.ownerName || 'Nobody' }}@if (v.job.backupName) { <div class="small muted">Backup: {{ v.job.backupName }}</div> }</td>
          <td class="nowrap">@if (v.job.lastRunOn) { {{ v.job.lastRunOn | date:'d MMM y' }}@if (v.job.lastOk === false) { <span class="tag red" style="margin-left:6px">Failed</span> } } @else { Never }
            <div><button type="button" class="link small" (click)="history(v)" [attr.aria-label]="'History of ' + v.job.title">History</button></div></td>
          <td class="nowrap">
            @switch (v.state) {
              @case ('Missed') { <span class="tag red">Missed by {{ v.daysLate }} {{ v.daysLate === 1 ? 'day' : 'days' }}</span> }
              @case ('Due today') { <span class="tag yellow">Due today</span> }
              @case ('Paused') { <span class="tag">Paused</span> }
              @default { {{ v.nextDue | date:'EEE d MMM' }} }
            }
          </td>
          <td class="nowrap" style="text-align:right">
            @if (v.mine || canEdit) {
              @if (v.job.lastRunOn === today() && v.job.lastOk) { <span class="tag green">Done today</span> }
              @else { <button type="button" class="btn main" [disabled]="busy()" (click)="record(v, true, null)" [attr.aria-label]="'Done today: ' + v.job.title">Done today</button> }
              <button type="button" class="btn" style="margin-left:4px" (click)="history(v)" [attr.aria-label]="'Record a problem or another day: ' + v.job.title">Other…</button>
            }
            @if (canEdit && !mine) { <button type="button" class="icon" (click)="edit(v.job)" [attr.aria-label]="'Change ' + v.job.title"><i class="pi pi-pencil"></i></button> }
          </td>
        </tr>
      }
      </tbody>
    </table></div>
    @if (!shown().length && !error()) { <p class="empty">{{ !loaded() ? 'Loading…' : jobs().length ? 'No job matches.' : mine ? 'You have no regular jobs.' : 'No regular jobs yet. Add things that must be done again and again, such as a daily deployment or a weekly scan.' }}</p> }
  </section>
  </div>

  @if (open(); as v) {
    <div class="back" (click)="$event.target === $event.currentTarget ? open.set(null) : null" (keydown.escape)="open.set(null)">
      <div class="dialog" role="dialog" aria-modal="true" [attr.aria-label]="v.job.title">
        <h2>{{ v.job.title }}</h2>
        @if (dialogError()) { <p class="error" role="alert">{{ dialogError() }}</p> }
        @if (v.mine || canEdit) {
          <form class="form" (submit)="$event.preventDefault(); recordFrom(v, date.value, result.value === 'ok', note.value)">
            <label>Day <input #date type="date" [value]="today()" [max]="today()"></label>
            <label>Result <select #result appFocus><option value="ok">Done</option><option value="bad">Tried, but it failed</option></select></label>
            <label class="wide">Note <input #note maxlength="1000" placeholder="Optional"></label>
            <div class="wide"><button class="btn main" [disabled]="busy() || !date.value">Record</button></div>
          </form>
        }
        <table style="margin-top:14px"><tbody>
          @for (r of runs(); track r.id) {
            <tr><td class="nowrap">{{ r.date | date:'EEE d MMM y' }}</td><td><span class="tag" [class]="r.ok ? 'green' : 'red'">{{ r.ok ? 'Done' : 'Failed' }}</span></td>
              <td class="pre">{{ r.note }}</td><td class="muted">{{ r.byName }}</td>
              <td>@if (v.mine || canEdit) { <button type="button" class="icon" [disabled]="busy()" (click)="undo(v, r)" aria-label="Remove this entry" title="Remove this entry"><i class="pi pi-times"></i></button> }</td></tr>
          }
        </tbody></table>
        @if (!runs().length) { <p class="empty">Not recorded yet.</p> }
        <div class="actions"><button type="button" class="btn" (click)="open.set(null)">Close</button></div>
      </div>
    </div>
  }

  @if (editing(); as j) {
    <div class="back" (click)="$event.target === $event.currentTarget ? editing.set(null) : null" (keydown.escape)="editing.set(null)">
      <form class="dialog" role="dialog" aria-modal="true" (submit)="$event.preventDefault(); save()">
        <h2>{{ j.id ? 'Change job' : 'Add job' }}</h2>
        @if (dialogError()) { <p class="error" role="alert">{{ dialogError() }}</p> }
        <div class="form">
          <label class="wide">What has to be done <input appFocus maxlength="200" [value]="j.title" (input)="set({ title: $any($event.target).value })"></label>
          <label>Owner <app-person-select [people]="people()" [personId]="j.ownerId" [name]="j.ownerName" (picked)="set({ ownerId: $event.id, ownerName: $event.name })" /></label>
          <label>Backup <app-person-select [people]="people()" [personId]="j.backupId" [name]="j.backupName" (picked)="set({ backupId: $event.id, backupName: $event.name })" /></label>
          <label>Every <span style="display:flex;gap:6px"><input type="number" min="1" max="365" style="width:80px" [value]="j.everyCount" (input)="set({ everyCount: +$any($event.target).value })">
            <select style="flex:1" aria-label="Unit" (change)="set({ everyUnit: $any($event.target).value })">@for (u of units; track u) { <option [value]="u" [selected]="u === j.everyUnit">{{ u }}{{ j.everyCount === 1 ? '' : 's' }}</option> }</select></span></label>
          <label>Area <select (change)="set({ areaId: $any($event.target).value || null })"><option value="">None</option>@for (a of areas(); track a.id) { <option [value]="a.id" [selected]="a.id === j.areaId">{{ a.name }}</option> }</select></label>
          @if (!j.lastRunOn) { <label>First due <input type="date" [value]="j.startsOn || ''" (input)="set({ startsOn: $any($event.target).value || null })"></label> }
          <label class="wide">Link <input type="url" maxlength="1000" placeholder="https://" [value]="j.link || ''" (input)="set({ link: $any($event.target).value })"></label>
          <label class="wide">Note <textarea rows="2" [value]="j.note || ''" (input)="set({ note: $any($event.target).value })"></textarea></label>
          <label class="wide check"><input type="checkbox" [checked]="!j.active" (change)="set({ active: !$any($event.target).checked })"> Paused: no reminders</label>
        </div>
        <div class="actions"><button class="btn main" [disabled]="busy()">Save</button><button type="button" class="btn" (click)="editing.set(null)">Cancel</button>
          @if (j.id) { <button type="button" class="btn danger push" [disabled]="busy()" (click)="remove(j)">{{ sure() ? 'Delete with its history?' : 'Delete job' }}</button> }</div>
      </form>
    </div>
  }`
})
export class RegularJobsComponent implements OnInit {
  readonly auth = inject(AuthService);
  private api = inject(CompanyService);
  private route = inject(ActivatedRoute);
  readonly mine = !!this.route.snapshot.data['mine'];
  readonly every = every;
  readonly units = ['day', 'week', 'month'];
  readonly today = todayIso;
  readonly canAdd = this.auth.can('Company Tracker', 'create');
  readonly canEdit = this.auth.can('Company Tracker', 'edit');

  jobs = signal<JobView[]>([]);
  people = signal<Person[]>([]);
  areas = signal<PlanArea[]>([]);
  runs = signal<JobRun[]>([]);
  loaded = signal(false);
  busy = signal(false);
  sure = signal(false);
  error = signal<string | null>(null);
  dialogError = signal<string | null>(null);
  q = signal(this.route.snapshot.queryParamMap.get('q') ?? '');
  show = signal<'' | 'todo' | 'mine'>('');
  open = signal<JobView | null>(null);
  editing = signal<RecurringJob | null>(null);

  missed = computed(() => this.jobs().filter(j => j.state === 'Missed').length);
  shown = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.jobs().filter(v => (this.show() !== 'todo' || v.state === 'Missed' || v.state === 'Due today') && (this.show() !== 'mine' || v.mine)
      && (!q || [v.job.title, v.job.ownerName, v.job.backupName].some(x => x?.toLowerCase().includes(q))));
  });

  ngOnInit() {
    this.load();
    if (!this.mine && (this.canAdd || this.canEdit))
      Promise.all([this.api.people(), this.api.areas()]).then(([p, a]) => { this.people.set(p); this.areas.set(a); }, () => this.error.set('Could not load the people and areas.'));
  }

  async load() {
    this.error.set(null);
    try { this.jobs.set(await this.api.jobs(this.mine)); this.loaded.set(true); } catch (e) { this.error.set(errorText(e, 'Could not load the jobs.')); }
  }

  record(v: JobView, ok: boolean, note: string | null) { return this.run(() => this.api.done(v.job.id!, ok, note, todayIso()), this.error); }

  async history(v: JobView) {
    this.dialogError.set(null);
    this.runs.set([]);
    this.open.set(v);
    await this.loadRuns(v);
  }
  private async loadRuns(v: JobView) { try { this.runs.set(await this.api.runs(v.job.id!)); } catch (e) { this.dialogError.set(errorText(e, 'Could not load the history.')); } }
  async recordFrom(v: JobView, date: string, ok: boolean, note: string) { if (await this.run(() => this.api.done(v.job.id!, ok, note, date), this.dialogError)) this.open.set(null); }
  async undo(v: JobView, r: JobRun) { if (await this.run(() => this.api.undo(v.job.id!, r.id), this.dialogError)) await this.loadRuns(v); }

  edit(j: RecurringJob | null) {
    this.dialogError.set(null);
    this.sure.set(false);
    this.editing.set(j ? { ...j } : { title: '', areaId: null, ownerId: null, ownerName: null, backupId: null, backupName: null, everyCount: 1, everyUnit: 'week', link: null, note: null, active: true, startsOn: todayIso() });
  }
  set(change: Partial<RecurringJob>) { this.editing.update(j => j && { ...j, ...change }); }
  async save() { const j = this.editing()!; if (await this.run(() => this.api.saveJob(j.id ?? null, j), this.dialogError)) this.editing.set(null); }
  async remove(j: RecurringJob) {
    if (!this.sure()) { this.sure.set(true); return; }
    if (await this.run(() => this.api.deleteJob(j.id!), this.dialogError)) this.editing.set(null);
  }

  private async run(change: () => Promise<unknown>, message: typeof this.error): Promise<boolean> {
    this.busy.set(true);
    message.set(null);
    try { await change(); await this.load(); return true; } catch (e) { message.set(errorText(e, 'Could not save.')); return false; } finally { this.busy.set(false); }
  }
}
