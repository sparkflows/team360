import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { InviteDialogComponent } from '../../administration/invitations/invite-dialog.component';
import { BulkInviteDialogComponent } from '../../administration/invitations/bulk-invite-dialog.component';
import { InvitationsService, InviteInput } from '../../administration/invitations/invitations.service';
import { RolesService } from '../../administration/roles/roles.service';
import { AuthService } from '../../auth/auth.service';
import { FocusDirective } from '../../company/focus.directive';
import { loadLevel, loadPct } from '../../projects/project-utils';
import { OrganizationPage, distinct, has } from '../organization-page';
import { AccountOnly, EmployeeRow, EmployeesOverview, EmployeesService } from './employees.service';

interface Form { id: string | null; oldName: string; name: string; email: string; role: string; employmentType: string; department: string; team: string; manager: string; locked: string[]; }
interface Bulk { what: 'team' | 'manager'; value: string; ids: string[]; skipped: string[]; }

/** The employee directory. Someone with a user account (same email) takes their department, team and manager from it when it has them. */
@Component({
  selector: 'app-employees',
  standalone: true,
  imports: [FormsModule, RouterLink, FocusDirective, InviteDialogComponent, BulkInviteDialogComponent],
  styleUrls: ['../../company/company.scss', '../organization.scss'],
  styles: `.l-amber { color: #b45309; } .l-red { color: #b91c1c; } .bulk { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 8px 16px; background: #eef2ff; border-bottom: 1px solid #e0e7ff; }`,
  template: `
  <div class="head">
    <h1>Employees</h1>
    @if (auth.can('Employees', 'create')) { <button type="button" class="btn main push" (click)="edit(null)"><i class="pi pi-plus text-[11px]"></i> Add employee</button> }
  </div>
  @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
  @if (message()) { <p class="okmsg" role="status">{{ message() }}</p> }
  @if (data(); as d) {
    <div class="tiles">
      <div class="tile"><b>{{ d.employees.length }}</b><span>{{ d.employees.length === 1 ? 'Employee' : 'Employees' }}</span></div>
      <div class="tile"><b>{{ contractors() }}</b><span>{{ contractors() === 1 ? 'Contractor' : 'Contractors' }}</span></div>
      <div class="tile"><b>{{ noAccount() }}</b><span>Can't sign in yet</span></div>
      <div class="tile" [class.bad]="late()"><b>{{ late() }}</b><span>Late work items</span></div>
    </div>
    <section class="card">
      <div class="filters">
        <input type="search" placeholder="Search name, email, title or manager" aria-label="Search" [ngModel]="query()" (ngModelChange)="query.set($event)">
        <select aria-label="Department" [ngModel]="department()" (ngModelChange)="department.set($event)"><option value="">All departments</option>@for (x of departments(); track x) { <option [value]="x">{{ x }}</option> }</select>
        <select aria-label="Team" [ngModel]="team()" (ngModelChange)="team.set($event)"><option value="">All teams</option>@for (x of teams(); track x) { <option [value]="x">{{ x }}</option> }</select>
        <select aria-label="Show" [ngModel]="show()" (ngModelChange)="show.set($event)"><option value="">Everyone</option><option value="full">Full-time</option><option value="contractor">Contractors</option><option value="noaccount">Can't sign in yet</option><option value="noteam">Without a team</option><option value="late">With late work</option></select>
      </div>
      @if (picked().length) {
        <div class="bulk"><b>{{ picked().length }} selected</b>
          @if (auth.can('Employees', 'edit')) { <button type="button" class="btn" (click)="openBulk('team')">Set team</button><button type="button" class="btn" (click)="openBulk('manager')">Set manager</button> }
          @if (canInvite()) { <button type="button" class="btn" (click)="invitePicked()">Invite to sign in</button> }
          <button type="button" class="link push" (click)="picked.set([])">Clear</button></div>
      }
      @if (rows().length) {
        <div class="scroll"><table>
          <thead><tr>
            @if (canPick()) { <th><input type="checkbox" aria-label="Select everyone shown" [checked]="allPicked()" (change)="pickAll()"></th> }
            <th>Employee</th><th>Department</th><th>Team</th><th>Manager</th><th>Sign-in</th>@if (showLoad()) { <th class="num">Booked this week</th> }<th class="num">Open</th><th class="num">Late</th><th class="num">Blocked</th><th></th></tr></thead>
          <tbody>
          @for (x of rows(); track x.id) {
            <tr>
              @if (canPick()) { <td><input type="checkbox" [attr.aria-label]="'Select ' + x.name" [checked]="picked().includes(x.id)" (change)="pick(x.id)"></td> }
              <td style="min-width: 200px"><a class="title" [routerLink]="['/employees', x.id]">{{ x.name }}</a> @if (x.employmentType === 'Contractor') { <span class="tag">Contractor</span> }
                @if (x.role) { <div class="small muted">{{ x.role }}</div> } @if (x.email) { <div class="small muted">{{ x.email }}</div> }</td>
              <td>{{ x.department }}</td><td>{{ x.team }}</td><td>{{ x.manager }}</td>
              <td class="nowrap">@switch (state(x)) { @case ('active') { Yes } @case ('inactive') { <span class="muted">Account is inactive</span> } @case ('invited') { <span class="muted">Invited</span> }
                @default { @if (canInvite() && x.email) { <button type="button" class="link" [attr.aria-label]="'Invite ' + x.name" (click)="invite(x)">Invite</button> } @else { <span class="muted">{{ x.email ? 'No account' : 'No email' }}</span> } } }</td>
              @if (showLoad()) { <td class="num nowrap">@if (x.week; as w) { @if (pct(w.booked, w.hours) != null) { <b [class]="'l-' + level(pct(w.booked, w.hours))">{{ pct(w.booked, w.hours) }}%</b> } @else { <span class="muted">Off</span> } }</td> }
              <td class="num">{{ x.work.open }}</td><td class="num" [class.late]="x.work.late">{{ x.work.late }}</td><td class="num" [class.late]="x.work.blocked">{{ x.work.blocked }}</td>
              <td class="nowrap num">
                @if (auth.can('Employees', 'edit')) { <button type="button" class="icon" [attr.aria-label]="'Change ' + x.name" title="Change" (click)="edit(x)"><i class="pi pi-pencil"></i></button> }
                @if (auth.can('Employees', 'delete')) { <button type="button" class="icon" [attr.aria-label]="'Delete ' + x.name" title="Delete" (click)="askDelete(x)"><i class="pi pi-trash"></i></button> }
              </td>
            </tr>
          }
          </tbody>
        </table></div>
      } @else { <p class="empty">{{ d.employees.length ? 'Nobody matches.' : 'No employees yet.' }}</p> }
    </section>
    @if (d.accountsOnly.length) {
      <section class="card">
        <header><h2>Users who aren't listed as employees</h2></header>
        <p class="body">@for (a of d.accountsOnly; track a.email) { <span class="nowrap" style="margin-right: 16px">{{ a.name }} <button type="button" class="link small" [attr.aria-label]="'Add ' + a.name + ' as an employee'" (click)="edit(null, a)">Add</button></span> }</p>
      </section>
    }
  } @else if (!error()) { <p class="empty">Loading…</p> }

  @if (form(); as f) {
    <div class="back" (mousedown)="$event.target === $event.currentTarget ? form.set(null) : null" (keydown.escape)="form.set(null)">
      <form class="dialog" role="dialog" aria-modal="true" aria-labelledby="org-form" (ngSubmit)="save(f)">
        <h2 id="org-form">{{ f.id ? 'Change ' + f.oldName : 'Add employee' }}</h2>
        @if (formError()) { <p class="error" role="alert">{{ formError() }}</p> }
        <div class="form">
          <label>Name<input name="name" appFocus required maxlength="120" [(ngModel)]="f.name"></label>
          <label>Work email<input name="email" type="email" maxlength="200" [(ngModel)]="f.email"></label>
          <label>Job title<input name="role" list="org-titles" maxlength="120" [(ngModel)]="f.role"></label>
          <label>Employment<select name="employmentType" [(ngModel)]="f.employmentType"><option value="Full-Time">Full-time</option><option value="Contractor">Contractor</option></select></label>
          <label>Department<select name="department" [disabled]="f.locked.includes('department')" [(ngModel)]="f.department"><option value="">None</option>@for (x of withCurrent(data()?.departments, f.department); track x) { <option [value]="x">{{ x }}</option> }</select></label>
          <label>Team<select name="team" [disabled]="f.locked.includes('team')" [(ngModel)]="f.team"><option value="">None</option>@for (x of withCurrent(data()?.teams, f.team); track x) { <option [value]="x">{{ x }}</option> }</select></label>
          <label class="wide">Manager<input name="manager" list="org-people" maxlength="120" [disabled]="f.locked.includes('manager')" [(ngModel)]="f.manager"></label>
        </div>
        <datalist id="org-titles">@for (x of titles(); track x) { <option [value]="x"></option> }</datalist>
        <datalist id="org-people">@for (x of data()?.people; track x) { <option [value]="x"></option> }</datalist>
        @if (f.locked.length) { <p class="small muted" style="margin: 12px 0 0">The {{ andList(f.locked) }} {{ f.locked.length > 1 ? 'come' : 'comes' }} from the user account. An administrator can change {{ f.locked.length > 1 ? 'them' : 'it' }} under Administration, Users.</p> }
        <div class="actions"><button type="submit" class="btn main" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save' }}</button><button type="button" class="btn" (click)="form.set(null)">Cancel</button></div>
      </form>
    </div>
  }
  @if (bulk(); as b) {
    <div class="back" (mousedown)="$event.target === $event.currentTarget ? bulk.set(null) : null" (keydown.escape)="bulk.set(null)">
      <form class="dialog" role="dialog" aria-modal="true" aria-labelledby="org-bulk" (ngSubmit)="saveBulk(b)">
        <h2 id="org-bulk">Set the {{ b.what }} for {{ b.ids.length }} {{ b.ids.length === 1 ? 'person' : 'people' }}</h2>
        @if (formError()) { <p class="error" role="alert">{{ formError() }}</p> }
        @if (b.skipped.length) { <p>{{ b.skipped.join(', ') }} won't change: their {{ b.what }} comes from their user account.</p> }
        @if (b.ids.length) {
          <div class="form">
            @if (b.what === 'team') { <label class="wide">Team<select name="value" appFocus [(ngModel)]="b.value"><option value="">No team</option>@for (x of data()?.teams; track x) { <option [value]="x">{{ x }}</option> }</select></label> }
            @else { <label class="wide">Manager (leave empty for none)<input name="value" appFocus list="org-bulk-people" maxlength="120" [(ngModel)]="b.value"></label> }
          </div>
          <datalist id="org-bulk-people">@for (x of data()?.people; track x) { <option [value]="x"></option> }</datalist>
        }
        <div class="actions">@if (b.ids.length) { <button type="submit" class="btn main" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save' }}</button> }<button type="button" class="btn" (click)="bulk.set(null)">{{ b.ids.length ? 'Cancel' : 'Close' }}</button></div>
      </form>
    </div>
  }
  @if (deleting(); as x) {
    <div class="back" (mousedown)="$event.target === $event.currentTarget ? deleting.set(null) : null" (keydown.escape)="deleting.set(null)">
      <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="org-delete">
        <h2 id="org-delete">Delete {{ x.name }}?</h2>
        @if (formError()) { <p class="error" role="alert">{{ formError() }}</p> }
        <p style="margin: 0">This removes the employee record and can't be undone. @if (x.account) { Their user account and work stay. }</p>
        <div class="actions"><button type="button" class="btn danger" [disabled]="busy()" (click)="remove(x)">{{ busy() ? 'Deleting…' : 'Delete employee' }}</button><button type="button" class="btn" appFocus (click)="deleting.set(null)">Cancel</button></div>
      </div>
    </div>
  }
  <app-invite-dialog [(visible)]="inviteOpen" [prefill]="invitePrefill" (created)="invitations.refresh()" />
  <app-bulk-invite-dialog [(visible)]="bulkInviteOpen" [fromRows]="bulkInviteRows" (created)="invitations.refresh(); picked.set([])" />`
})
export class EmployeesComponent extends OrganizationPage<EmployeesOverview, Form> implements OnInit {
  readonly auth = inject(AuthService);
  readonly invitations = inject(InvitationsService);
  private roles = inject(RolesService);
  private api = inject(EmployeesService);
  readonly pct = loadPct;
  readonly level = loadLevel;

