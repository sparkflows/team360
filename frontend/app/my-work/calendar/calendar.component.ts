import { HttpClient } from '@angular/common/http';
import { DurationInputComponent, durationProblem } from '../../components/duration-input/duration-input.component';
import { firstValueFrom } from 'rxjs';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivitySelectComponent } from '../../timesheets/activity-select.component';
import { WorkActivitiesService } from '../../timesheets/work-activities.service';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { WorkItemsService } from '../../work-items/work-items.service';
import { MyTimeEntry, MyWorkItem, MyWorkService } from '../my-work.service';
import * as F from '../my-work-format';
import { environment } from '../../../environments/environment';


interface DayCol {
  date: string; today: boolean; future: boolean; weekend: boolean;
  due: MyWorkItem[]; finished: MyWorkItem[]; entries: MyTimeEntry[]; logged: number;
}

/**
 * Week grid of my deadlines and logged time, plus whether the open work due this week fits the hours left.
 * Week in the URL (?week=Monday's date).
 */
@Component({
  selector: 'app-calendar',
  standalone: true,
  imports: [ActivitySelectComponent, DurationInputComponent, CommonModule, FormsModule, RouterModule],
  templateUrl: './calendar.component.html',
  styleUrls: ['./calendar.component.scss']
})
export class CalendarComponent implements OnInit {
  private myWork = inject(MyWorkService);
  private workItems = inject(WorkItemsService);
  readonly acts = inject(WorkActivitiesService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly F = F;
  /** Daily target = the "Working hours per day" policy (8h until loaded). */
  readonly target = signal(8);
  private http = inject(HttpClient);

  today = F.todayIso();
  weekStart = signal(F.mondayOf(this.today));
  items = signal<MyWorkItem[]>([]);
  entries = signal<MyTimeEntry[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  busy = signal<string | null>(null);
  error = signal<string | null>(null);

  logDay = signal<string | null>(null);
  logItem = signal('');
  logHours = signal<number | null>(null);
  logNote = signal('');
  logActivity = signal('');
  logProject = computed(() => this.items().find(i => i.id === this.logItem())?.projectId ?? null);

  weekEnd = computed(() => F.addDays(this.weekStart(), 6));
  isThisWeek = computed(() => this.weekStart() === F.mondayOf(this.today));
  open = computed(() => this.items().filter(i => i.status !== 'Done'));

  days = computed<DayCol[]>(() => Array.from({ length: 7 }, (_, n) => {
    const date = F.addDays(this.weekStart(), n);
    const entries = this.entries().filter(e => e.date === date);
    return {
      date, today: date === this.today, future: date > this.today, weekend: n >= 5,
      due: this.open().filter(i => i.dueDate === date).sort((a, b) => a.priority.localeCompare(b.priority)),
      finished: this.items().filter(i => i.status === 'Done' && i.completedAt?.slice(0, 10) === date),
      entries, logged: entries.reduce((s, e) => s + e.hours, 0)
    };
  }));

  /** Open items due before this week's Monday (only shown when viewing the current week). */
  overdue = computed(() => this.isThisWeek() ? this.open().filter(i => i.dueDate && i.dueDate < this.weekStart()) : []);
  noDueDate = computed(() => this.open().filter(i => !i.dueDate));

  plan = computed(() => {
    const days = this.days();
    const logged = days.reduce((s, d) => s + d.logged, 0);
    const weekTarget = this.target() * 5;
    const dueItems = days.flatMap(d => d.due).concat(this.overdue());
    const unestimated = dueItems.filter(i => i.estimateHours == null).length;
    const remainingWork = dueItems.reduce((s, i) => s + (i.estimateHours != null ? Math.max(0, i.estimateHours - (i.loggedHours ?? 0)) : 0), 0);
    // Working hours still available this week: weekdays from today on (whole day today; it's a plan, not a clock).
    const daysLeft = days.filter(d => !d.weekend && d.date >= this.today).length;
    const capacity = daysLeft * this.target();
    return { logged, weekTarget, dueCount: dueItems.length, remainingWork, unestimated, daysLeft, capacity, past: this.weekEnd() < this.today };
  });

  async ngOnInit() {
    firstValueFrom(this.http.get<{ key: string; value: number }[]>(`${environment.apiUrl}/admin/policies`))
      .then(ps => { const h = ps.find(p => p.key === 'work.hoursPerDay')?.value; if (h) this.target.set(h); }).catch(() => {});
    const w = this.route.snapshot.queryParamMap.get('week');
    if (w && /^\d{4}-\d{2}-\d{2}$/.test(w)) this.weekStart.set(F.mondayOf(w));
    try {
      this.items.set(await this.myWork.items());
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load your work.'));
    }
    await this.loadEntries();
    this.loading.set(false);
  }

  async loadEntries() {
    try {
      this.entries.set(await this.myWork.timeEntries(this.weekStart(), this.weekEnd()));
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load your time entries.'));
    }
  }

  async go(weeks: number | 'today') {
    this.weekStart.set(weeks === 'today' ? F.mondayOf(this.today) : F.addDays(this.weekStart(), weeks * 7));
    this.logDay.set(null);
    this.editId.set(null);
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { week: this.isThisWeek() ? null : this.weekStart() } });
    await this.loadEntries();
  }

