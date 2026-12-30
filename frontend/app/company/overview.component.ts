import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { CompanyService, Overview, PlanItem, errorText, every, healthClass } from './company.service';

type Tile = 'late' | 'blocked' | 'projects' | 'jobs' | 'due' | 'done';

/** The boss's page: what needs attention across the company. Each number opens its list; each row opens the details. */
@Component({
  selector: 'app-company-overview',
  standalone: true,
  imports: [DatePipe, RouterLink],
  styleUrl: './company.scss',
  styles: `
    .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 16px; }
    .tile { text-align: left; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px 14px; cursor: pointer; }
    .tile:hover { border-color: #a5b4fc; }
    .tile[aria-pressed=true] { border-color: #4f46e5; box-shadow: 0 0 0 1px #4f46e5; }
    .tile b { display: block; font-size: 26px; line-height: 1.2; font-variant-numeric: tabular-nums; }
    .tile.bad b { color: #b91c1c; }
    .tile span { display: block; font-weight: 600; color: #475569; }
    .tile small { color: #64748b; }`,
  template: `
  <div class="head">
    <h1>Company overview</h1>
    @if (data(); as d) { <span class="sub">Week of {{ d.week | date:'d MMM' }}</span> }
    @if (auth.user()?.emailAvailable) { <button type="button" class="btn push" (click)="email()" [disabled]="sending()"><i class="pi pi-envelope text-[11px]"></i> {{ sending() ? 'Sending…' : 'Email me this' }}</button> }
    <button type="button" class="btn" [class.push]="!auth.user()?.emailAvailable" (click)="load()" [disabled]="loading()"><i class="pi pi-sync text-[11px]" [class.pi-spin]="loading()"></i> Refresh</button>
  </div>
  @if (sentTo()) { <p class="okmsg" role="status">Sent to {{ sentTo() }}.</p> }
  @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
  @if (data(); as d) {
    <div class="tiles">
      @for (t of tiles(); track t.key) {
        <button type="button" class="tile" [class.bad]="t.bad && t.count" [attr.aria-pressed]="open() === t.key" (click)="open.set(t.key)">
          <b>{{ t.count }}</b><span>{{ t.label }}</span><small>{{ t.hint }}</small>
        </button>
      }
    </div>

    <section class="card">
      <header><h2>{{ current().label }}</h2></header>
      <div class="scroll">
      @if (open() === 'projects') {
        <table>
          <thead><tr><th>Project</th><th>Health</th><th>Why</th><th>Next step</th><th>Manager</th></tr></thead>
          <tbody>
          @for (p of d.projects; track p.id) {
            <tr>
              <td><a class="title" routerLink="/company/projects" [queryParams]="{ q: p.code }">{{ p.name }}</a></td>
              <td><span class="tag" [class]="hc(p.tracking.health)">{{ p.tracking.health || 'Not set' }}</span></td>
              <td>{{ p.warnings.join(', ') || 'Marked ' + p.tracking.health }}@if (p.tracking.health === 'Green' && p.misleading) { <div class="small late">Marked Green</div> }</td>
              <td><div class="pre clamp" [title]="p.tracking.nextStep || ''">{{ p.tracking.nextStep }}</div></td>
              <td class="nowrap">{{ p.tracking.managerName }}</td>
            </tr>
          }
          </tbody>
        </table>
      } @else if (open() === 'jobs') {
        <table>
          <thead><tr><th>Job</th><th>How often</th><th>Owner</th><th>Last done</th><th>Late by</th></tr></thead>
          <tbody>
          @for (j of d.missedJobs; track j.job.id) {
            <tr>
              <td><a class="title" routerLink="/company/jobs" [queryParams]="{ q: j.job.title }">{{ j.job.title }}</a></td>
              <td class="nowrap">{{ every(j.job) }}</td>
              <td class="nowrap">{{ j.job.ownerName || 'Nobody' }}</td>
              <td class="nowrap">{{ j.job.lastRunOn ? (j.job.lastRunOn | date:'d MMM y') : 'Never' }}</td>
              <td class="nowrap late">{{ j.daysLate }} {{ j.daysLate === 1 ? 'day' : 'days' }}</td>
            </tr>
          }
          </tbody>
        </table>
      } @else {
        <table>
          <thead><tr><th>Item</th><th>Area</th><th>Who</th><th>Status</th><th>{{ open() === 'done' ? 'Finished' : 'Due' }}</th></tr></thead>
          <tbody>
          @for (i of items(); track i.id) {
            <tr>
              <td>
                @if (auth.canView('/work-items')) { <a class="title" [routerLink]="['/work-items/item', i.code]">{{ i.title }}</a> } @else { <span class="title">{{ i.title }}</span> }
                <div class="small muted">{{ i.projectName }}@if (i.weeksCarried) { · planned {{ i.weeksCarried }} {{ i.weeksCarried === 1 ? 'week' : 'weeks' }} ago }</div>
              </td>
              <td>{{ i.areaName }}</td>
              <td>{{ who(i) }}</td>
              <td class="nowrap">{{ i.status }}</td>
              @if (open() === 'done') { <td class="nowrap">{{ i.completedOn | date:'EEE d MMM' }}</td> }
              @else { <td class="nowrap" [class.late]="i.dueDate && i.dueDate < d.today">{{ i.dueDate ? (i.dueDate | date:'d MMM y') : 'No date' }}</td> }
            </tr>
          }
          </tbody>
        </table>
      }
      </div>
      @if (!current().count) { <p class="empty">{{ current().none }}</p> }
    </section>

    <section class="card">
      <header><h2>By area</h2><a class="link push" routerLink="/company/plan">Open the weekly plan</a></header>
      <div class="scroll"><table>
        <thead><tr><th>Area</th><th>Owner</th><th class="num">Open</th><th class="num">Late</th><th class="num">Blocked</th><th class="num">Finished this week</th></tr></thead>
        <tbody>
        @for (a of d.areas; track a.id) {
          <tr>
            <td><a class="title" routerLink="/company/plan" [queryParams]="{ area: a.id }">{{ a.name }}</a></td><td>{{ a.ownerName || 'No owner' }}</td>
            <td class="num">{{ a.open }}</td><td class="num" [class.late]="a.late">{{ a.late }}</td><td class="num" [class.late]="a.blocked">{{ a.blocked }}</td><td class="num">{{ a.doneThisWeek }}</td>
          </tr>
        }
        </tbody>
      </table></div>
    </section>
  } @else if (loading()) { <p class="empty">Loading…</p> }`
})
export class CompanyOverviewComponent implements OnInit {
  readonly auth = inject(AuthService);
  private api = inject(CompanyService);
  readonly every = every;
  readonly hc = healthClass;

