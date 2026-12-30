import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DurationInputComponent, durationProblem } from '../../components/duration-input/duration-input.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivitySelectComponent } from '../activity-select.component';
import { WorkActivitiesService } from '../work-activities.service';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { WorkItemsService } from '../../work-items/work-items.service';
import { GeneralActivitiesService, GeneralActivity } from '../general-activities.service';
import { MyWorkItem, MyWorkService } from '../../my-work/my-work.service';
import { CLASSES, CLASS_COLOR, Classification, STATUS_CLASS, TimesheetLine, TimesheetsService, WeekView } from '../timesheets.service';
import * as F from '../ts-format';
import { AuthService } from '../../auth/auth.service';

/**
 * Day view of my timesheet: log time for a day, see, edit and delete that day's entries,
 * with the week's totals, billable split and checks alongside. Day in the URL (?date=).
 */
@Component({
  selector: 'app-my-timesheet',
  standalone: true,
  imports: [ActivitySelectComponent, DurationInputComponent, CommonModule, FormsModule, RouterModule],
  templateUrl: './my-timesheet.component.html',
  styleUrls: ['./my-timesheet.component.scss']
})
export class MyTimesheetComponent implements OnInit {
  /** Submitting, recalling and the week grid need Edit on Timesheets; logging time only needs My Work. */
  private auth = inject(AuthService);
  mayEdit = computed(() => this.auth.can('Timesheets', 'edit'));
  private timesheets = inject(TimesheetsService);
  private myWork = inject(MyWorkService);
  private workItems = inject(WorkItemsService);
  readonly acts = inject(WorkActivitiesService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly F = F;
  readonly STATUS_CLASS = STATUS_CLASS;
  readonly CLASS_COLOR = CLASS_COLOR;
  readonly classes: Classification[] = CLASSES;

  today = F.todayIso();
  date = signal(this.today);
  week = signal<WeekView | null>(null);
  items = signal<MyWorkItem[]>([]);
  /** Active general activities (meetings, team building, …): always offered, assigned or not. */
  activities = signal<GeneralActivity[]>([]);
  private general = inject(GeneralActivitiesService);
  loading = signal(true);
  loadError = signal<string | null>(null);
  busy = signal<string | null>(null);
  error = signal<string | null>(null);

  formItem = signal('');
  formHours = signal<number | null>(null);
  formNote = signal('');
  formActivity = signal('');
  formProject = computed(() => this.choices().find(c => c.id === this.formItem())?.projectId ?? null);

  future = computed(() => this.date() > this.today);
  editable = computed(() => !!this.week() && !this.week()!.locked && !this.future());
  dayLines = computed(() => (this.week()?.lines ?? []).filter(l => l.date === this.date()));
  /** Approved leave on this day (read-only, counted in the totals). */
  dayLeave = computed(() => (this.week()?.leave ?? []).filter(l => l.date === this.date()));
  dayTotal = computed(() => this.dayLines().reduce((s, l) => s + l.hours, 0) + this.dayLeave().reduce((s, l) => s + l.hours, 0));
  /** My open items first (queue order), then general activities, then anything else already on this week's sheet. */
  choices = computed(() => {
    const open = this.items().filter(i => i.status !== 'Done');
    const order = ['In Progress', 'In Review', 'To Do', 'Blocked'];
    const list = [...open].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.priority.localeCompare(b.priority))
      .map(i => ({ id: i.id, label: `${i.code} · ${i.title}${i.team ? ' (team)' : ''}`, code: i.code, projectCode: i.projectCode, projectId: i.projectId as string | null }));
    for (const a of this.activities()) list.push({ id: a.id, label: `${a.title} (general activity)`, code: a.code, projectCode: null, projectId: null });
    for (const r of this.week()?.rows ?? []) {
      if (!list.some(c => c.id === r.workItemId)) list.push({ id: r.workItemId, label: `${r.code ?? '—'} · ${r.title}`, code: r.code ?? '', projectCode: r.projectCode, projectId: this.activities().some(a => a.id === r.workItemId) ? null : r.projectId });
    }
    return list;
  });
  checkSummary = computed(() => {
    const c = this.week()?.checks ?? [];
    return { errors: c.filter(x => x.level === 'error').length, warns: c.filter(x => x.level === 'warn').length };
  });
  billablePct = computed(() => {
    const w = this.week();
    return w && w.totalHours ? Math.round(w.byClassification.Billable / w.totalHours * 100) : 0;
  });
  weekdays = computed(() => (this.week()?.days ?? []).filter(d => !d.weekend || d.hours > 0 || d.date === this.date()));