  openLog(date: string) {
    this.logDay.set(this.logDay() === date ? null : date);
    this.editId.set(null);
    this.logItem.set(this.open()[0]?.id ?? '');
    this.logHours.set(null);
    this.logNote.set('');
    this.logActivity.set('');
    this.error.set(null);
  }

  async log() {
    const date = this.logDay(), id = this.logItem(), h = this.logHours();
    if (!date || !id) { this.error.set('Choose a work item.'); return; }
    const problem = durationProblem(h) ?? this.acts.missing(this.logProject(), this.logActivity());
    if (problem) { this.error.set(problem); return; }
    const ok = await this.run('log', () => this.workItems.logTime(id, { date, hours: h!, note: this.logNote().trim() || null, activityId: this.logActivity() || null }));
    if (ok) this.logDay.set(null);
  }

  async removeEntry(e: MyTimeEntry) {
    await this.run(e.id, () => this.workItems.deleteTimeEntry(e.workItemId, e.id));
  }

  // ---------- edit an entry ----------
  editId = signal<string | null>(null);
  editHours = signal<number | null>(null);
  editNote = signal('');
  editActivity = signal('');

  startEdit(e: MyTimeEntry) {
    this.editId.set(e.id);
    this.editHours.set(e.hours);
    this.editNote.set(e.note ?? '');
    this.editActivity.set(e.activityId ?? '');
    this.logDay.set(null);
    this.error.set(null);
  }

  async saveEdit(e: MyTimeEntry) {
    const h = this.editHours();
    const problem = durationProblem(h) ?? this.acts.missing(e.projectId, this.editActivity());
    if (problem) { this.error.set(problem); return; }
    const ok = await this.run(e.id, () => this.workItems.updateTimeEntry(e.workItemId, e.id, { hours: h!, note: this.editNote().trim() || null, activityId: this.editActivity() || null }));
    if (ok) this.editId.set(null);
  }

  private async run(what: string, action: () => Promise<unknown>) {
    this.busy.set(what);
    this.error.set(null);
    try {
      await action();
      const [items] = await Promise.all([this.myWork.items(), this.loadEntries()]);
      this.items.set(items);
      return true;
    } catch (err) {
      this.error.set(F.errorMessage(err));
      return false;
    } finally {
      this.busy.set(null);
    }
  }

  left(i: MyWorkItem) {
    return Math.max(0, (i.estimateHours ?? 0) - (i.loggedHours ?? 0));
  }

  weekLabel() {
    const s = F.parseDate(this.weekStart()), e = F.parseDate(this.weekEnd());
    const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
    return `${s.toLocaleDateString(undefined, opts)} – ${e.toLocaleDateString(undefined, { ...opts, year: 'numeric' })}`;
  }

  dayHead(iso: string) {
    const d = F.parseDate(iso);
    return { dow: d.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase(), day: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) };
  }
}