  query = signal('');
  department = signal('');
  team = signal('');
  show = signal<'' | 'full' | 'contractor' | 'noaccount' | 'noteam' | 'late'>('');
  deleting = signal<EmployeeRow | null>(null);
  picked = signal<string[]>([]);
  bulk = signal<Bulk | null>(null);

  inviteOpen = false;
  invitePrefill: (Partial<InviteInput> & { roleNames?: string[] }) | null = null;
  bulkInviteOpen = false;
  bulkInviteRows: InviteInput[] | null = null;

  private all = computed(() => this.data()?.employees ?? []);
  contractors = computed(() => this.all().filter(e => e.employmentType === 'Contractor').length);
  noAccount = computed(() => this.all().filter(e => e.account !== 'active').length);
  late = computed(() => this.all().reduce((n, e) => n + e.work.late, 0));
  departments = computed(() => distinct(this.all().map(e => e.department)));
  teams = computed(() => distinct(this.all().map(e => e.team)));
  titles = computed(() => distinct([...this.all().map(e => e.role), ...(this.canInvite() ? this.roles.roles().map(r => r.name) : [])]));
  rows = computed(() => this.all().filter(e => has(this.query(), e.name, e.email, e.role, e.manager) && (!this.department() || e.department === this.department()) && (!this.team() || e.team === this.team())
    && this.shown(e)));
  /** Inviting creates accounts, so it's for whoever is acting as an administrator (the server checks too). */
  canInvite = computed(() => !!this.auth.user()?.isAdmin);
  canPick = computed(() => this.canInvite() || this.auth.can('Employees', 'edit'));
  showLoad = computed(() => this.auth.can('Capacity', 'view'));
  allPicked = computed(() => this.rows().length > 0 && this.rows().every(e => this.picked().includes(e.id)));
  private invited = computed(() => new Set(this.invitations.invitations().filter(i => i.status === 'Pending').map(i => i.email.toLowerCase())));

