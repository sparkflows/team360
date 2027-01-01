import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { hours as fmtHours } from '../../my-work/my-work-format';
import { DurationInputComponent, durationProblem } from '../../components/duration-input/duration-input.component';
import { LeavePerson, LeaveService } from '../../organization/calendars/leave.service';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivitySelectComponent } from '../../timesheets/activity-select.component';
import { WorkActivitiesService } from '../../timesheets/work-activities.service';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { Subscription } from 'rxjs';
import { AuthService, CurrentUser } from '../../auth/auth.service';
import { ProjectActivityEntry } from '../../projects/projects.service';
import { toFeedItem } from '../../projects/project-detail/activity/activity.component';
import { Requirement, RequirementsService } from '../../requirements/requirements.service';
import {
  WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WorkItem, WorkItemComment, WorkItemDependency, WorkItemStatus, WorkItemTeam, WorkItemTimeEntry, WorkItemsService
} from '../work-items.service';
import { MarkdownViewComponent } from '../../components/markdown/markdown-view.component';
import { CommentBoxComponent } from '../../components/comment-box/comment-box.component';
import { ItemBodyComponent } from '../item-body.component';
import { ReqAttachmentsComponent } from '../../requirements/attachments/req-attachments.component';
import { Build, BuildsService } from '../builds/builds.service';
import { isOverdue } from '../work-items-list/work-items-list.component';

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whole days from today to an ISO date (negative = past). */
export function daysFromToday(iso: string, now = new Date()): number {
  const t = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - t) / 86_400_000);
}

/** Effort summary for the side panel. */
export function effort(w: Pick<WorkItem, 'estimateHours' | 'loggedHours'>) {
  const est = w.estimateHours ?? null, logged = w.loggedHours ?? 0;
  if (est == null || est <= 0) return { est, logged, pct: null as number | null, remaining: null as number | null, overrun: 0 };
  return { est, logged, pct: (logged / est) * 100, remaining: Math.max(0, est - logged), overrun: Math.max(0, logged - est) };
}

/**
 * A single work item: details, acceptance criteria from its requirement, comments, time log and history.
 * Uses signals throughout: the app is zoneless, so plain fields changed after an await wouldn't re-render.
 */
@Component({
  selector: 'app-task-detail',
  standalone: true,
  imports: [CommentBoxComponent, ItemBodyComponent, ReqAttachmentsComponent, ActivitySelectComponent, DurationInputComponent, CommonModule, FormsModule, RouterModule, MarkdownViewComponent],
  templateUrl: './task-detail.component.html',
  styleUrls: ['./task-detail.component.scss']
})
export class TaskDetailComponent implements OnDestroy {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private workItemsService = inject(WorkItemsService);
  private requirementsService = inject(RequirementsService);
  readonly auth = inject(AuthService);

  private buildsService = inject(BuildsService);
  readonly attachmentStore = this.workItemsService;

  readonly statuses = WORK_ITEM_STATUSES;

  item = signal<WorkItem | null>(null);
  requirement = signal<Requirement | null>(null);
  /** The build a bug was found in. */
  build = signal<Build | null>(null);
  comments = signal<WorkItemComment[]>([]);
  entries = signal<WorkItemTimeEntry[]>([]);
  history = signal<ProjectActivityEntry[]>([]);
  me = signal<CurrentUser | null>(null);

  loading = signal(true);
  notFound = signal(false);
  loadError = signal<string | null>(null);
  actionError = signal<string | null>(null);
  statusBusy = signal(false);
  deleting = signal(false);

  // comment composer
  commentError = signal<string | null>(null);
  deletingCommentId = signal<string | null>(null);

  // time logging
  logDate = signal(todayIso());
  logHours = signal<number | null>(null);
  logNote = signal('');
  logging = signal(false);
  logError = signal<string | null>(null);
  deletingEntryId = signal<string | null>(null);
  readonly maxDate = todayIso();

  tab = signal<'comments' | 'history'>('comments');

