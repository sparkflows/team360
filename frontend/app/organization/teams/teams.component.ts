import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../auth/auth.service';
import { errorText } from '../../company/company.service';
import { FocusDirective } from '../../company/focus.directive';
import { TeamRow, TeamsOverview, TeamsService } from './teams.service';

type Show = '' | 'late' | 'blocked' | 'empty';
type Sort = 'name' | 'people' | 'open' | 'late';
interface Form { id: string | null; oldName: string; name: string; badge: string; badgeColor: string; leadName: string; leadRole: string; department: string; entity: string; }

const SHOWN = 4;

/** Every team with its lead, people, projects and open work. People join a team through their user or employee record. */
@Component({
  selector: 'app-teams',
  standalone: true,
  imports: [FormsModule, RouterLink, FocusDirective],
  styleUrl: '../../company/company.scss',
  styles: `
    :host { padding: 24px; }
    .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 16px; }
    .tile { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px 14px; }
    .tile b { display: block; font-size: 26px; line-height: 1.2; font-variant-numeric: tabular-nums; }
    .tile.bad b { color: #b91c1c; }
    .tile span { font-weight: 600; color: #475569; }
    .filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 12px 16px; border-bottom: 1px solid #f1f5f9; }
    .filters input { width: 260px; max-width: 100%; }
    .team { display: flex; gap: 10px; align-items: flex-start; min-width: 200px; }
    .square { flex: none; width: 32px; height: 32px; border-radius: 6px; display: grid; place-items: center; font-size: 12px; font-weight: 700; background: #e0e7ff; color: #4338ca; }
    .names { min-width: 160px; max-width: 320px; }
    .c-red { background: #fee2e2; color: #b91c1c; } .c-cyan { background: #cffafe; color: #0e7490; } .c-blue { background: #dbeafe; color: #1d4ed8; }`,
  template: `
  <div class="head">
    <h1>Teams</h1>
    @if (auth.can('Teams', 'create')) { <button type="button" class="btn main push" (click)="edit(null)"><i class="pi pi-plus text-[11px]"></i> Add team</button> }
  </div>
  @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
  @if (message()) { <p class="okmsg" role="status">{{ message() }}</p> }
  @if (data(); as d) {
    <div class="tiles">
      <div class="tile"><b>{{ d.teams.length }}</b><span>{{ d.teams.length === 1 ? 'Team' : 'Teams' }}</span></div>
      <div class="tile"><b>{{ d.peopleInTeams }}</b><span>People in teams</span></div>
      <div class="tile"><b>{{ d.withoutTeam.length }}</b><span>People without a team</span></div>
      <div class="tile" [class.bad]="late()"><b>{{ late() }}</b><span>Late work items</span></div>
    </div>

    <section class="card">
      <div class="filters">
        <input type="search" placeholder="Search team, lead or person" aria-label="Search" [ngModel]="query()" (ngModelChange)="query.set($event)">
        <select aria-label="Department" [ngModel]="department()" (ngModelChange)="department.set($event)"><option value="">All departments</option>@for (x of departments(); track x) { <option [value]="x">{{ x }}</option> }</select>
        <select aria-label="Company" [ngModel]="entity()" (ngModelChange)="entity.set($event)"><option value="">All companies</option>@for (x of entities(); track x) { <option [value]="x">{{ x }}</option> }</select>
        <select aria-label="Show" [ngModel]="show()" (ngModelChange)="show.set($event)"><option value="">All teams</option><option value="late">With late work</option><option value="blocked">With blocked work</option><option value="empty">With no people</option></select>
        <select aria-label="Sort by" class="push" [ngModel]="sort()" (ngModelChange)="sort.set($event)"><option value="name">Sort by name</option><option value="people">Most people first</option><option value="open">Most open work first</option><option value="late">Most late work first</option></select>
      </div>
      @if (rows().length) {
        <div class="scroll"><table>
          <thead><tr><th>Team</th><th>Department</th><th>Company</th><th>People</th><th>Projects</th><th class="num">Open</th><th class="num">Late</th><th class="num">Blocked</th><th></th></tr></thead>
          <tbody>
          @for (t of rows(); track t.id) {
            <tr>
              <td><div class="team">
                <span class="square" [class]="'c-' + t.badgeColor" aria-hidden="true">{{ initials(t.name) }}</span>
                <div>
                  <span class="title">{{ t.name }}</span> @if (t.badge) { <span class="tag">{{ t.badge }}</span> }
                  <div class="small muted">{{ t.leadName ? 'Lead: ' + t.leadName + (t.leadRole ? ', ' + t.leadRole : '') : 'No lead' }}</div>
                </div>
              </div></td>
              <td>{{ t.department }}</td>
              <td>{{ t.entity }}</td>
              <td><div class="names">
                @if (t.members.length) {
                  <b>{{ t.members.length }}</b> <span class="muted"> · {{ (isOpen(t.id) ? t.members : t.members.slice(0, SHOWN)).join(', ') }}</span>
                  @if (t.members.length > SHOWN) { <button type="button" class="link small" style="margin-left: 4px" [attr.aria-expanded]="isOpen(t.id)" (click)="toggle(t.id)">{{ isOpen(t.id) ? 'Show fewer' : '+' + (t.members.length - SHOWN) + ' more' }}</button> }
                } @else { <span class="muted">Nobody yet</span> }
              </div></td>
              <td>@for (p of t.projects; track p.id) { <div>@if (auth.canView('/projects')) { <a class="link" [routerLink]="['/projects', p.code || p.id]">{{ p.name }}</a> } @else { {{ p.name }} }</div> }</td>
              <td class="num">{{ t.open }}</td>
              <td class="num" [class.late]="t.late">{{ t.late }}</td>
              <td class="num" [class.late]="t.blocked">{{ t.blocked }}</td>
              <td class="nowrap num">
                @if (auth.can('Teams', 'edit')) { <button type="button" class="icon" [attr.aria-label]="'Change ' + t.name" title="Change" (click)="edit(t)"><i class="pi pi-pencil"></i></button> }
                @if (auth.can('Teams', 'delete')) { <button type="button" class="icon" [attr.aria-label]="'Delete ' + t.name" title="Delete" (click)="askDelete(t)"><i class="pi pi-trash"></i></button> }
              </td>
            </tr>
          }
          </tbody>
        </table></div>
      } @else { <p class="empty">{{ d.teams.length ? 'No team matches.' : 'No teams yet.' }}</p> }
    </section>

    @if (d.withoutTeam.length) {
      <section class="card">
        <header><h2>People without a team</h2>@if (auth.can('Administration', 'edit')) { <a class="link push" routerLink="/administration/users">Set teams under Users</a> }</header>
        <p style="padding: 12px 16px; margin: 0">{{ d.withoutTeam.join(', ') }}</p>
      </section>
    }
  } @else if (!error()) { <p class="empty">Loading…</p> }

  @if (form(); as f) {
    <div class="back" (mousedown)="$event.target === $event.currentTarget ? form.set(null) : null" (keydown.escape)="form.set(null)">
      <form class="dialog" role="dialog" aria-modal="true" aria-labelledby="team-form" (ngSubmit)="save(f)">
        <h2 id="team-form">{{ f.id ? 'Change ' + f.oldName : 'Add team' }}</h2>
        @if (formError()) { <p class="error" role="alert">{{ formError() }}</p> }
        <div class="form">
          <label class="wide">Name<input name="name" appFocus required maxlength="120" [(ngModel)]="f.name"></label>
          <label>Short label (optional)<input name="badge" maxlength="30" placeholder="For example PLAT" [(ngModel)]="f.badge"></label>
          <label>Colour<select name="badgeColor" [(ngModel)]="f.badgeColor"><option value="indigo">Indigo</option><option value="blue">Blue</option><option value="cyan">Cyan</option><option value="red">Red</option></select></label>
          <label>Lead<input name="leadName" list="team-people" maxlength="120" [(ngModel)]="f.leadName"></label>
          <label>Lead's title<input name="leadRole" maxlength="120" placeholder="For example Principal Engineer" [(ngModel)]="f.leadRole"></label>
          <label>Department<input name="department" list="team-departments" maxlength="120" [(ngModel)]="f.department"></label>
          <label>Company<input name="entity" list="team-companies" maxlength="120" [(ngModel)]="f.entity"></label>
        </div>
        <datalist id="team-people">@for (x of data()?.people; track x) { <option [value]="x"></option> }</datalist>
        <datalist id="team-departments">@for (x of data()?.departments; track x) { <option [value]="x"></option> }</datalist>
        <datalist id="team-companies">@for (x of data()?.companies; track x) { <option [value]="x"></option> }</datalist>
        @if (f.id) { <p class="small muted" style="margin: 12px 0 0">If you change the name, the people in this team move with it.</p> }
        <div class="actions"><button type="submit" class="btn main" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save' }}</button><button type="button" class="btn" (click)="form.set(null)">Cancel</button></div>
      </form>
    </div>
  }
  @if (deleting(); as t) {
    <div class="back" (mousedown)="$event.target === $event.currentTarget ? deleting.set(null) : null" (keydown.escape)="deleting.set(null)">
      <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="team-delete">
        <h2 id="team-delete">Delete {{ t.name }}?</h2>
        @if (formError()) { <p class="error" role="alert">{{ formError() }}</p> }
        <p style="margin: 0">This can't be undone.
          @if (t.members.length) { {{ t.members.length === 1 ? '1 person is' : t.members.length + ' people are' }} in it. Their work stays, but they keep the old team name until you give them another team. }
          @if (t.projects.length) { It's still listed on: {{ projectNames(t) }}. }</p>
        <div class="actions"><button type="button" class="btn danger" [disabled]="busy()" (click)="remove(t)">{{ busy() ? 'Deleting…' : 'Delete team' }}</button><button type="button" class="btn" appFocus (click)="deleting.set(null)">Cancel</button></div>
      </div>
    </div>
  }`
})
export class TeamsComponent implements OnInit {
  readonly auth = inject(AuthService);
  private api = inject(TeamsService);
  readonly SHOWN = SHOWN;