  protected async fetch() {
    const d = await this.api.overview();
    // A filter nobody matches any more would hide everyone while its select shows nothing.
    if (!d.employees.some(e => e.department === this.department())) this.department.set('');
    if (!d.employees.some(e => e.team === this.team())) this.team.set('');
    this.picked.update(p => p.filter(id => d.employees.some(e => e.id === id)));
    return d;
  }
  ngOnInit() {
    this.load();
    if (this.canInvite()) { this.invitations.refresh(); this.roles.refreshRoles(); }
  }

  private shown(e: EmployeeRow) {
    switch (this.show()) {
      case 'full': return e.employmentType === 'Full-Time';
      case 'contractor': return e.employmentType === 'Contractor';
      case 'noaccount': return e.account !== 'active';
      case 'noteam': return !e.team;
      case 'late': return e.work.late > 0;
      default: return true;
    }
  }
  state(e: EmployeeRow) { return e.account ?? (e.email && this.invited().has(e.email.toLowerCase()) ? 'invited' : null); }
  andList(l: string[]) { return l.length > 1 ? l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1] : l.join(); }
  withCurrent(list: string[] | undefined, current: string) { return distinct([...(list ?? []), current]); }

  // ---- select several; whoever is selected stays selected while filters change ----
  pick(id: string) { this.picked.update(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]); }
  pickAll() { this.picked.set(this.allPicked() ? [] : this.rows().map(e => e.id)); }

  openBulk(what: Bulk['what']) {
    this.openForm(null);
    const who = this.all().filter(e => this.picked().includes(e.id));
    this.bulk.set({ what, value: '', ids: who.filter(e => !e.fromAccount.includes(what)).map(e => e.id), skipped: who.filter(e => e.fromAccount.includes(what)).map(e => e.name) });
  }
  async saveBulk(b: Bulk) {
    const n = b.ids.length === 1 ? '1 person' : b.ids.length + ' people';
    if (await this.run(() => b.what === 'team' ? this.api.setTeam(b.ids, b.value) : this.api.setManager(b.ids, b.value.trim()), `Set the ${b.what} for ${n}.`)) { this.bulk.set(null); this.picked.set([]); }
  }

  // ---- invitations ----
  private toInvite(e: EmployeeRow): InviteInput & { roleNames: string[] } {
    const [first, ...rest] = e.name.trim().split(/\s+/);
    const role = this.roles.roles().find(r => r.status !== 'Inactive' && r.name.toLowerCase() === e.role?.toLowerCase());
    return { email: e.email!, firstName: first || null, lastName: rest.join(' ') || null, team: e.team, department: e.department, engineerId: e.id, roleNames: role ? [role.name] : [] };
  }
  invite(e: EmployeeRow) { this.message.set(null); this.invitePrefill = this.toInvite(e); this.inviteOpen = true; }
  invitePicked() {
    const who = this.all().filter(e => this.picked().includes(e.id)), ok = who.filter(e => e.email && !this.state(e)), skipped = who.length - ok.length;
    this.message.set(!ok.length ? 'Everyone selected already has an account or an invitation, or has no email.'
      : skipped ? `${skipped} left out: already has an account or an invitation, or has no email.` : null);
    if (ok.length) { this.bulkInviteRows = ok.map(e => this.toInvite(e)); this.bulkInviteOpen = true; }
  }

  // ---- one employee ----
  edit(e: EmployeeRow | null, from?: AccountOnly) {
    this.openForm({ id: e?.id ?? null, oldName: e?.name ?? '', name: e?.name ?? from?.name ?? '', email: e?.email ?? from?.email ?? '', role: e?.role ?? '', employmentType: e?.employmentType || 'Full-Time',
      department: e?.department ?? from?.department ?? '', team: e?.team ?? from?.team ?? '', manager: e?.manager ?? '',
      locked: e?.fromAccount ?? [...(from?.department ? ['department'] : []), ...(from?.team ? ['team'] : [])] });
  }
  askDelete(e: EmployeeRow) { this.openForm(null); this.deleting.set(e); }

  async save(f: Form) {
    const name = f.name.trim();
    if (!name) { this.formError.set('Give the employee a name.'); return; }
    if (await this.run(() => this.api.save(f.id, { name, email: f.email.trim(), role: f.role.trim(), employmentType: f.employmentType, department: f.department, squad: f.team,
      manager: f.manager.trim() ? { name: f.manager.trim() } : null }), `Saved ${name}.`)) this.form.set(null);
  }
  async remove(e: EmployeeRow) { if (await this.run(() => this.api.remove(e.id), `Deleted ${e.name}.`)) this.deleting.set(null); }
}
