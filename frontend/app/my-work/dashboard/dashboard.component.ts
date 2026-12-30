import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { hours as fmtHours } from '../my-work-format';
import { DurationInputComponent, durationProblem } from '../../components/duration-input/duration-input.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivitySelectComponent } from '../../timesheets/activity-select.component';
import { WorkActivitiesService } from '../../timesheets/work-activities.service';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterModule } from '@angular/router';
import { WorkItemStatus, WorkItemsService } from '../../work-items/work-items.service';
import { MdTextPipe } from '../../components/markdown/md-text.pipe';
import { MyWorkDashboard, MyWorkItem, MyWorkService } from '../my-work.service';

const PRIORITY_LABEL: Record<string, string> = { P0: 'P0 Blocker', P1: 'P1 High', P2: 'P2 Medium', P3: 'P3 Low' };

/**
 * The signed-in user's day: their assigned open work, what blocks it, time logged this week and an
 * auto-drafted standup. Signals throughout (the app is zoneless).
 */
@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [ActivitySelectComponent, DurationInputComponent, CommonModule, FormsModule, RouterModule, MdTextPipe],
  templateUrl: './dashboard.component.html',
  styleUrls: ['./dashboard.component.scss']
})
export class DashboardComponent implements OnInit {
  private myWork = inject(MyWorkService);
  private workItems = inject(WorkItemsService);
  readonly acts = inject(WorkActivitiesService);

  data = signal<MyWorkDashboard | null>(null);
  loading = signal(true);
  loadError = signal<string | null>(null);
  busy = signal<string | null>(null);          // work item id with an action running
  actionError = signal<{ id: string; message: string } | null>(null);
  customFor = signal<string | null>(null);     // item showing the custom-hours input
  customHours = signal<number | null>(null);
  copied = signal(false);