  data = signal<TeamsOverview | null>(null);
  error = signal<string | null>(null);
  message = signal<string | null>(null);
  query = signal('');
  department = signal('');
  entity = signal('');
  show = signal<Show>('');
  sort = signal<Sort>('name');
  form = signal<Form | null>(null);
  deleting = signal<TeamRow | null>(null);
  formError = signal<string | null>(null);
  busy = signal(false);
  private expanded = signal<string[]>([]);

  late = computed(() => this.data()?.teams.reduce((n, t) => n + t.late, 0) ?? 0);
  departments = computed(() => this.values(t => t.department));
  entities = computed(() => this.values(t => t.entity));
  rows = computed(() => {
    const q = this.query().trim().toLowerCase(), dep = this.department(), ent = this.entity(), show = this.show(), sort = this.sort();
    const size = (t: TeamRow) => sort === 'people' ? t.members.length : sort === 'open' ? t.open : sort === 'late' ? t.late : 0;
    return (this.data()?.teams ?? [])
      .filter(t => (!q || [t.name, t.badge, t.leadName, ...t.members].some(x => x?.toLowerCase().includes(q))) && (!dep || t.department === dep) && (!ent || t.entity === ent)
        && (!show || (show === 'late' ? t.late > 0 : show === 'blocked' ? t.blocked > 0 : !t.members.length)))
      .sort((a, b) => size(b) - size(a) || a.name.localeCompare(b.name));
  });

