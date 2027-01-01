import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { DurationInputComponent, durationProblem } from '../../components/duration-input/duration-input.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivitySelectComponent } from '../../timesheets/activity-select.component';
import { WorkActivitiesService } from '../../timesheets/work-activities.service';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { Requirement, RequirementsService } from '../../requirements/requirements.service';
import { WORK_ITEM_STATUSES, WorkItemComment, WorkItemStatus, WorkItemTimeEntry, WorkItemsService } from '../../work-items/work-items.service';
import { CommentBoxComponent } from '../../components/comment-box/comment-box.component';
import { ItemBodyComponent } from '../../work-items/item-body.component';
import { MyWorkItem, MyWorkService } from '../my-work.service';
import * as F from '../my-work-format';

const TIMER_KEY = 'swos.myWork.focusTimer';

/** A running focus timer, kept in this browser so it survives reloads and tab switches. */
interface FocusTimer { itemId: string; code: string; title: string; startedAt: number; }

function readTimer(): FocusTimer | null {
  try {
    const t = JSON.parse(localStorage.getItem(TIMER_KEY) ?? 'null');
    return t && typeof t.startedAt === 'number' && t.itemId ? t : null;
  } catch { return null; }
}
function writeTimer(t: FocusTimer | null) {
  try { t ? localStorage.setItem(TIMER_KEY, JSON.stringify(t)) : localStorage.removeItem(TIMER_KEY); } catch { /* storage blocked */ }
}

/**
 * One work item at a time: a timer that logs what it measured, status, the linked requirement's acceptance criteria,
 * comments, and what's next. The item comes from ?item=CODE, else the running timer, else the top of my queue.
 */