  // dependencies
  blockedBy = signal<WorkItemDependency[]>([]);
  blocks = signal<WorkItemDependency[]>([]);
  otherItems = signal<WorkItem[]>([]);
  depRelation = signal<'blockedBy' | 'blocks'>('blockedBy');
  depOther = signal<string | null>(null);
  depBusy = signal(false);
  depError = signal<string | null>(null);
  removingDepId = signal<string | null>(null);
  /** Unfinished blockers of this (unfinished) item. */
  waitingOn = computed(() => this.item()?.status === 'Done' ? [] : this.blockedBy().filter(d => d.blocker.status !== 'Done'));

  effort = computed(() => { const w = this.item(); return w ? effort(w) : null; });
  feed = computed(() => this.history().map(toFeedItem));
  overdue = computed(() => { const w = this.item(); return !!w && isOverdue(w); });
  dueIn = computed(() => { const w = this.item(); return w?.dueDate && w.status !== 'Done' ? daysFromToday(w.dueDate) : null; });

  private sub: Subscription;

  constructor() {
    this.sub = this.route.paramMap.subscribe(p => this.load(p.get('id')!));
    this.auth.me().then(u => this.me.set(u));
  }

  ngOnDestroy() { this.sub.unsubscribe(); }

  async load(idOrCode: string) {
    this.loading.set(true);
    this.notFound.set(false);
    this.loadError.set(null);
    this.item.set(null);
    this.requirement.set(null);
    this.build.set(null);
    try {
      const w = await this.workItemsService.get(idOrCode);
      this.item.set(w);
      // The rest can fail independently without hiding the item.
      await Promise.allSettled([
        this.loadComments(), this.loadEntries(), this.loadHistory(), this.loadDeps(), this.loadTeam(),
        this.leaveApi.people().then(p => { this.people.set(p.people); this.meId.set(p.meId); }),
        this.workItemsService.list().then(list => this.otherItems.set(list.filter(x => x.id !== w.id))),
        w.foundInBuildId ? this.buildsService.get(w.foundInBuildId).then(b => this.build.set(b)) : Promise.resolve(),
        w.requirementId ? this.requirementsService.get(w.requirementId).then(r => this.requirement.set(r)) : Promise.resolve()
      ]);
    } catch (err) {
      const e = err as HttpErrorResponse;
      if (e?.status === 404) this.notFound.set(true);
      else this.loadError.set(e?.error?.message || 'Could not load this work item.');
    } finally {
      this.loading.set(false);
    }
  }

  private async loadComments() { const w = this.item(); if (w?.id) this.comments.set(await this.workItemsService.comments(w.id)); }
  // ---------- working on it ----------
  private leaveApi = inject(LeaveService);
  team = signal<WorkItemTeam | null>(null);
  people = signal<LeavePerson[]>([]);
  meId = signal('');
  addPerson = signal('');
  teamBusy = signal(false);
  teamError = signal<string | null>(null);
  addablePeople = computed(() => {
    const on = new Set((this.team()?.people ?? []).filter(p => p.role !== 'Logged time').map(p => p.userId));
    return this.people().filter(p => !on.has(p.id));
  });
  countLogged(t: WorkItemTeam) { return t.people.filter(p => p.hours > 0).length; }

  private async loadTeam() { const w = this.item(); if (w?.id) this.team.set(await this.workItemsService.team(w.id)); }
  joinTeam() { return this.teamAction(id => this.workItemsService.addMember(id)); }
  leaveTeam() { return this.teamAction(id => this.workItemsService.removeMember(id, this.meId())); }
  removeFromTeam(userId: string) { return this.teamAction(id => this.workItemsService.removeMember(id, userId)); }
  async addToTeam() {
    const uid = this.addPerson();
    if (!uid) return;
    if (await this.teamAction(id => this.workItemsService.addMember(id, uid))) this.addPerson.set('');
  }
  private async teamAction(action: (id: string) => Promise<WorkItemTeam>) {
    const w = this.item();
    if (!w?.id) return false;
    this.teamBusy.set(true);
    this.teamError.set(null);
    try {
      this.team.set(await action(w.id));
      this.loadHistory();
      return true;
    } catch (err) {
      this.teamError.set((err as HttpErrorResponse)?.error?.message || 'Could not update the team.');
      return false;
    } finally {
      this.teamBusy.set(false);
    }
  }

