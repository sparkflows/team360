import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../auth/auth.service';
import { FocusDirective } from '../../company/focus.directive';
import { MoreListComponent } from '../more-list.component';
import { OrganizationPage, has } from '../organization-page';
import { CompaniesOverview, CompaniesService, CompanyRow } from './companies.service';

interface Form { id: string | null; oldName: string; name: string; type: string; description: string; headName: string; headTitle: string; jurisdiction: string; taxNexus: string; currency: string; compliance: string; }

/** Every company with its projects, teams and open work. A project belongs to the company chosen on the project; a team to the one named on the team. */
@Component({
  selector: 'app-companies',
  standalone: true,
  imports: [FormsModule, RouterLink, FocusDirective, MoreListComponent],
  styleUrls: ['../../company/company.scss', '../organization.scss'],
  template: `
  <div class="head">
    <h1>Companies</h1>
    @if (auth.can('Companies', 'create')) { <button type="button" class="btn main push" (click)="edit(null)"><i class="pi pi-plus text-[11px]"></i> Add company</button> }
  </div>
  @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
  @if (message()) { <p class="okmsg" role="status">{{ message() }}</p> }
  @if (data(); as d) {
    <div class="tiles">
      <div class="tile"><b>{{ d.companies.length }}</b><span>{{ d.companies.length === 1 ? 'Company' : 'Companies' }}</span></div>
      <div class="tile"><b>{{ totals().projects }}</b><span>Projects</span></div>
      <div class="tile"><b>{{ totals().open }}</b><span>Open work items</span></div>
      <div class="tile" [class.bad]="totals().late"><b>{{ totals().late }}</b><span>Late work items</span></div>
    </div>
    <section class="card">
      <div class="filters">
        <input type="search" placeholder="Search company, project or team" aria-label="Search" [ngModel]="query()" (ngModelChange)="query.set($event)">
        <select aria-label="Show" [ngModel]="show()" (ngModelChange)="show.set($event)"><option value="">All companies</option><option value="late">With late work</option><option value="blocked">With blocked work</option><option value="empty">With no projects</option></select>
      </div>
      @if (rows().length) {
        <div class="scroll"><table>
          <thead><tr><th>Company</th><th>Details</th><th>Projects</th><th>Teams</th><th class="num">Open</th><th class="num">Late</th><th class="num">Blocked</th><th></th></tr></thead>
          <tbody>
          @for (x of rows(); track x.id) {
            <tr>
              <td style="min-width: 200px; max-width: 360px"><span class="title">{{ x.name }}</span> @if (x.type) { <span class="tag">{{ x.type }}</span> }
                <div class="small muted">{{ x.headName ? 'Head: ' + x.headName + (x.headTitle ? ', ' + x.headTitle : '') : 'No head' }}</div>
                @if (x.description) { <div class="small muted clamp" [title]="x.description">{{ x.description }}</div> }</td>
              <td class="small">
                @if (x.jurisdiction) { <div>Registered in {{ x.jurisdiction }}</div> } @if (x.taxNexus) { <div>Tax: {{ x.taxNexus }}</div> }
                @if (x.currency) { <div>Currency: {{ x.currency }}</div> } @if (x.compliance) { <div>Compliance: {{ x.compliance }}</div> }</td>
              <td>@for (p of x.projects; track p.id) { <div>@if (auth.canView('/projects')) { <a class="link" [routerLink]="['/projects', p.code || p.id]">{{ p.name }}</a> } @else { {{ p.name }} }</div> } @empty { <span class="muted">None</span> }</td>
              <td><app-more-list [items]="x.teams" /></td>
              <td class="num">{{ x.work.open }}</td><td class="num" [class.late]="x.work.late">{{ x.work.late }}</td><td class="num" [class.late]="x.work.blocked">{{ x.work.blocked }}</td>
              <td class="nowrap num">
                @if (auth.can('Companies', 'edit')) { <button type="button" class="icon" [attr.aria-label]="'Change ' + x.name" title="Change" (click)="edit(x)"><i class="pi pi-pencil"></i></button> }
                @if (auth.can('Companies', 'delete')) { <button type="button" class="icon" [attr.aria-label]="'Delete ' + x.name" title="Delete" (click)="askDelete(x)"><i class="pi pi-trash"></i></button> }
              </td>
            </tr>
          }
          </tbody>
        </table></div>
      } @else { <p class="empty">{{ d.companies.length ? 'No company matches.' : 'No companies yet.' }}</p> }
    </section>
  } @else if (!error()) { <p class="empty">Loading…</p> }

  @if (form(); as f) {
    <div class="back" (mousedown)="$event.target === $event.currentTarget ? form.set(null) : null" (keydown.escape)="form.set(null)">
      <form class="dialog" role="dialog" aria-modal="true" aria-labelledby="org-form" (ngSubmit)="save(f)">
        <h2 id="org-form">{{ f.id ? 'Change ' + f.oldName : 'Add company' }}</h2>
        @if (formError()) { <p class="error" role="alert">{{ formError() }}</p> }
        <div class="form">
          <label class="wide">Name<input name="name" appFocus required maxlength="120" [(ngModel)]="f.name"></label>
          <label class="wide">Type<input name="type" maxlength="120" placeholder="For example Subsidiary" [(ngModel)]="f.type"></label>
          <label class="wide">Description<textarea name="description" rows="2" maxlength="2000" [(ngModel)]="f.description"></textarea></label>
          <label>Head<input name="headName" list="org-people" maxlength="120" [(ngModel)]="f.headName"></label>
          <label>Head's title<input name="headTitle" maxlength="120" placeholder="For example Managing Director" [(ngModel)]="f.headTitle"></label>
          <label>Registered in<input name="jurisdiction" maxlength="120" placeholder="For example Delaware, US" [(ngModel)]="f.jurisdiction"></label>
          <label>Tax registration<input name="taxNexus" maxlength="120" [(ngModel)]="f.taxNexus"></label>
          <label>Currency<input name="currency" maxlength="30" placeholder="For example USD" [(ngModel)]="f.currency"></label>
          <label>Compliance<input name="compliance" maxlength="120" placeholder="For example SOC 2 Type II" [(ngModel)]="f.compliance"></label>
        </div>
        <datalist id="org-people">@for (p of data()?.people; track p) { <option [value]="p"></option> }</datalist>
        @if (f.id) { <p class="small muted" style="margin: 12px 0 0">If you change the name, its projects and teams show the new one.</p> }
        <div class="actions"><button type="submit" class="btn main" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save' }}</button><button type="button" class="btn" (click)="form.set(null)">Cancel</button></div>
      </form>
    </div>
  }
  @if (deleting(); as x) {
    <div class="back" (mousedown)="$event.target === $event.currentTarget ? deleting.set(null) : null" (keydown.escape)="deleting.set(null)">
      <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="org-delete">
        <h2 id="org-delete">Delete {{ x.name }}?</h2>
        @if (formError()) { <p class="error" role="alert">{{ formError() }}</p> }
        <p style="margin: 0">@if (x.projects.length) { It still has {{ x.projects.length === 1 ? 'a project' : x.projects.length + ' projects' }}: {{ projectNames(x) }}. Move {{ x.projects.length === 1 ? 'it' : 'them' }} to another company or delete {{ x.projects.length === 1 ? 'it' : 'them' }} first. }
          @else { This can't be undone. @if (x.teams.length) { These teams keep the old company name until you change them: {{ x.teams.join(', ') }}. } }</p>
        <div class="actions">@if (!x.projects.length) { <button type="button" class="btn danger" [disabled]="busy()" (click)="remove(x)">{{ busy() ? 'Deleting…' : 'Delete company' }}</button> }<button type="button" class="btn" appFocus (click)="deleting.set(null)">Cancel</button></div>
      </div>
    </div>
  }`
})
export class CompaniesComponent extends OrganizationPage<CompaniesOverview, Form> implements OnInit {
  readonly auth = inject(AuthService);
  private api = inject(CompaniesService);

