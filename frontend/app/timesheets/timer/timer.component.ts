import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { MyWorkItem, MyWorkService } from '../../my-work/my-work.service';
import { WorkItem, WorkItemsService } from '../../work-items/work-items.service';
import { GeneralActivitiesService, GeneralActivity } from '../general-activities.service';
import { TimesheetsService, WeekView } from '../timesheets.service';
import { TimerService, TimerStopResult, WorkTimerView, clock, hoursFor } from '../timer.service';
import { ActivitySelectComponent } from '../activity-select.component';
import { WorkActivitiesService } from '../work-activities.service';
import * as F from '../ts-format';

/**
 * Start / pause / resume / stop a timer on a work item. The timer lives on the server (one per person), so it keeps
 * running across reloads, tabs and devices. Stop logs the time on the day it started, to the nearest minute (a 5-minute
 * call logs 5 minutes).
 */
@Component({
  selector: 'app-timer',
  standalone: true,
  imports: [ActivitySelectComponent, CommonModule, FormsModule, RouterModule],
  templateUrl: './timer.component.html'
})
export class TimerComponent implements OnInit, OnDestroy {
  private timers = inject(TimerService);
  private timesheets = inject(TimesheetsService);
  private myWork = inject(MyWorkService);
  private workItems = inject(WorkItemsService);
  readonly acts = inject(WorkActivitiesService);
  private general = inject(GeneralActivitiesService);

  readonly F = F;
  readonly clock = clock;
  today = F.todayIso();

  loading = signal(true);
  loadError = signal<string | null>(null);
  busy = signal<string | null>(null);
  error = signal<string | null>(null);
  logged = signal<TimerStopResult | null>(null);
  confirmDiscard = signal(false);

  timer = signal<WorkTimerView | null>(null);
  /** Client clock when `timer` was fetched, to keep counting locally between server calls. */
  private fetchedAt = signal(Date.now());
  private now = signal(Date.now());
  private tick?: ReturnType<typeof setInterval>;

  mine = signal<MyWorkItem[]>([]);
  activities = signal<GeneralActivity[]>([]);
  others = signal<WorkItem[]>([]);
  week = signal<WeekView | null>(null);

  pickItem = signal('');
  pickNote = signal('');
  note = signal('');
  pickActivity = signal('');
  /** The running timer's activity. */
  activity = signal('');
  pickProject = computed(() => { const id = this.pickItem(); return (this.mine().find(i => i.id === id) ?? this.others().find(i => i.id === id))?.projectId ?? null; });

  elapsed = computed(() => {
    const t = this.timer();
    if (!t) return 0;
    return t.elapsedSeconds + (t.running ? Math.max(0, (this.now() - this.fetchedAt()) / 1000) : 0);
  });
  hoursToLog = computed(() => hoursFor(this.elapsed()));

  options = computed(() => {
    const mine = this.mine().filter(i => i.status !== 'Done');
    const ids = new Set(mine.map(i => i.id));
    return {
      mine,
      general: this.activities().filter(a => a.active),
      others: this.others().filter(i => i.id && i.status !== 'Done' && !ids.has(i.id))
    };
  });
  todayLines = computed(() => (this.week()?.lines ?? []).filter(l => l.date === this.today));
  todayTotal = computed(() => this.todayLines().reduce((s, l) => s + l.hours, 0));

  private onVisible = () => { if (document.visibilityState === 'visible') this.refresh(); };

  async ngOnInit() {
    this.tick = setInterval(() => this.now.set(Date.now()), 250);   // 250ms so the clock never lags a second behind
    document.addEventListener('visibilitychange', this.onVisible);
    await Promise.all([
      this.refresh(),
      this.loadWeek(),
      this.myWork.items().then(x => this.mine.set(x)).catch(() => {}),
      this.general.list().then(x => this.activities.set(x)).catch(() => {}),
      this.workItems.list().then(x => this.others.set(x)).catch(() => {})
    ]);
    this.loading.set(false);
  }

  ngOnDestroy() {
    clearInterval(this.tick);
    document.removeEventListener('visibilitychange', this.onVisible);
  }

  /** Re-reads the timer (another tab or device may have changed it). */
  async refresh() {
    try {
      this.setTimer(await this.timers.current());
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load your timer.'));
    }
  }

  private async loadWeek() {
    try { this.week.set(await this.timesheets.myWeek(this.today)); } catch { /* the list just stays empty */ }
  }

  private setTimer(t: WorkTimerView | null) {
    this.timer.set(t);
    this.fetchedAt.set(Date.now());
    this.now.set(Date.now());
    if (t) { this.note.set(t.note ?? ''); this.activity.set(t.activityId ?? ''); }
  }

  async start() {
    if (!this.pickItem()) { this.error.set('Choose a work item.'); return; }
    const missing = this.acts.missing(this.pickProject(), this.pickActivity());
    if (missing) { this.error.set(missing); return; }
    this.logged.set(null);
    await this.run('start', async () => {
      this.setTimer(await this.timers.start(this.pickItem(), this.pickNote().trim() || null, this.pickActivity() || null));
      this.pickNote.set('');
    });
  }

  pause() { return this.run('pause', async () => this.setTimer(await this.timers.pause())); }
  resume() { return this.run('resume', async () => this.setTimer(await this.timers.resume())); }

  /** Saves the note (when the field loses focus) and activity, only if one changed. */
  async saveNote() {
    const t = this.timer();
    const n = this.note().trim() || null;
    if (!t || (n === (t.note ?? null) && this.activity() === (t.activityId ?? ''))) return;
    await this.run('note', async () => this.setTimer(await this.timers.setNote(n, this.activity() || null)));
  }

  async stop() {
    const missing = this.acts.missing(this.timer()?.general ? null : this.timer()?.projectId, this.activity());
    if (missing) { this.error.set(missing); return; }
    await this.run('stop', async () => {
      const r = await this.timers.stop(this.note().trim() || null, this.activity() || null);
      this.logged.set(r);
      this.setTimer(null);
      this.pickItem.set('');
      await this.loadWeek();
    });
  }

  async discard() {
    if (!this.confirmDiscard()) { this.confirmDiscard.set(true); return; }
    this.confirmDiscard.set(false);
    await this.run('discard', async () => { await this.timers.discard(); this.setTimer(null); });
  }

  private async run(what: string, action: () => Promise<unknown>) {
    this.busy.set(what);
    this.error.set(null);
    try {
      await action();
    } catch (err) {
      this.error.set(F.errorMessage(err));
      if ((err as { status?: number })?.status === 404 || (err as { status?: number })?.status === 409) await this.refresh();
    } finally {
      this.busy.set(null);
    }
  }

  dayLabel(iso: string) {
    if (iso === this.today) return 'today';
    if (iso === F.addDays(this.today, -1)) return 'yesterday';
    return F.longDate(iso);
  }
}
