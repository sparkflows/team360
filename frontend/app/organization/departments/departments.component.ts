import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../auth/auth.service';
import { FocusDirective } from '../../company/focus.directive';
import { MoreListComponent } from '../more-list.component';
import { OrganizationPage, distinct, has } from '../organization-page';
import { DepartmentRow, DepartmentsOverview, DepartmentsService } from './departments.service';

interface Form { id: string | null; oldName: string; name: string; code: string; category: string; description: string; leadName: string; leadTitle: string; }

/** Every department with its head, people, teams and open work. People join one through their user or employee record. */
@Component({
  selector: 'app-departments',
  standalone: true,
  imports: [FormsModule, RouterLink, FocusDirective, MoreListComponent],
  styleUrls: ['../../company/company.scss', '../organization.scss'],
  template: `
  <div class="head">
    <h1>Departments</h1>
    @if (auth.can('Departments', 'create')) { <button type="button" class="btn main push" (click)="edit(null)"><i class="pi pi-plus text-[11px]"></i> Add department</button> }
  </div>
  @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
  @if (message()) { <p class="okmsg" role="status">{{ message() }}</p> }
  @if (data(); as d) {
    <div class="tiles">
      <div class="tile"><b>{{ d.departments.length }}</b><span>{{ d.departments.length === 1 ? 'Department' : 'Departments' }}</span></div>
      <div class="tile"><b>{{ d.peopleInDepartments }}</b><span>People in departments</span></div>
      <div class="tile"><b>{{ d.withoutDepartment.length }}</b><span>People without a department</span></div>
      <div class="tile" [class.bad]="late()"><b>{{ late() }}</b><span>Late work items</span></div>
    </div>
    <section class="card">
      <div class="filters">
        <input type="search" placeholder="Search department, head, person or team" aria-label="Search" [ngModel]="query()" (ngModelChange)="query.set($event)">
        <select aria-label="Category" [ngModel]="category()" (ngModelChange)="category.set($event)"><option value="">All categories</option>@for (c of categories(); track c) { <option [value]="c">{{ c }}</option> }</select>
        <select aria-label="Show" [ngModel]="show()" (ngModelChange)="show.set($event)"><option value="">All departments</option><option value="late">With late work</option><option value="blocked">With blocked work</option><option value="empty">With no people</option></select>
      </div>
      @if (rows().length) {
        <div class="scroll"><table>
          <thead><tr><th>Department</th><th>Category</th><th>People</th><th>Teams</th><th class="num">Open</th><th class="num">Late</th><th class="num">Blocked</th><th></th></tr></thead>
          <tbody>
          @for (x of rows(); track x.id) {
            <tr>
              <td style="min-width: 200px; max-width: 360px"><span class="title">{{ x.name }}</span> @if (x.code) { <span class="tag">{{ x.code }}</span> }
                <div class="small muted">{{ x.leadName ? 'Head: ' + x.leadName + (x.leadTitle ? ', ' + x.leadTitle : '') : 'No head' }}</div>
                @if (x.description) { <div class="small muted clamp" [title]="x.description">{{ x.description }}</div> }</td>
              <td>{{ x.category }}</td>
              <td><app-more-list [items]="x.people" none="Nobody yet" /></td>
              <td><app-more-list [items]="x.teams" /></td>
              <td class="num">{{ x.work.open }}</td><td class="num" [class.late]="x.work.late">{{ x.work.late }}</td><td class="num" [class.late]="x.work.blocked">{{ x.work.blocked }}</td>
              <td class="nowrap num">
                @if (auth.can('Departments', 'edit')) { <button type="button" class="icon" [attr.aria-label]="'Change ' + x.name" title="Change" (click)="edit(x)"><i class="pi pi-pencil"></i></button> }
                @if (auth.can('Departments', 'delete')) { <button type="button" class="icon" [attr.aria-label]="'Delete ' + x.name" title="Delete" (click)="askDelete(x)"><i class="pi pi-trash"></i></button> }
              </td>
            </tr>
          }
          </tbody>
        </table></div>
      } @else { <p class="empty">{{ d.departments.length ? 'No department matches.' : 'No departments yet.' }}</p> }
    </section>
    @if (d.withoutDepartment.length) {
      <section class="card">
        <header><h2>People without a department</h2>@if (auth.can('Administration', 'edit')) { <a class="link push" routerLink="/administration/users">Set departments under Users</a> }</header>
        <p class="body">{{ d.withoutDepartment.join(', ') }}</p>
      </section>
    }
  } @else if (!error()) { <p class="empty">Loading…</p> }

  @if (form(); as f) {
    <div class="back" (mousedown)="$event.target === $event.currentTarget ? form.set(null) : null" (keydown.escape)="form.set(null)">
      <form class="dialog" role="dialog" aria-modal="true" aria-labelledby="org-form" (ngSubmit)="save(f)">
        <h2 id="org-form">{{ f.id ? 'Change ' + f.oldName : 'Add department' }}</h2>
        @if (formError()) { <p class="error" role="alert">{{ formError() }}</p> }
        <div class="form">
          <label class="wide">Name<input name="name" appFocus required maxlength="120" [(ngModel)]="f.name"></label>
          <label>Short code (optional)<input name="code" maxlength="30" placeholder="For example ENG" [(ngModel)]="f.code"></label>
          <label>Category (optional)<input name="category" list="org-categories" maxlength="120" [(ngModel)]="f.category"></label>
          <label>Head<input name="leadName" list="org-people" maxlength="120" [(ngModel)]="f.leadName"></label>
          <label>Head's title<input name="leadTitle" maxlength="120" placeholder="For example VP Engineering" [(ngModel)]="f.leadTitle"></label>
          <label class="wide">Description<textarea name="description" rows="2" maxlength="2000" [(ngModel)]="f.description"></textarea></label>
        </div>
        <datalist id="org-people">@for (p of data()?.people; track p) { <option [value]="p"></option> }</datalist>
        <datalist id="org-categories">@for (c of categories(); track c) { <option [value]="c"></option> }</datalist>
        @if (f.id) { <p class="small muted" style="margin: 12px 0 0">If you change the name, its people and teams move with it.</p> }
        <div class="actions"><button type="submit" class="btn main" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save' }}</button><button type="button" class="btn" (click)="form.set(null)">Cancel</button></div>
      </form>
    </div>
  }
  @if (deleting(); as x) {
    <div class="back" (mousedown)="$event.target === $event.currentTarget ? deleting.set(null) : null" (keydown.escape)="deleting.set(null)">
      <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="org-delete">
        <h2 id="org-delete">Delete {{ x.name }}?</h2>
        @if (formError()) { <p class="error" role="alert">{{ formError() }}</p> }
        <p style="margin: 0">This can't be undone.
          @if (x.people.length) { {{ x.people.length === 1 ? '1 person is' : x.people.length + ' people are' }} in it and keep the old department name until you change it. }
          @if (x.teams.length) { So do these teams: {{ x.teams.join(', ') }}. }</p>
        <div class="actions"><button type="button" class="btn danger" [disabled]="busy()" (click)="remove(x)">{{ busy() ? 'Deleting…' : 'Delete department' }}</button><button type="button" class="btn" appFocus (click)="deleting.set(null)">Cancel</button></div>
      </div>
    </div>
  }`
})
export class DepartmentsComponent extends OrganizationPage<DepartmentsOverview, Form> implements OnInit {
  readonly auth = inject(AuthService);
  private api = inject(DepartmentsService);