  query = signal('');
  show = signal<'' | 'late' | 'blocked' | 'empty'>('');
  deleting = signal<CompanyRow | null>(null);

  totals = computed(() => (this.data()?.companies ?? []).reduce((t, c) => ({ projects: t.projects + c.projects.length, open: t.open + c.work.open, late: t.late + c.work.late }), { projects: 0, open: 0, late: 0 }));
  rows = computed(() => (this.data()?.companies ?? []).filter(c => has(this.query(), c.name, c.type, c.headName, ...c.teams, ...c.projects.map(p => p.name))
    && (!this.show() || (this.show() === 'late' ? c.work.late > 0 : this.show() === 'blocked' ? c.work.blocked > 0 : !c.projects.length))));

  protected fetch() { return this.api.overview(); }
  ngOnInit() { this.load(); }
  projectNames(c: CompanyRow) { return c.projects.map(p => p.name).join(', '); }

  edit(c: CompanyRow | null) {
    this.openForm({ id: c?.id ?? null, oldName: c?.name ?? '', name: c?.name ?? '', type: c?.type ?? '', description: c?.description ?? '', headName: c?.headName ?? '', headTitle: c?.headTitle ?? '',
      jurisdiction: c?.jurisdiction ?? '', taxNexus: c?.taxNexus ?? '', currency: c?.currency ?? '', compliance: c?.compliance ?? '' });
  }
  askDelete(c: CompanyRow) { this.openForm(null); this.deleting.set(c); }

  async save(f: Form) {
    const name = f.name.trim(), head = f.headName.trim();
    if (!name) { this.formError.set('Give the company a name.'); return; }
    if (await this.run(() => this.api.save(f.id, { name, type: f.type.trim(), description: f.description.trim(),
      personnel: { unitHead: { name: head, title: head ? f.headTitle.trim() : '' } },
      meta: { jurisdiction: f.jurisdiction.trim(), taxNexus: f.taxNexus.trim(), primaryCurrency: f.currency.trim(), auditStatus: f.compliance.trim() } }), `Saved ${name}.`)) this.form.set(null);
  }
  async remove(c: CompanyRow) { if (await this.run(() => this.api.remove(c.id), `Deleted ${c.name}.`)) this.deleting.set(null); }
}
