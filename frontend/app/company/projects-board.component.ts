import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { CompanyService, Person, ProjectRow, Tracking, errorText, healthClass } from './company.service';
import { FocusDirective } from './focus.directive';
import { PersonSelectComponent } from './person-select.component';

/** Every project with who runs it, its health and next step, and a warning when the health doesn't match the work. */
@Component({
  selector: 'app-projects-board',
  standalone: true,
  imports: [DatePipe, RouterLink, PersonSelectComponent, FocusDirective],
  styleUrl: './company.scss',
  template: `
  <div class="head">
    <h1>Projects</h1>
    <span class="sub">{{ shown().length }} {{ shown().length === 1 ? 'project' : 'projects' }}</span>
    <input class="push" type="search" placeholder="Search" aria-label="Search projects" [value]="q()" (input)="q.set($any($event.target).value)">
    <select aria-label="Region" (change)="region.set($any($event.target).value)">
      <option value="">All regions</option>@for (r of regions(); track r) { <option [value]="r" [selected]="r === region()">{{ r }}</option> }
    </select>
    <select aria-label="Show" (change)="view.set($any($event.target).value); load()">
      <option value="open">All open</option><option value="flagged">Needs attention</option><option value="closed">Closed</option>
    </select>
    @if (auth.can('Projects', 'create')) { <a class="btn" routerLink="/projects/new">New project</a> }
  </div>
  @if (error()) { <p class="error" role="alert">{{ error() }}</p> }

  @for (g of groups(); track g.label) {
    <section class="card">
      <header><h2>{{ g.label }}</h2><span class="muted">{{ g.rows.length }}</span></header>
      <div class="scroll"><table style="min-width:980px;table-layout:fixed">
        <colgroup><col style="width:18%"><col style="width:13%"><col style="width:17%"><col><col style="width:115px">@if (canEdit) { <col style="width:215px"> }</colgroup>
        <thead><tr><th>Project</th><th>Health</th><th>People</th><th>Next step</th><th>Updated</th>@if (canEdit) { <th></th> }</tr></thead>
        <tbody>
        @for (p of g.rows; track p.id) {
          <tr>
            <td>
              @if (auth.canView('/projects')) { <a class="title" [routerLink]="['/projects', p.code]">{{ p.name }}</a> } @else { <span class="title">{{ p.name }}</span> }
              <div class="small muted">{{ p.tracking.region ? p.tracking.region + ' · ' : '' }}{{ p.open }} open@if (p.endDate) { · ends {{ p.endDate | date:'d MMM y' }} }</div>
            </td>
            <td>
              <span class="tag" [class]="hc(p.tracking.health)">{{ p.tracking.health || 'Not set' }}</span>
              @for (w of p.warnings; track w) { <div class="small" [class.late]="p.misleading" [class.muted]="!p.misleading">{{ w }}</div> }
            </td>
            <td class="small">
              @if (p.tracking.managerName) { <div><span class="muted">Manager</span> {{ p.tracking.managerName }}</div> }
              @if (p.tracking.leadName) { <div><span class="muted">Lead</span> {{ p.tracking.leadName }}</div> }
              @if (p.tracking.reviewerName) { <div><span class="muted">Reviewer</span> {{ p.tracking.reviewerName }}</div> }
            </td>
            <td><div class="pre" [class.clamp]="wide() !== p.id">{{ p.tracking.nextStep }}</div>
              @if ((p.tracking.nextStep?.length ?? 0) > 110 || (p.tracking.nextStep ?? '').split('\\n').length > 2) { <button type="button" class="link small" (click)="wide.set(wide() === p.id ? null : p.id)">{{ wide() === p.id ? 'Show less' : 'Show all' }}</button> }</td>
            <td class="small muted">@if (p.tracking.updatedAt) { {{ p.tracking.updatedAt | date:'d MMM y' }}<div>{{ p.tracking.updatedByName }}</div> } @else { Never }</td>
            @if (canEdit) {
              <td class="nowrap">
                <button type="button" class="btn" (click)="edit(p)" [attr.aria-label]="'Update ' + p.name">Update</button>
                @if (p.tracking.health && !p.tracking.closed) { <button type="button" class="btn" style="margin-left:4px" [disabled]="busy()" (click)="confirm(p)" [attr.aria-label]="'No change for ' + p.name" title="Nothing changed: the health and next step are still right">No change</button> }
              </td>
            }
          </tr>
        }
        </tbody>
      </table></div>
    </section>
  } @empty { @if (loaded()) { <p class="empty">{{ rows().length ? 'No project matches.' : view() === 'closed' ? 'No closed projects.' : 'No projects yet.' }}</p> } @else if (!error()) { <p class="empty">Loading…</p> } }

  @if (editing(); as e) {
    <div class="back" (click)="$event.target === $event.currentTarget ? editing.set(null) : null" (keydown.escape)="editing.set(null)">
      <form class="dialog" role="dialog" aria-modal="true" (submit)="$event.preventDefault(); save()">
        <h2>{{ e.row.name }}</h2>
        @if (dialogError()) { <p class="error" role="alert">{{ dialogError() }}</p> }
        @if (e.t.health === 'Green' && (e.row.late || e.row.blocked)) { <p class="error" style="background:#fffbeb;border-color:#fde68a;color:#92400e">It has {{ e.row.warnings.join(', ').toLowerCase() }}. Is Green still right?</p> }
        <div class="form">
          <label>Health <select appFocus (change)="set({ health: $any($event.target).value || null })">
            <option value="">Not set</option>@for (h of ['Green', 'Yellow', 'Red']; track h) { <option [value]="h" [selected]="h === e.t.health">{{ h }}</option> }</select></label>
          <label>Type <select (change)="set({ kind: $any($event.target).value || null })">
            <option value="">Not set</option>@for (k of ['POC', 'Customer', 'Internal']; track k) { <option [value]="k" [selected]="k === e.t.kind">{{ k }}</option> }</select></label>
          <label class="wide">Next step <textarea rows="4" maxlength="5000" [value]="e.t.nextStep || ''" (input)="set({ nextStep: $any($event.target).value })"></textarea></label>
          <label>Project manager <app-person-select [people]="people()" [personId]="e.t.managerId" [name]="e.t.managerName" (picked)="set({ managerId: $event.id, managerName: $event.name })" /></label>
          <label>Lead <app-person-select [people]="people()" [personId]="e.t.leadId" [name]="e.t.leadName" (picked)="set({ leadId: $event.id, leadName: $event.name })" /></label>
          <label>Reviewer <app-person-select [people]="people()" [personId]="e.t.reviewerId" [name]="e.t.reviewerName" (picked)="set({ reviewerId: $event.id, reviewerName: $event.name })" /></label>
          <label>Region <input list="regions" maxlength="60" [value]="e.t.region || ''" (input)="set({ region: $any($event.target).value })"><datalist id="regions">@for (r of regions(); track r) { <option [value]="r"></option> }</datalist></label>
          <label class="wide check"><input type="checkbox" [checked]="e.t.closed" (change)="set({ closed: $any($event.target).checked })"> Finished or dropped: take it off the board</label>
        </div>
        <div class="actions"><button class="btn main" [disabled]="busy()">Save</button><button type="button" class="btn" (click)="editing.set(null)">Cancel</button></div>
      </form>
    </div>
  }`
})
export class ProjectsBoardComponent implements OnInit {
  readonly auth = inject(AuthService);
  private api = inject(CompanyService);
  readonly hc = healthClass;
  readonly canEdit = this.auth.can('Company Tracker', 'edit');