@Component({
  selector: 'app-focus',
  standalone: true,
  imports: [CommentBoxComponent, ItemBodyComponent, ActivitySelectComponent, DurationInputComponent, CommonModule, FormsModule, RouterModule],
  templateUrl: './focus.component.html',
  styleUrls: ['./focus.component.scss']
})
export class FocusComponent implements OnInit, OnDestroy {
  private myWork = inject(MyWorkService);
  private workItems = inject(WorkItemsService);
  readonly acts = inject(WorkActivitiesService);
  private requirements = inject(RequirementsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly F = F;
  readonly statuses = WORK_ITEM_STATUSES;

  items = signal<MyWorkItem[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  selectedCode = signal<string | null>(null);
  requirement = signal<Requirement | null>(null);
  comments = signal<WorkItemComment[]>([]);
  entries = signal<WorkItemTimeEntry[]>([]);
  busy = signal<string | null>(null);
  error = signal<string | null>(null);
  logNote = signal('');
  logActivity = signal('');
  manualHours = signal<number | null>(null);

  timer = signal<FocusTimer | null>(readTimer());
  now = signal(Date.now());
  private tick?: ReturnType<typeof setInterval>;

  open = computed(() => this.items().filter(i => i.status !== 'Done'));
  /** Next candidates: In Progress, In Review, To Do; workable before waiting; by priority then due. */
  queue = computed(() => {
    const order: WorkItemStatus[] = ['In Progress', 'In Review', 'To Do'];
    return this.open().filter(i => order.includes(i.status)).sort((a, b) =>
      order.indexOf(a.status) - order.indexOf(b.status)
      || Number(a.waitingOn.length > 0) - Number(b.waitingOn.length > 0)
      || a.priority.localeCompare(b.priority)
      || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
  });
  item = computed(() => {
    const code = this.selectedCode();
    return (code ? this.items().find(i => i.code === code) : null) ?? null;
  });
  upNext = computed(() => this.queue().filter(i => i.code !== this.selectedCode()).slice(0, 5));

  elapsedMs = computed(() => this.timer() ? Math.max(0, this.now() - this.timer()!.startedAt) : 0);
  timerOnThis = computed(() => !!this.timer() && this.timer()!.itemId === this.item()?.id);
  /** What "Stop & log" would record: elapsed rounded to the nearest 15 minutes, at least 15 minutes, at most 24h. */
  timerHours = computed(() => Math.min(24, Math.max(0.25, Math.round(this.elapsedMs() / 900_000) / 4)));
  todayLogged = computed(() => this.entries().filter(e => e.date === F.todayIso()).reduce((s, e) => s + e.hours, 0));

  async ngOnInit() {
    this.tick = setInterval(() => this.now.set(Date.now()), 1000);
    try {
      this.items.set(await this.myWork.items());
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load your work.'));
      this.loading.set(false);
      return;
    }
    const asked = this.route.snapshot.queryParamMap.get('item');
    const pick = (asked && this.items().some(i => i.code === asked) ? asked : null)
      ?? this.items().find(i => i.id === this.timer()?.itemId && i.status !== 'Done')?.code
      ?? this.queue()[0]?.code ?? null;
    this.loading.set(false);
    if (pick) await this.select(pick);
  }

  ngOnDestroy() {
    clearInterval(this.tick);
  }

  async select(code: string) {
    this.selectedCode.set(code);
    this.logActivity.set('');
    this.error.set(null);
    this.requirement.set(null);
    this.comments.set([]);
    this.entries.set([]);
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { item: code } });
    const item = this.item();
    if (!item) return;
    await this.loadDetails(item);
  }

  private async loadDetails(item: MyWorkItem) {
    const [full, comments, entries] = await Promise.allSettled([
      this.workItems.get(item.id), this.workItems.comments(item.id), this.workItems.timeEntries(item.id)
    ]);
    if (this.selectedCode() !== item.code) return;   // switched meanwhile
    if (comments.status === 'fulfilled') this.comments.set(comments.value);
    if (entries.status === 'fulfilled') this.entries.set(entries.value);
    if (full.status === 'fulfilled' && full.value.requirementId) {
      try {
        const req = await this.requirements.get(full.value.requirementId);
        if (this.selectedCode() === item.code) this.requirement.set(req);
      } catch { /* requirement deleted or unavailable: just don't show criteria */ }
    }
  }

  private async refresh() {
    this.items.set(await this.myWork.items());
    const item = this.item();
    if (item) await this.loadDetails(item);
  }

  startTimer() {
    const item = this.item();
    if (!item) return;
    const t: FocusTimer = { itemId: item.id, code: item.code, title: item.title, startedAt: Date.now() };
    writeTimer(t);
    this.timer.set(t);
    this.now.set(Date.now());
    if (item.status === 'To Do') this.setStatus('In Progress');
  }

  discardTimer() {
    writeTimer(null);
    this.timer.set(null);
  }

  /** Logs the timer's time to the item it was started on (not necessarily the one on screen). */
  async stopAndLog() {
    const t = this.timer();
    if (!t) return;
    const hours = this.timerHours();
    const missing = this.acts.missing(this.items().find(i => i.id === t.itemId)?.projectId, this.logActivity());
    if (missing) { this.error.set(missing); return; }
    const ok = await this.run('timer', () => this.workItems.logTime(t.itemId, { date: F.todayIso(), hours, note: this.logNote().trim() || null, activityId: this.logActivity() || null }));
    if (ok) { this.discardTimer(); this.logNote.set(''); }
  }

  async logManual() {
    const item = this.item();
    const h = this.manualHours();
    if (!item) return;
    const problem = durationProblem(h) ?? this.acts.missing(item.projectId, this.logActivity());
    if (problem) { this.error.set(problem); return; }
    const ok = await this.run('manual', () => this.workItems.logTime(item.id, { date: F.todayIso(), hours: h!, note: this.logNote().trim() || null, activityId: this.logActivity() || null }));
    if (ok) { this.manualHours.set(null); this.logNote.set(''); }
  }

  async setStatus(status: WorkItemStatus) {
    const item = this.item();
    if (!item || item.status === status) return;
    await this.run('status', () => this.workItems.changeStatus(item.id, status));
  }

  readonly sendComment = async (body: string, files: File[]) => {
    await this.workItems.addComment(this.item()!.id, body, files);
    void this.run('comment', async () => {});   // refreshes; if that fails, the comment is still posted
  };

  private async run(what: string, action: () => Promise<unknown>) {
    this.busy.set(what);
    this.error.set(null);
    try {
      await action();
      await this.refresh();
      return true;
    } catch (err) {
      this.error.set(F.errorMessage(err));
      return false;
    } finally {
      this.busy.set(null);
    }
  }

  clock(ms: number) {
    const s = Math.floor(ms / 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  }

  when(dt: string) {
    const d = new Date(dt);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + F.timeOf(dt);
  }
}