  ngOnInit() { this.load(); }

  private async load() {
    try {
      this.data.set(await this.api.overview());
      this.error.set(null);
      // A filter whose last team is gone would hide everything while its select shows nothing.
      if (!this.departments().includes(this.department())) this.department.set('');
      if (!this.entities().includes(this.entity())) this.entity.set('');
    } catch (e) { this.error.set(errorText(e, 'Could not load the teams.')); }
  }

  private values(f: (t: TeamRow) => string) { return [...new Set((this.data()?.teams ?? []).map(f).filter(Boolean))].sort((a, b) => a.localeCompare(b)); }

  isOpen(id: string) { return this.expanded().includes(id); }
  toggle(id: string) { this.expanded.update(l => l.includes(id) ? l.filter(x => x !== id) : [...l, id]); }
  projectNames(t: TeamRow) { return t.projects.map(p => p.name).join(', '); }

  /** "Platform Automation" → PA, "Backend" → BA. */
  initials(name: string): string {
    const words = (name || '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2)).toUpperCase();
  }

  edit(t: TeamRow | null) {
    this.formError.set(null);
    this.message.set(null);
    this.form.set({ id: t?.id ?? null, oldName: t?.name ?? '', name: t?.name ?? '', badge: t?.badge ?? '', badgeColor: t?.badgeColor || 'indigo',
      leadName: t?.leadName ?? '', leadRole: t?.leadRole ?? '', department: t?.department ?? '', entity: t?.entity ?? '' });
  }

  askDelete(t: TeamRow) { this.formError.set(null); this.message.set(null); this.deleting.set(t); }

  async save(f: Form) {
    if (this.busy()) return;
    const name = f.name.trim(), lead = f.leadName.trim();
    if (!name) { this.formError.set('Give the team a name.'); return; }
    await this.run(async () => {
      await this.api.save(f.id, { name, badge: f.badge.trim(), badgeColor: f.badgeColor, department: f.department.trim(), entity: f.entity.trim(),
        lead: { name: lead, role: lead ? f.leadRole.trim() : '', avatarInitials: lead ? this.initials(lead) : '' } });
      this.form.set(null);
      this.message.set(`Saved ${name}.`);
    }, 'Could not save the team.');
  }

  async remove(t: TeamRow) {
    await this.run(async () => {
      await this.api.remove(t.id);
      this.deleting.set(null);
      this.message.set(`Deleted ${t.name}.`);
    }, 'Could not delete the team.');
  }

  private async run(action: () => Promise<void>, fallback: string) {
    this.busy.set(true);
    this.formError.set(null);
    try { await action(); } catch (e) { this.formError.set(errorText(e, fallback)); return; } finally { this.busy.set(false); }
    await this.load();
  }
}