  greeting = computed(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  });
  firstName = computed(() => {
    const n = (this.data()?.me.name ?? '').split(' ')[0];
    return n ? n.charAt(0).toUpperCase() + n.slice(1) : 'there';
  });
  projectCount = computed(() => new Set([...(this.data()?.queue ?? []), ...(this.data()?.blocked ?? [])].map(i => i.projectId)).size);

  todayPct = computed(() => {
    const d = this.data();
    return d ? Math.min(100, Math.round(d.todayHours / d.dailyTargetHours * 100)) : 0;
  });
  /** Target for the week so far (working days up to and including today, less days off). */
  weekPace = computed(() => {
    const d = this.data();
    if (!d) return null;
    const elapsed = d.week.days.filter(x => !x.future && !x.weekend && !x.dayOff).length;
    const expected = elapsed * d.dailyTargetHours;
    return { expected, ahead: d.week.loggedHours >= expected, diff: Math.abs(d.week.loggedHours - expected) };
  });
  attention = computed(() => {
    const c = this.data()?.counts;
    return c ? c.blocked + c.waiting + c.overdue : 0;
  });
  /** Mon–Fri always; Sat/Sun only when it's today or has time logged. */
  visibleDays = computed(() => (this.data()?.week.days ?? []).filter(x => !x.weekend || x.today || x.hours > 0));
  barScale = computed(() => Math.max(this.data()?.dailyTargetHours ?? 8, ...(this.data()?.week.days.map(d => d.hours) ?? [0])));

  /** Plain-text standup assembled from logged time, completions and current work. */
  standupText = computed(() => {
    const s = this.data()?.standup;
    if (!s) return '';
    const yesterday: string[] = [];
    const byItem = new Map<string, { code: string | null; title: string; hours: number; notes: string[] }>();
    for (const e of s.previousWork) {
      const row = byItem.get(e.workItemId) ?? { code: e.code, title: e.title, hours: 0, notes: [] };
      row.hours += e.hours;
      if (e.note) row.notes.push(e.note);
      byItem.set(e.workItemId, row);
    }
    for (const r of byItem.values()) {
      yesterday.push(`${r.code ?? ''} ${r.title} (${this.hours(r.hours)})${r.notes.length ? ': ' + r.notes.join('; ') : ''}`.trim());
    }
    for (const c of s.completed) yesterday.push(`Finished ${c.code} ${c.title}`);
    const today = s.today.map(t => `${t.code} ${t.title}`);
    const blockers = s.blockers.map(b => `${b.code} ${b.title}`);
    const list = (xs: string[], empty: string) => xs.length ? xs.map(x => `• ${x}`).join('\n') : `• ${empty}`;
    return `${this.dayName(s.previousDay)}:\n${list(yesterday, 'No time logged')}\n`
      + `Today:\n${list(today, 'Nothing in progress yet')}\nBlockers:\n${list(blockers, 'None')}`;
  });

  async ngOnInit() {
    await this.load();
  }

  async load() {
    this.loadError.set(null);
    try {
      this.data.set(await this.myWork.dashboard());
    } catch (err) {
      const e = err as HttpErrorResponse;
      this.loadError.set(e?.status === 401 ? 'Your session isn\'t recognised. Sign in again to see your work.'
        : e?.status === 0 ? 'Can\'t reach the server.' : (e?.error?.message || 'Could not load your work.'));
    } finally {
      this.loading.set(false);
    }
  }

  async setStatus(item: MyWorkItem, status: WorkItemStatus) {
    await this.run(item, () => this.workItems.changeStatus(item.id, status));
  }

  async log(item: MyWorkItem, hours: number | null) {
    await this.acts.load();
    // A quick button on a project with activities opens the form with the time filled in.
    if (this.customFor() !== item.id && this.acts.choices(item.projectId).length) { this.openCustom(item); this.customHours.set(hours); return; }
    const problem = durationProblem(hours) ?? this.acts.missing(item.projectId, this.customActivity());
    if (problem) {
      this.actionError.set({ id: item.id, message: problem });
      return;
    }
    const ok = await this.run(item, () => this.workItems.logTime(item.id, { date: this.data()!.today, hours: hours!, activityId: this.customFor() === item.id ? this.customActivity() || null : null }));
    if (ok) { this.customFor.set(null); this.customHours.set(null); }
  }

  customActivity = signal('');
  openCustom(item: MyWorkItem) {
    this.customFor.set(this.customFor() === item.id ? null : item.id);
    this.customHours.set(null);
    this.customActivity.set('');
    this.actionError.set(null);
  }

  async copyStandup() {
    try {
      await navigator.clipboard.writeText(this.standupText());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1500);
    } catch {
      // Clipboard can be unavailable (non-secure origin); the text stays visible to select manually.
    }
  }

  private async run(item: MyWorkItem, action: () => Promise<unknown>): Promise<boolean> {
    this.busy.set(item.id);
    this.actionError.set(null);
    try {
      await action();
      await this.load();
      return true;
    } catch (err) {
      const e = err as HttpErrorResponse;
      this.actionError.set({ id: item.id, message: e?.status === 0 ? 'Can\'t reach the server.' : (e?.error?.message || 'Something went wrong.') });
      return false;
    } finally {
      this.busy.set(null);
    }
  }

  // ---------- display helpers ----------

  priorityLabel(p: string) { return PRIORITY_LABEL[p] ?? p; }

  priorityClass(p: string) {
    return p === 'P0' ? 'bg-red-50 text-red-700 border-red-200'
      : p === 'P1' ? 'bg-orange-50 text-orange-700 border-orange-200'
      : p === 'P2' ? 'bg-amber-50 text-amber-700 border-amber-200'
      : 'bg-slate-50 text-slate-600 border-slate-200';
  }

  statusClass(s: string) {
    return s === 'In Progress' ? 'text-indigo-700 bg-indigo-50 border-indigo-200'
      : s === 'In Review' ? 'text-violet-700 bg-violet-50 border-violet-200'
      : s === 'Blocked' ? 'text-red-700 bg-red-50 border-red-200'
      : s === 'Done' ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
      : 'text-slate-600 bg-slate-50 border-slate-200';
  }

  /** "Overdue 2d", "Due today", "Due tomorrow", "Due Mon, Nov 24". */
  dueLabel(item: MyWorkItem): string | null {
    const today = this.data()?.today;
    if (!item.dueDate || !today) return null;
    const days = this.daysBetween(today, item.dueDate);
    if (days < 0) return `Overdue ${-days}d`;
    if (days === 0) return 'Due today';
    if (days === 1) return 'Due tomorrow';
    return 'Due ' + this.parse(item.dueDate).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  dueClass(item: MyWorkItem) {
    const today = this.data()?.today;
    if (!item.dueDate || !today) return 'text-slate-500';
    const days = this.daysBetween(today, item.dueDate);
    return days < 0 ? 'text-red-600' : days <= 1 ? 'text-orange-600' : 'text-slate-500';
  }

  remaining(item: MyWorkItem) {
    return item.estimateHours == null ? null : Math.max(0, item.estimateHours - (item.loggedHours ?? 0));
  }

  progress(item: MyWorkItem) {
    if (!item.estimateHours) return 0;
    return Math.min(100, Math.round((item.loggedHours ?? 0) / item.estimateHours * 100));
  }

  hours(h: number | null | undefined) {
    return fmtHours(h);
  }

  longDate(iso: string) {
    return this.parse(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  }

  dayLabel(iso: string) {
    const d = this.parse(iso);
    return d.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase() + ' ' + d.getDate();
  }

  /** "Yesterday" when the previous workday really was yesterday, otherwise its weekday. */
  dayName(iso: string) {
    const today = this.data()?.today;
    if (today && this.daysBetween(iso, today) === 1) return 'Yesterday';
    return this.parse(iso).toLocaleDateString(undefined, { weekday: 'long' });
  }

  private parse(iso: string) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  private daysBetween(fromIso: string, toIso: string) {
    return Math.round((this.parse(toIso).getTime() - this.parse(fromIso).getTime()) / 86_400_000);
  }
}
