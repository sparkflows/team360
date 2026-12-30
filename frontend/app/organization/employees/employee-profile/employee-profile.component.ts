import { Component, OnDestroy, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../../../auth/auth.service';
import { errorText } from '../../../company/company.service';
import { loadLevel, loadPct } from '../../../projects/project-utils';
import { LEVELS } from '../../skills/skills.service';
import { EmployeeProfile, EmployeesService } from '../employees.service';

/** One employee: where they sit, what they're working on, how booked they are and their skills. */
@Component({
  selector: 'app-employee-profile',
  standalone: true,
  imports: [DatePipe, DecimalPipe, RouterLink],
  styleUrls: ['../../../company/company.scss', '../../organization.scss'],
  styles: `
    dl { display: grid; grid-template-columns: max-content 1fr; gap: 8px 16px; margin: 0; padding: 14px 16px; } dt { color: #64748b; } dd { margin: 0; overflow-wrap: anywhere; }
    .cols { display: grid; grid-template-columns: minmax(280px, 1fr) 2fr; gap: 16px; align-items: start; }
    .bar { height: 6px; min-width: 90px; border-radius: 3px; background: #e2e8f0; overflow: hidden; } .bar div { height: 100%; background: #4f46e5; } .bar .amber { background: #f59e0b; } .bar .red { background: #dc2626; }
    @media (max-width: 1000px) { .cols { grid-template-columns: 1fr; } }`,
  template: `
  <p style="margin: 0 0 8px"><a class="link" routerLink="/employees">All employees</a></p>
  @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
  @if (data(); as d) {
    @let e = d.employee;
    <div class="head"><h1>{{ e.name }}</h1> @if (e.role) { <span class="sub">{{ e.role }}</span> } @if (e.employmentType === 'Contractor') { <span class="tag">Contractor</span> }</div>
    <div class="cols">
      <div>
        <section class="card"><header><h2>Details</h2></header>
          <dl>
            <dt>Email</dt><dd>{{ e.email || 'None' }}</dd>
            <dt>Department</dt><dd>{{ e.department || 'None' }}</dd>
            <dt>Team</dt><dd>{{ e.team || 'None' }}</dd>
            <dt>Manager</dt><dd>@if (d.managerId) { <a class="link" [routerLink]="['/employees', d.managerId]">{{ e.manager }}</a> } @else { {{ e.manager || 'None' }} }</dd>
            <dt>Manages</dt><dd>@for (r of d.reports; track r.id) { <div><a class="link" [routerLink]="['/employees', r.id]">{{ r.name }}</a></div> } @empty { Nobody }</dd>
            <dt>Employment</dt><dd>{{ e.employmentType === 'Full-Time' ? 'Full-time' : e.employmentType || 'Not set' }}</dd>
            <dt>Can sign in</dt><dd>{{ e.account === 'active' ? 'Yes' : e.account ? 'No, the account is inactive' : 'No account' }}</dd>
          </dl></section>
        @if (d.skills; as skills) {
          <section class="card"><header><h2>Skills</h2>@if (auth.canView('/skills-matrix')) { <a class="link push" routerLink="/skills-matrix">Skills matrix</a> }</header>
            @if (skills.length) { <table><tbody>@for (s of skills; track s.name) { <tr><td>{{ s.name }}</td><td class="num">{{ level(s.level) }}</td></tr> }</tbody></table> } @else { <p class="empty">No skills rated yet.</p> }</section>
        }
      </div>
      <div>
        <section class="card">
          <header><h2>Open work</h2><span class="muted">{{ e.work.open }} open, {{ e.work.late }} late, {{ e.work.blocked }} blocked</span></header>
          @if (d.tasks; as tasks) {
            @if (tasks.length) {
              <div class="scroll"><table><thead><tr><th>Work item</th><th>Project</th><th>Status</th><th>Priority</th><th>Due</th></tr></thead>
                <tbody>@for (t of tasks; track t.id) { <tr><td><a class="title" [routerLink]="['/work-items/item', t.code || t.id]">{{ t.title }}</a> <span class="small muted">{{ t.code }}</span></td><td>{{ t.projectName }}</td><td class="nowrap">{{ t.status }}</td><td>{{ t.priority }}</td>
                  <td class="nowrap" [class.late]="t.late">{{ t.dueDate ? (t.dueDate | date:'d MMM y') : '' }}{{ t.late ? ' (late)' : '' }}</td></tr> }</tbody></table></div>
            } @else { <p class="empty">{{ e.account ? 'No open work items.' : 'Work items can only be assigned to people with a user account.' }}</p> }
          }
        </section>
        @if (d.weeks; as weeks) {
          <section class="card"><header><h2>Booked hours</h2><span class="muted">Planned work against working hours after holidays and leave</span></header>
            <div class="scroll"><table><thead><tr><th>Week of</th><th class="num">Booked</th><th class="num">Working hours</th><th></th><th></th></tr></thead>
              <tbody>@for (w of weeks; track w.start) { @let p = pct(w.booked, w.hours); <tr><td class="nowrap">{{ w.start | date:'d MMM' }}</td><td class="num">{{ w.booked | number:'1.0-1' }}</td><td class="num">{{ w.hours | number:'1.0-1' }}</td>
                <td class="num">{{ p == null ? 'Off' : p + '%' }}</td><td style="width: 40%"><div class="bar"><div [class]="lvl(p)" [style.width.%]="(p ?? 0) > 100 ? 100 : p ?? 0"></div></div></td></tr> }</tbody></table></div></section>
        }
      </div>
    </div>
  } @else if (!error()) { <p class="empty">Loading…</p> }`
})
export class EmployeeProfileComponent implements OnDestroy {
  readonly auth = inject(AuthService);
  private api = inject(EmployeesService);
  data = signal<EmployeeProfile | null>(null);
  error = signal<string | null>(null);
  readonly pct = loadPct;
  readonly lvl = loadLevel;

  private wanted = '';
  private sub = inject(ActivatedRoute).paramMap.subscribe(p => this.load(p.get('id') ?? ''));
  ngOnDestroy() { this.sub.unsubscribe(); }

  level(n: number) { return LEVELS.find(l => l.level === n)?.label ?? String(n); }

  private async load(id: string) {
    this.wanted = id;
    this.data.set(null);
    this.error.set(null);
    try { const d = await this.api.profile(id); if (this.wanted === id) this.data.set(d); }
    catch (e) { if (this.wanted === id) this.error.set(errorText(e, 'Could not load this employee.')); }
  }
}
