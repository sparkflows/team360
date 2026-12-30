import { Component, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { addDays, statusClass } from '../my-work/my-work-format';
import { WORK_ITEM_STATUSES } from '../work-items/work-items.service';
import { CompanyService, Person, Plan, PlanArea, PlanItem, errorText } from './company.service';
import { FocusDirective } from './focus.directive';
import { PersonSelectComponent } from './person-select.component';

/** The week's work by area. Unfinished items from earlier weeks are listed too, with how long they've been carried. */
@Component({
  selector: 'app-weekly-plan',
  standalone: true,
  imports: [DatePipe, RouterLink, PersonSelectComponent, FocusDirective],
  styleUrl: './company.scss',
  styles: `
    .add { display: grid; grid-template-columns: minmax(200px, 1fr) 170px 180px 150px auto; gap: 8px; padding: 12px 16px; align-items: center; }
    .add select, .add input { width: 100%; }
    @media (max-width: 1000px) { .add { grid-template-columns: 1fr 1fr; } .add > :first-child { grid-column: 1 / -1; } }
    .status { border-width: 1px; border-style: solid; border-radius: 999px; padding: 2px 8px; font-size: 12px; font-weight: 700; }
    table { table-layout: fixed; min-width: 760px; }
    .done .title { color: #64748b; text-decoration: line-through; }`,
  template: `
  <div class="head">
    <h1>Weekly plan</h1>
    @if (plan(); as p) {
      <button type="button" class="btn" (click)="go(-1)" aria-label="Previous week"><i class="pi pi-chevron-left text-[11px]"></i></button>
      <strong class="nowrap">{{ p.week | date:'d MMM' }} – {{ end() | date:'d MMM y' }}</strong>
      <button type="button" class="btn" (click)="go(1)" aria-label="Next week"><i class="pi pi-chevron-right text-[11px]"></i></button>
      @if (p.week !== p.currentWeek) { <button type="button" class="btn" (click)="load(null)">This week</button> }
      <select class="push" aria-label="Area" (change)="area.set($any($event.target).value)">
        <option value="">All areas</option>
        @for (a of p.areas; track a.id) { <option [value]="a.id" [selected]="a.id === area()">{{ a.name }}</option> }
      </select>
      <select aria-label="Person" (change)="person.set($any($event.target).value)">
        <option value="">Everyone</option>
        @for (n of names(); track n) { <option [value]="n" [selected]="n === person()">{{ n }}</option> }
      </select>
      <label class="nowrap"><input type="checkbox" [checked]="hideDone()" (change)="hideDone.set(!hideDone())"> Hide done</label>
      @if (canAdd) { <button type="button" class="btn" (click)="edit(null)">Add area</button> }
    }
  </div>
  @if (error()) { <p class="error" role="alert">{{ error() }}</p> }

  @if (plan(); as p) {
    @if (canAdd && p.week >= p.currentWeek) {
      <form class="card add" (submit)="$event.preventDefault(); add()">
        <input #title placeholder="What needs to be done?" aria-label="What needs to be done?" maxlength="255" [value]="newTitle()" (input)="newTitle.set(title.value)">
        <select aria-label="Area for the new item" (change)="newArea.set($any($event.target).value)">
          @for (a of p.areas; track a.id) { <option [value]="a.id" [selected]="a.id === newArea()">{{ a.name }}</option> }
        </select>
        <app-person-select [people]="people()" [personId]="newPerson()" label="Person" (picked)="newPerson.set($event.id)" />
        <input type="date" aria-label="Due date" [value]="newDue()" (input)="newDue.set($any($event.target).value)">
        <button class="btn main" [disabled]="!newTitle().trim() || !newArea() || busy()">Add</button>
      </form>
    }

    @for (g of groups(); track g.area.id) {
      <section class="card" [attr.data-area]="g.area.name">
        <header>
          <h2>{{ g.area.name }}</h2>
          <span class="muted">{{ g.area.ownerName || 'No owner' }}</span>
          <span class="muted">· {{ g.open }} open@if (g.done) {, {{ g.done }} done}</span>
          <span class="push"></span>
          @if (canAdd && p.week >= p.currentWeek) { <button type="button" class="icon" (click)="start(g.area.id)" [attr.aria-label]="'Add to ' + g.area.name" title="Add an item here"><i class="pi pi-plus"></i></button> }
          @if (canEdit) { <button type="button" class="icon" (click)="edit(g.area)" [attr.aria-label]="'Change ' + g.area.name" title="Name and owner"><i class="pi pi-pencil"></i></button> }
        </header>
        @if (g.items.length) {
          <div class="scroll"><table>
            <colgroup><col style="width:140px"><col><col style="width:22%"><col style="width:120px"><col style="width:130px">@if (canEdit) { <col style="width:170px"> }</colgroup>
            <thead><tr><th>Status</th><th>Item</th><th>Who</th><th>Due</th><th>Carried over</th>@if (canEdit) { <th>Area</th> }</tr></thead>
            <tbody>
            @for (i of g.items; track i.id) {
              <tr [class.done]="i.status === 'Done'">
                <td>
                  @if (auth.canChangeStatus(i)) {
                    <select class="status" [class]="'status ' + sc(i.status)" [attr.aria-label]="'Status of ' + i.title" (change)="setStatus(i, $any($event.target))">
                      @for (s of statuses; track s) { <option [value]="s" [selected]="s === i.status">{{ s }}</option> }
                    </select>
                  } @else { <span [class]="'status ' + sc(i.status)">{{ i.status }}</span> }
                </td>
                <td>
                  @if (auth.canView('/work-items')) { <a class="title" [routerLink]="['/work-items/item', i.code]">{{ i.title }}</a> } @else { <span class="title">{{ i.title }}</span> }
                  <div class="small muted">{{ i.code }} · {{ i.projectName }}</div>
                </td>
                <td>{{ who(i) || 'Nobody' }}</td>
                <td [class.late]="late(i)">{{ i.dueDate ? (i.dueDate | date:'d MMM y') : '' }}</td>
                <td>@if (i.weeksCarried && i.status !== 'Done') { <span class="tag" [class]="i.weeksCarried > 1 ? 'red' : 'yellow'">{{ i.weeksCarried }} {{ i.weeksCarried === 1 ? 'week' : 'weeks' }}</span> }</td>
                @if (canEdit) {
                  <td><select [attr.aria-label]="'Area of ' + i.title" style="width:100%" (change)="move(i, $any($event.target))">
                    @for (a of p.areas; track a.id) { <option [value]="a.id" [selected]="a.id === i.areaId">{{ a.name }}</option> }
                    <option value="">Take out of the plan</option>
                  </select></td>
                }
              </tr>
            }
            </tbody>
          </table></div>
        } @else { <p class="empty" style="padding:14px 16px">Nothing planned.</p> }
      </section>
    } @empty { <p class="empty">{{ p.areas.length ? 'Nothing here matches.' : 'No areas yet. Add the parts of the company you plan for, such as Sales or Engineering.' }}</p> }

    @if (canEdit && p.week >= p.currentWeek && p.areas.length) {
      <form class="head" (submit)="$event.preventDefault(); addExisting(code)">
        <span class="muted">Already a work item? Put it in {{ areaName(newArea()) }}:</span>
        <input #code placeholder="WI-1234" aria-label="Work item code" style="width:110px">
        <button class="btn" [disabled]="busy()">Add to the plan</button>
      </form>
    }
  } @else if (!error()) { <p class="empty">Loading…</p> }

  @if (editing(); as e) {
    <div class="back" (click)="$event.target === $event.currentTarget ? editing.set(null) : null" (keydown.escape)="editing.set(null)">
      <form class="dialog" role="dialog" aria-modal="true" (submit)="$event.preventDefault(); saveArea(name.value)">
        <h2>{{ e.id ? 'Change area' : 'Add area' }}</h2>
        @if (dialogError()) { <p class="error" role="alert">{{ dialogError() }}</p> }
        <div class="form">
          <label>Name <input #name [value]="e.name" maxlength="80" appFocus></label>
          <label>Owner <app-person-select [people]="people()" [personId]="e.ownerId" [name]="e.ownerName" empty="No owner" (picked)="editing.set({ id: e.id, name: name.value, ownerId: $event.id, ownerName: $event.name })" /></label>
        </div>
        <div class="actions">
          <button class="btn main" [disabled]="busy()">Save</button><button type="button" class="btn" (click)="editing.set(null)">Cancel</button>
          @if (e.id) { <button type="button" class="btn danger push" [disabled]="busy()" (click)="removeArea(e.id)">Delete area</button> }
        </div>
      </form>
    </div>
  }`
})
export class WeeklyPlanComponent implements OnInit {
  readonly auth = inject(AuthService);
  private api = inject(CompanyService);
  private route = inject(ActivatedRoute);
  private titleInput = viewChild<ElementRef<HTMLInputElement>>('title');

  readonly statuses = WORK_ITEM_STATUSES;
  readonly sc = statusClass;
  readonly canAdd = this.auth.can('Company Tracker', 'create');
  readonly canEdit = this.auth.can('Company Tracker', 'edit');

  plan = signal<Plan | null>(null);
  people = signal<Person[]>([]);
  error = signal<string | null>(null);
  dialogError = signal<string | null>(null);
  busy = signal(false);
  area = signal(this.route.snapshot.queryParamMap.get('area') ?? '');
  person = signal('');
  hideDone = signal(false);
  newTitle = signal('');
  newArea = signal('');
  newPerson = signal<string | null>(null);
  newDue = signal('');
  editing = signal<{ id: string | null; name: string; ownerId: string | null; ownerName: string | null } | null>(null);

  end = computed(() => addDays(this.plan()!.week, 6));
  names = computed(() => [...new Set((this.plan()?.items ?? []).flatMap(i => this.whoAll(i)))].sort((a, b) => a.localeCompare(b)));
  groups = computed(() => {
    const p = this.plan();
    if (!p) return [];
    const filtered = !!this.person();
    return p.areas.filter(a => !this.area() || a.id === this.area()).map(area => {
      const all = p.items.filter(i => i.areaId === area.id && (!this.person() || this.whoAll(i).includes(this.person())));
      const done = all.filter(i => i.status === 'Done').length;
      return { area, items: this.hideDone() ? all.filter(i => i.status !== 'Done') : all, open: all.length - done, done };
    }).filter(g => !filtered || g.items.length);
  });

  ngOnInit() {
    this.load(null);
    if (this.canAdd || this.canEdit) this.api.people().then(p => this.people.set(p), () => this.error.set('Could not load the list of people.'));
  }

  async load(week: string | null) {
    this.error.set(null);
    try {
      const p = await this.api.plan(week);
      this.plan.set(p);
      if (!p.areas.some(a => a.id === this.newArea())) this.newArea.set(this.area() || p.areas[0]?.id || '');
    } catch (e) { this.error.set(errorText(e, 'Could not load the plan.')); }
  }
  go(weeks: number) { this.load(addDays(this.plan()!.week, 7 * weeks)); }

  whoAll(i: PlanItem) { return [i.assigneeName, ...i.team].filter((x): x is string => !!x); }
  who(i: PlanItem) { return this.whoAll(i).join(', '); }
  areaName(id: string) { return this.plan()?.areas.find(a => a.id === id)?.name ?? 'the plan'; }
  /** Against today, whichever week is shown. */
  late(i: PlanItem) { const d = new Date(), t = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; return i.status !== 'Done' && !!i.dueDate && i.dueDate < t; }

  start(areaId: string) {
    this.newArea.set(areaId);
    const el = this.titleInput()?.nativeElement;
    el?.scrollIntoView({ block: 'center' });
    el?.focus();
  }

  /** Area, person and date stay for the next one. */
  async add() {
    const title = this.newTitle().trim();
    if (!title || this.busy()) return;
    if (await this.run(() => this.api.add({ title, areaId: this.newArea(), assigneeId: this.newPerson(), dueDate: this.newDue() || null, week: this.plan()!.week }), 'Could not add it.')) {
      this.newTitle.set('');
      this.titleInput()?.nativeElement.focus();
    }
  }
  async addExisting(input: HTMLInputElement) {
    const code = input.value.trim().toUpperCase();
    if (code && await this.run(() => this.api.put(code, this.newArea(), this.plan()!.week), 'Could not add it.')) input.value = '';
  }
  async setStatus(i: PlanItem, el: HTMLSelectElement) { if (!await this.run(() => this.api.setStatus(i.code, el.value), 'Could not change the status.')) el.value = i.status; }
  async move(i: PlanItem, el: HTMLSelectElement) {
    const to = el.value;
    if (!await this.run(() => to ? this.api.put(i.id, to, this.plan()!.week) : this.api.takeOut(i.id), 'Could not move it.')) el.value = i.areaId ?? '';
  }

  edit(a: PlanArea | null) {
    this.dialogError.set(null);
    this.editing.set(a ? { id: a.id, name: a.name, ownerId: a.ownerId, ownerName: a.ownerName } : { id: null, name: '', ownerId: null, ownerName: null });
  }
  async saveArea(name: string) {
    const e = this.editing()!;
    this.editing.set({ ...e, name });
    if (await this.run(() => this.api.saveArea(e.id, name, e.ownerId), 'Could not save the area.', this.dialogError)) this.editing.set(null);
  }
  async removeArea(id: string) { if (await this.run(() => this.api.deleteArea(id), 'Could not delete the area.', this.dialogError)) this.editing.set(null); }

  /** Runs a change, then reloads the week. False (with a message) when it failed. */
  private async run(change: () => Promise<unknown>, fallback: string, message = this.error): Promise<boolean> {
    this.busy.set(true);
    message.set(null);
    try {
      await change();
      await this.load(this.plan()!.week);
      return true;
    } catch (e) { message.set(errorText(e, fallback)); return false; } finally { this.busy.set(false); }
  }
}