  query = signal('');
  category = signal('');
  show = signal<'' | 'late' | 'blocked' | 'empty'>('');
  deleting = signal<DepartmentRow | null>(null);

  late = computed(() => (this.data()?.departments ?? []).reduce((n, d) => n + d.work.late, 0));
  categories = computed(() => distinct((this.data()?.departments ?? []).map(d => d.category)));
  rows = computed(() => (this.data()?.departments ?? []).filter(d => has(this.query(), d.name, d.code, d.leadName, ...d.people, ...d.teams) && (!this.category() || d.category === this.category())
    && (!this.show() || (this.show() === 'late' ? d.work.late > 0 : this.show() === 'blocked' ? d.work.blocked > 0 : !d.people.length))));

  protected async fetch() {
    const d = await this.api.overview();
    // A filter whose last department is gone would hide everything while its select shows nothing.
    if (!d.departments.some(x => x.category === this.category())) this.category.set('');
    return d;
  }
  ngOnInit() { this.load(); }

  edit(d: DepartmentRow | null) {
    this.openForm({ id: d?.id ?? null, oldName: d?.name ?? '', name: d?.name ?? '', code: d?.code ?? '', category: d?.category ?? '', description: d?.description ?? '', leadName: d?.leadName ?? '', leadTitle: d?.leadTitle ?? '' });
  }
  askDelete(d: DepartmentRow) { this.openForm(null); this.deleting.set(d); }

  async save(f: Form) {
    const name = f.name.trim(), lead = f.leadName.trim();
    if (!name) { this.formError.set('Give the department a name.'); return; }
    if (await this.run(() => this.api.save(f.id, { name, code: f.code.trim(), category: f.category.trim(), description: f.description.trim(),
      lead: { name: lead, title: lead ? f.leadTitle.trim() : '' } }), `Saved ${name}.`)) this.form.set(null);
  }
  async remove(d: DepartmentRow) { if (await this.run(() => this.api.remove(d.id), `Deleted ${d.name}.`)) this.deleting.set(null); }
}