  rows = signal<ProjectRow[]>([]);
  people = signal<Person[]>([]);
  loaded = signal(false);
  error = signal<string | null>(null);
  dialogError = signal<string | null>(null);
  busy = signal(false);
  q = signal(inject(ActivatedRoute).snapshot.queryParamMap.get('q') ?? '');
  region = signal('');
  view = signal<'open' | 'flagged' | 'closed'>('open');
  wide = signal<string | null>(null);
  editing = signal<{ row: ProjectRow; t: Tracking } | null>(null);

  regions = computed(() => [...new Set(this.rows().map(r => r.tracking.region).filter((r): r is string => !!r))].sort());
  shown = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.rows().filter(p => (this.view() !== 'flagged' || p.flagged) && (!this.region() || p.tracking.region === this.region())
      && (!q || [p.name, p.code, p.tracking.managerName, p.tracking.leadName, p.tracking.reviewerName].some(x => x?.toLowerCase().includes(q))));
  });
  groups = computed(() => [['Customer', 'Customer projects'], ['POC', 'POCs'], ['Internal', 'Internal projects'], [null, 'Type not set']]
    .map(([kind, label]) => ({ label, rows: this.shown().filter(p => (p.tracking.kind ?? null) === kind) })).filter(g => g.rows.length));

  ngOnInit() {
    this.load();
    if (this.canEdit) this.api.people().then(p => this.people.set(p), () => this.error.set('Could not load the list of people.'));
  }

  async load() {
    this.error.set(null);
    try { this.rows.set(await this.api.projects(this.view() === 'closed')); this.loaded.set(true); } catch (e) { this.error.set(errorText(e, 'Could not load the projects.')); }
  }

  edit(row: ProjectRow) { this.dialogError.set(null); this.editing.set({ row, t: { ...row.tracking } }); }
  set(change: Partial<Tracking>) { this.editing.update(e => e && { ...e, t: { ...e.t, ...change } }); }
  async save() { const e = this.editing()!; if (await this.track(e.row.id, e.t, this.dialogError)) this.editing.set(null); }
  confirm(p: ProjectRow) { this.track(p.id, p.tracking, this.error); }

  private async track(id: string, t: Tracking, message: typeof this.error) {
    this.busy.set(true);
    message.set(null);
    try { await this.api.track(id, t); await this.load(); return true; }
    catch (e) { message.set(errorText(e, 'Could not save.')); return false; } finally { this.busy.set(false); }
  }
}