  data = signal<Overview | null>(null);
  loading = signal(false);
  error = signal<string | null>(null);
  open = signal<Tile>('late');
  sending = signal(false);
  sentTo = signal<string | null>(null);

  tiles = computed(() => {
    const d = this.data();
    if (!d) return [];
    const t = (key: Tile, label: string, count: number, bad: boolean, hint: string, none: string) => ({ key, label, count, bad, hint, none });
    return [
      t('late', 'Late', d.late.length, true, 'past the due date', 'Nothing is late.'),
      t('blocked', 'Blocked', d.blocked.length, true, 'waiting on something', 'Nothing is blocked.'),
      t('projects', 'Projects at risk', d.projects.length, true, `of ${d.projectCount} ${d.projectCount === 1 ? 'project' : 'projects'}`, 'No project needs attention.'),
      t('jobs', 'Missed jobs', d.missedJobs.length, true, `of ${d.jobCount} ${d.jobCount === 1 ? 'job' : 'jobs'}`, 'No regular job was missed.'),
      t('due', 'Due this week', d.dueThisWeek.length, false, 'today to Sunday', 'Nothing else is due this week.'),
      t('done', 'Finished last week', d.doneLastWeek.length, false, `${d.doneThisWeek} so far this week`, 'Nothing was finished last week.')
    ];
  });
  current = computed(() => this.tiles().find(t => t.key === this.open())!);
  items = computed<PlanItem[]>(() => {
    const d = this.data();
    if (!d) return [];
    switch (this.open()) { case 'late': return d.late; case 'blocked': return d.blocked; case 'due': return d.dueThisWeek; default: return d.doneLastWeek; }
  });

  ngOnInit() { this.load(true); }

  async load(first = false) {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.data.set(await this.api.overview());
      if (first) this.open.set(this.tiles().find(t => t.count)?.key ?? 'late');
    } catch (e) { this.error.set(errorText(e, 'Could not load the overview.')); } finally { this.loading.set(false); }
  }

  async email() {
    this.sending.set(true);
    this.sentTo.set(null);
    this.error.set(null);
    try { this.sentTo.set((await this.api.emailSummary()).to); }
    catch (e) { this.error.set(errorText(e, 'Could not send the email.')); } finally { this.sending.set(false); }
  }

  who(i: PlanItem) { return [i.assigneeName, ...i.team].filter(Boolean).join(', ') || 'Nobody'; }
}
