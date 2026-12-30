import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FocusDirective } from '../../company/focus.directive';
import { hours } from '../../my-work/my-work-format';
import { OrganizationPage } from '../../organization/organization-page';
import { WorkActivitiesService, WorkActivity, byCategory } from '../../timesheets/work-activities.service';
import { AdminAccessService } from '../admin-access.service';

interface Form { id: string | null; oldName: string; name: string; category: string; description: string; }

/** Administration → Timesheet Activities: the list projects choose from (Coding, Bug fixing…), by category. */
@Component({
  selector: 'app-work-activities',
  standalone: true,
  imports: [FormsModule, FocusDirective],
  styleUrls: ['../../company/company.scss', '../../organization/organization.scss'],
  template: `
  <div class="head">
    <h1>Timesheet Activities</h1>
    @if (access.canEdit()) { <button type="button" class="btn main push" (click)="edit(null, '')"><i class="pi pi-plus text-[11px]"></i> Add activity</button> }
  </div>
  <p class="muted" style="margin: -8px 0 16px">What time on a project can be logged as. Choose the ones a project uses on its form, in the last step; its team must then pick one for every time entry.</p>
  @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
  @if (message()) { <p class="okmsg" role="status">{{ message() }}</p> }
  @if (data()) {
    @for (g of groups(); track g.category) {
      <section class="card">
        <header><h2>{{ g.category }}</h2>@if (access.canEdit()) { <button type="button" class="link push" (click)="edit(null, g.category)">Add to {{ g.category }}</button> }</header>
        <div class="scroll"><table>
          <thead><tr><th>Activity</th><th class="num" style="width: 110px">Projects</th><th class="num" style="width: 110px">Logged</th><th style="width: 190px"></th></tr></thead>
          <tbody>
          @for (a of g.items; track a.id) {
            <tr>
              <td><span class="title">{{ a.name }}</span> @if (!a.active) { <span class="tag">Archived</span> }@if (a.description) { <div class="small muted">{{ a.description }}</div> }</td>
              <td class="num">{{ a.projects }}</td><td class="num">{{ hours(a.loggedHours) }}</td>
              <td class="nowrap num">
                @if (access.canEdit()) {
                  <button type="button" class="icon" [attr.aria-label]="'Change ' + a.name" title="Change" (click)="edit(a, a.category)"><i class="pi pi-pencil"></i></button>
                  @if (a.used || !a.active) { <button type="button" class="btn" [disabled]="busy()" (click)="toggle(a)" [title]="a.active ? 'Not offered to more projects. Projects using it keep it.' : ''">{{ a.active ? 'Archive' : 'Restore' }}</button> }
                  @if (!a.used) { <button type="button" class="icon" [attr.aria-label]="'Delete ' + a.name" title="Delete" [disabled]="busy()" (click)="remove(a)"><i class="pi pi-trash"></i></button> }
                }
              </td>
            </tr>
          }
          </tbody>
        </table></div>
      </section>
    } @empty { <p class="empty">No activities yet.</p> }
  } @else if (!error()) { <p class="empty">Loading…</p> }

  @if (form(); as f) {
    <div class="back" (mousedown)="$event.target === $event.currentTarget ? form.set(null) : null" (keydown.escape)="form.set(null)">
      <form class="dialog" role="dialog" aria-modal="true" aria-labelledby="act-form" (ngSubmit)="save(f)">
        <h2 id="act-form">{{ f.id ? 'Change ' + f.oldName : 'Add activity' }}</h2>
        @if (formError()) { <p class="error" role="alert">{{ formError() }}</p> }
        <div class="form">
          <label>Name<input name="name" appFocus required maxlength="80" placeholder="For example Data migration" [(ngModel)]="f.name"></label>
          <label>Category<input name="category" list="act-categories" required maxlength="60" placeholder="Choose or type a new one" [(ngModel)]="f.category"></label>
          <label class="wide">Description (optional)<input name="description" maxlength="500" [(ngModel)]="f.description"></label>
        </div>
        <datalist id="act-categories">@for (g of groups(); track g.category) { <option [value]="g.category"></option> }</datalist>
        @if (f.id) { <p class="small muted" style="margin: 12px 0 0">A new name also shows on time already logged. Submitted and approved timesheets keep the old one.</p> }
        <div class="actions"><button type="submit" class="btn main" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save' }}</button><button type="button" class="btn" (click)="form.set(null)">Cancel</button></div>
      </form>
    </div>
  }`
})
export class WorkActivitiesComponent extends OrganizationPage<WorkActivity[], Form> implements OnInit {
  readonly access = inject(AdminAccessService);
  private api = inject(WorkActivitiesService);
  readonly hours = hours;
  groups = computed(() => byCategory(this.data() ?? []));

  protected fetch() { return this.api.list(); }
  ngOnInit() { this.access.refresh(); this.load(); }

  edit(a: WorkActivity | null, category: string) {
    this.openForm({ id: a?.id ?? null, oldName: a?.name ?? '', name: a?.name ?? '', category, description: a?.description ?? '' });
  }
  async save(f: Form) {
    const a = { name: f.name.trim(), category: f.category.trim(), description: f.description.trim() };
    if (!a.name || !a.category) { this.formError.set('Give the activity a name and a category.'); return; }
    if (await this.run(async () => { await (f.id ? this.api.update(f.id, a) : this.api.create(a)); this.api.stale(); }, `Saved ${a.name}.`)) this.form.set(null);
  }
  async toggle(a: WorkActivity) { await this.act(() => this.api.update(a.id, { active: !a.active }), a.active ? `Archived ${a.name}.` : `Restored ${a.name}.`); }
  async remove(a: WorkActivity) { await this.act(() => this.api.remove(a.id), `Deleted ${a.name}.`); }

  private async act(action: () => Promise<unknown>, done: string) {
    this.message.set(null);
    this.error.set(null);
    if (!await this.run(action, done)) this.error.set(this.formError());
  }
}