  async ngOnInit() {
    const d = this.route.snapshot.queryParamMap.get('date');
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) this.date.set(d);
    try {
      this.items.set(await this.myWork.items());
    } catch { /* only general activities and this week's rows offered */ }
    try { this.activities.set(await this.general.list()); } catch { /* only work items offered */ }
    await this.load();
  }

  async load() {
    try {
      this.week.set(await this.timesheets.myWeek(this.date()));
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load your timesheet.'));
    } finally {
      this.loading.set(false);
    }
  }

  async goDay(d: string) {
    const needsWeek = F.mondayOf(d) !== this.week()?.weekStart;
    this.date.set(d);
    this.editId.set(null);
    this.error.set(null);
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { date: d === this.today ? null : d } });
    if (needsWeek) await this.load();
  }

  async log() {
    const id = this.formItem(), h = this.formHours();
    if (!id) { this.error.set('Choose a work item.'); return; }
    const problem = durationProblem(h);
    if (problem) { this.error.set(problem); return; }
    const missing = this.acts.missing(this.formProject(), this.formActivity());
    if (missing) { this.error.set(missing); return; }
    const ok = await this.run('form', () => this.workItems.logTime(id, { date: this.date(), hours: h!, note: this.formNote().trim() || null, activityId: this.formActivity() || null }));
    if (ok) { this.formHours.set(null); this.formNote.set(''); }
  }

  async remove(workItemId: string, entryId: string | null) {
    if (!entryId) return;
    await this.run(entryId, () => this.workItems.deleteTimeEntry(workItemId, entryId));
  }

  // ---------- edit an entry ----------
  editId = signal<string | null>(null);
  editHours = signal<number | null>(null);
  editNote = signal('');
  editActivity = signal('');

  startEdit(l: TimesheetLine) {
    if (!l.entryId) return;
    this.editId.set(l.entryId);
    this.editHours.set(l.hours);
    this.editNote.set(l.note ?? '');
    this.editActivity.set(l.activityId ?? '');
    this.error.set(null);
  }

  cancelEdit() { this.editId.set(null); }

  async saveEdit(l: TimesheetLine) {
    const entryId = this.editId(), h = this.editHours();
    if (!entryId) return;
    const problem = durationProblem(h);
    if (problem) { this.error.set(problem); return; }
    const missing = this.acts.missing(l.projectId, this.editActivity());
    if (missing) { this.error.set(missing); return; }
    const ok = await this.run(entryId, () => this.workItems.updateTimeEntry(l.workItemId, entryId, { hours: h!, note: this.editNote().trim() || null, activityId: this.editActivity() || null }));
    if (ok) this.editId.set(null);
  }

  private async run(what: string, action: () => Promise<unknown>) {
    this.busy.set(what);
    this.error.set(null);
    try {
      await action();
      await this.load();
      return true;
    } catch (err) {
      this.error.set(F.errorMessage(err));
      return false;
    } finally {
      this.busy.set(null);
    }
  }

  dayName(iso: string) {
    if (iso === this.today) return 'Today';
    if (iso === F.addDays(this.today, -1)) return 'Yesterday';
    return F.longDate(iso);
  }
}