  private async loadEntries() { const w = this.item(); if (w?.id) this.entries.set(await this.workItemsService.timeEntries(w.id)); }
  private async loadDeps() {
    const w = this.item();
    if (!w?.id) return;
    const d = await this.workItemsService.itemDependencies(w.id);
    this.blockedBy.set(d.blockedBy);
    this.blocks.set(d.blocks);
  }

  async addDependency() {
    const w = this.item(), other = this.depOther();
    if (!w?.id || !other) { this.depError.set('Pick a work item.'); return; }
    this.depBusy.set(true);
    this.depError.set(null);
    try {
      if (this.depRelation() === 'blockedBy') await this.workItemsService.addDependency(other, w.id);
      else await this.workItemsService.addDependency(w.id, other);
      this.depOther.set(null);
      await Promise.allSettled([this.loadDeps(), this.loadHistory()]);
    } catch (err) {
      this.depError.set((err as HttpErrorResponse)?.error?.message || 'Could not add the dependency.');
    } finally {
      this.depBusy.set(false);
    }
  }

  async removeDependency(d: WorkItemDependency) {
    this.removingDepId.set(d.id);
    this.depError.set(null);
    try {
      await this.workItemsService.removeDependency(d.id);
      await Promise.allSettled([this.loadDeps(), this.loadHistory()]);
    } catch (err) {
      this.depError.set((err as HttpErrorResponse)?.error?.message || 'Could not remove the dependency.');
    } finally {
      this.removingDepId.set(null);
    }
  }

  private async loadHistory() { const w = this.item(); if (w?.id) this.history.set(await this.workItemsService.activity(w.id)); }

  // ---------- status ----------
  async changeStatus(status: WorkItemStatus) {
    const w = this.item();
    if (!w?.id || w.status === status) return;
    this.statusBusy.set(true);
    this.actionError.set(null);
    try {
      this.item.set(await this.workItemsService.changeStatus(w.id, status));
      await this.loadHistory();
    } catch (err) {
      this.item.set({ ...w }); // re-render the select with the old value
      this.actionError.set((err as HttpErrorResponse)?.error?.message || 'Could not change the status.');
    } finally {
      this.statusBusy.set(false);
    }
  }

  async remove() {
    const w = this.item();
    if (!w?.id) return;
    if (!confirm(`Delete ${w.code} "${w.title}"? Its comments and time entries are deleted too. This can't be undone.`)) return;
    this.deleting.set(true);
    try {
      await this.workItemsService.delete(w.id);
      this.router.navigate(['/work-items/list']);
    } catch (err) {
      this.actionError.set((err as HttpErrorResponse)?.error?.message || 'Could not delete this work item.');
      this.deleting.set(false);
    }
  }

  // ---------- comments ----------
  /** To the item it was written on, even if another is open by the time it's saved. */
  readonly sendComment = async (body: string, files: File[]) => {
    const id = this.item()!.id!;
    const c = await this.workItemsService.addComment(id, body, files);
    if (this.item()?.id !== id) return;
    this.comments.update(list => [...list, c]);
    this.loadHistory();
  };

  canDelete(ownerId: string | null) { return !ownerId || ownerId === this.me()?.id; }

  async deleteComment(c: WorkItemComment) {
    const w = this.item();
    if (!w?.id || !confirm('Delete this comment?')) return;
    this.deletingCommentId.set(c.id);
    this.commentError.set(null);
    try {
      await this.workItemsService.deleteComment(w.id, c.id);
      this.comments.update(list => list.filter(x => x.id !== c.id));
    } catch (err) {
      this.commentError.set((err as HttpErrorResponse)?.error?.message || 'Could not delete the comment.');
    } finally {
      this.deletingCommentId.set(null);
    }
  }

  // ---------- time ----------
  get logValidation(): string | null {
    const h = this.logHours();
    if (!this.logDate()) return 'Pick a date.';
    if (this.logDate() > this.maxDate) return "You can't log time in the future.";
    const problem = durationProblem(h == null ? null : Number(h));
    if (problem) return problem;
    return null;
  }

  async logTime() {
    const w = this.item();
    if (!w?.id) return;
    const problem = this.logValidation ?? this.acts.missing(w.projectId, this.logActivity());
    if (problem) { this.logError.set(problem); return; }
    this.logging.set(true);
    this.logError.set(null);
    try {
      this.item.set(await this.workItemsService.logTime(w.id, { date: this.logDate(), hours: Number(this.logHours()), note: this.logNote().trim() || null, activityId: this.logActivity() || null }));
      this.logHours.set(null);
      this.logNote.set('');
      await Promise.allSettled([this.loadEntries(), this.loadHistory(), this.loadTeam()]);
    } catch (err) {
      this.logError.set((err as HttpErrorResponse)?.error?.message || 'Could not log time.');
    } finally {
      this.logging.set(false);
    }
  }

  async deleteEntry(e: WorkItemTimeEntry) {
    const w = this.item();
    if (!w?.id || !confirm(`Remove ${fmtHours(e.hours)} logged on ${e.date}?`)) return;
    this.deletingEntryId.set(e.id);
    this.logError.set(null);
    try {
      this.item.set(await this.workItemsService.deleteTimeEntry(w.id, e.id));
      this.entries.update(list => list.filter(x => x.id !== e.id));
      this.loadHistory();
      this.loadTeam();
    } catch (err) {
      this.logError.set((err as HttpErrorResponse)?.error?.message || 'Could not remove the entry.');
    } finally {
      this.deletingEntryId.set(null);
    }
  }

  editEntryId = signal<string | null>(null);
  editHours = signal<number | null>(null);
  editNote = signal('');
  editActivity = signal('');
  logActivity = signal('');
  readonly acts = inject(WorkActivitiesService);
  savingEntry = signal(false);

  startEditEntry(e: WorkItemTimeEntry) {
    this.editEntryId.set(e.id);
    this.editHours.set(e.hours);
    this.editNote.set(e.note ?? '');
    this.editActivity.set(e.activityId ?? '');
    this.logError.set(null);
  }

  async saveEntry(e: WorkItemTimeEntry) {
    const w = this.item(), h = this.editHours();
    if (!w?.id) return;
    const problem = durationProblem(h == null ? null : Number(h)) ?? this.acts.missing(w.projectId, this.editActivity());
    if (problem) { this.logError.set(problem); return; }
    this.savingEntry.set(true);
    this.logError.set(null);
    try {
      this.item.set(await this.workItemsService.updateTimeEntry(w.id, e.id, { hours: Number(h), note: this.editNote().trim() || null, activityId: this.editActivity() || null }));
      this.editEntryId.set(null);
      await Promise.allSettled([this.loadEntries(), this.loadHistory(), this.loadTeam()]);
    } catch (err) {
      this.logError.set((err as HttpErrorResponse)?.error?.message || 'Could not update the entry.');
    } finally {
      this.savingEntry.set(false);
    }
  }

  // ---------- view helpers ----------
  readonly fmtHours = fmtHours;
  priorityLabel(p?: string) { return WORK_ITEM_PRIORITIES.find(x => x.value === p)?.label ?? p ?? ''; }
  statusClass(s?: string) { return 's-' + (s ?? 'To Do').toLowerCase().replace(/\s+/g, '-'); }
  initials(name?: string | null) { return name ? name.trim().split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase() : '?'; }
  criteriaOf(r: Requirement) {
    return r.criteria ?? (r.acceptanceCriteria ?? []).map((text, index) => ({ index, text, verified: false, verifiedAt: null, note: null }));
  }
}
