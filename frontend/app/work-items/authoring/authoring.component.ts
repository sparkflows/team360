import { Component, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { HmPipe } from '../../components/hm/hm.pipe';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Project, ProjectsService } from '../../projects/projects.service';
import { Requirement, RequirementsService } from '../../requirements/requirements.service';
import { WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WorkItem, WorkItemPriority, WorkItemStatus, WorkItemsService } from '../work-items.service';
import { remainingHours, workload } from '../bulk-assign/bulk-assign.component';
import { parseBreakdown } from './breakdown';
import { MarkdownEditorComponent } from '../../components/markdown/markdown-editor.component';
import { ReqAttachmentsComponent } from '../../requirements/attachments/req-attachments.component';
import { AuthService } from '../../auth/auth.service';
import { environment } from '../../../environments/environment';

type Mode = 'single' | 'batch';

/**
 * Full-page work item authoring: one detailed item, or a rapid breakdown of many (one per line),
 * with the requirement's criteria / existing items and the assignee's load alongside.
 * Signals throughout (the app is zoneless).
 */
@Component({
  selector: 'app-authoring',
  standalone: true,
  imports: [HmPipe, CommonModule, FormsModule, RouterModule, MarkdownEditorComponent, ReqAttachmentsComponent],
  templateUrl: './authoring.component.html',
  styleUrls: ['./authoring.component.scss']
})
export class AuthoringComponent implements OnInit {
  readonly auth = inject(AuthService);
  protected workItemsService = inject(WorkItemsService);
  /** Uploaded after the item itself is created. */
  private files = viewChild(ReqAttachmentsComponent);
  private projectsService = inject(ProjectsService);
  private requirementsService = inject(RequirementsService);
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly statuses = WORK_ITEM_STATUSES;
  readonly priorities = WORK_ITEM_PRIORITIES;

  mode = signal<Mode>('single');
  loading = signal(true);
  loadError = signal<string | null>(null);

  projects = signal<Project[]>([]);
  requirements = signal<Requirement[]>([]);
  items = signal<WorkItem[]>([]);
  users = signal<{ id: string; name: string }[]>([]);
  types = signal<string[]>(['Task', 'Story', 'Bug']);

  // shared fields (both modes)
  projectId = signal<string | null>(null);
  requirementId = signal<string | null>(null);
  type = signal('Task');
  priority = signal<WorkItemPriority>('P2');
  assigneeId = signal<string | null>(null);

  // single mode
  title = signal('');
  description = signal('');
  status = signal<WorkItemStatus>('To Do');
  estimate = signal<number | null>(null);
  startDate = signal('');
  dueDate = signal('');
  blockerIds = signal<string[]>([]);
  blockerPick = signal<string | null>(null);

  // batch mode
  batchText = signal('');

  attempted = signal(false);
  saving = signal(false);
  error = signal<string | null>(null);
  notice = signal<string | null>(null);
  created = signal<WorkItem[]>([]);

  projectRequirements = computed(() => this.requirements().filter(r => r.projectId === this.projectId()));
  requirement = computed(() => this.requirements().find(r => r.id === this.requirementId()) ?? null);
  /** Work items already under the chosen requirement (to avoid duplicating the breakdown). */
  siblings = computed(() => {
    const id = this.requirementId();
    return id ? this.items().filter(w => w.requirementId === id) : [];
  });
  /** Candidates for "blocked by": items in the same project. */
  blockerOptions = computed(() => this.items().filter(w => w.projectId === this.projectId() && !this.blockerIds().includes(w.id!)));
  blockers = computed(() => this.blockerIds().map(id => this.items().find(w => w.id === id)).filter((w): w is WorkItem => !!w));

  rows = computed(() => parseBreakdown(this.batchText()));
  rowProblems = computed(() => this.rows().filter(r => r.problem).length);
  batchHours = computed(() => this.rows().reduce((s, r) => s + (r.estimateHours ?? 0), 0));

  /** Assignee's open load now, and after this item / batch. */
  load = computed(() => {
    const a = this.assigneeId();
    if (!a) return null;
    const now = workload(this.items(), this.users()).get(a) ?? { items: 0, hours: 0 };
    const addItems = this.mode() === 'single' ? (this.status() === 'Done' ? 0 : 1) : this.rows().filter(r => !r.problem).length;
    const addHours = this.mode() === 'single' ? (this.status() === 'Done' ? 0 : Number(this.estimate() ?? 0) || 0) : this.batchHours();
    return { name: this.users().find(u => u.id === a)?.name ?? '', items: now.items, hours: now.hours,
             afterItems: now.items + addItems, afterHours: now.hours + addHours };
  });

  titleError = computed(() => this.attempted() && this.mode() === 'single' && !this.title().trim() ? 'Give the work item a title.' : null);
  projectError = computed(() => this.attempted() && !this.projectId() ? 'Choose a project.' : null);
  datesError = computed(() => this.startDate() && this.dueDate() && this.startDate() > this.dueDate() ? 'Start date must be on or before the due date.' : null);
  estimateError = computed(() => {
    const e = this.estimate();
    return e != null && (e as any) !== '' && (isNaN(Number(e)) || Number(e) < 0) ? "Estimate can't be negative." : null;
  });

  async ngOnInit() {
    const [projects, reqs, items, users, options] = await Promise.allSettled([
      this.projectsService.fetchProjects(), this.requirementsService.list(), this.workItemsService.list(),
      firstValueFrom(this.http.get<any>(`${environment.apiUrl}/users?size=500`)), this.workItemsService.options()
    ]);
    if (projects.status === 'fulfilled') this.projects.set([...projects.value].sort((a, b) => a.name.localeCompare(b.name)));
    else this.loadError.set('Could not load projects. Is the backend running?');
    if (reqs.status === 'fulfilled') this.requirements.set(reqs.value);
    if (items.status === 'fulfilled') this.items.set(items.value);
    if (users.status === 'fulfilled') {
      const list = Array.isArray(users.value) ? users.value : users.value?.content ?? [];
      this.users.set(list.map((u: any) => ({ id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email }))
        .sort((a: any, b: any) => a.name.localeCompare(b.name)));
    }
    if (options.status === 'fulfilled' && options.value.types?.length) this.types.set(options.value.types);

    // ?projectId= / ?requirementId= / ?mode=batch pre-fill
    const q = this.route.snapshot.queryParamMap;
    const r = this.requirements().find(x => x.id === q.get('requirementId') || x.code === q.get('requirementId'));
    const p = this.projects().find(x => x.id === q.get('projectId') || x.code === q.get('projectId'));
    if (r) { this.projectId.set(r.projectId); this.requirementId.set(r.id!); }
    else if (p) this.projectId.set(p.id!);
    if (q.get('mode') === 'batch') this.mode.set('batch');
    this.loading.set(false);
  }

  setProject(id: string | null) {
    this.projectId.set(id);
    if (this.requirementId() && !this.projectRequirements().some(r => r.id === this.requirementId())) this.requirementId.set(null);
    this.blockerIds.set([]); // blockers were picked from the old project's items
  }

  addBlocker() {
    const id = this.blockerPick();
    if (id && !this.blockerIds().includes(id)) this.blockerIds.set([...this.blockerIds(), id]);
    this.blockerPick.set(null);
  }
  removeBlocker(id: string) { this.blockerIds.set(this.blockerIds().filter(x => x !== id)); }

  private base(): Partial<WorkItem> {
    return {
      projectId: this.projectId()!, requirementId: this.requirementId(), type: this.type(), priority: this.priority(),
      assigneeId: this.assigneeId()
    };
  }

  /** Create one item; then add its "blocked by" links (the item stays even if a link is refused). */
  async createSingle(andThen: 'open' | 'another') {
    this.attempted.set(true);
    this.notice.set(null);
    if (this.titleError() || this.projectError() || this.datesError() || this.estimateError()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const est = this.estimate();
      const w = await this.workItemsService.create({
        ...this.base(), title: this.title().trim(), description: this.description().trim() || null, status: this.status(),
        estimateHours: est == null || (est as any) === '' ? null : Number(est),
        startDate: this.startDate() || null, dueDate: this.dueDate() || null
      } as WorkItem);
      const filesError = this.files()?.hasChanges() ? await this.files()!.commit(w.id!) : null;
      const filesNote = filesError ? `${w.code} was created, but its files were not uploaded: ${filesError}` : null;
      const failed: string[] = [];
      for (const b of this.blockers()) {
        try { await this.workItemsService.addDependency(b.id!, w.id!); }
        catch (err) { failed.push(`${b.code}: ${(err as HttpErrorResponse)?.error?.message || 'failed'}`); }
      }
      this.items.update(list => [w, ...list]);
      if (andThen === 'open' && !failed.length) {
        this.router.navigate(['/work-items/item', w.code], filesNote ? { state: { attachmentError: `${filesNote} Add them again below.` } } : {});
        return;
      }
      this.created.update(list => [w, ...list]);
      this.notice.set(`Created ${w.code}` + (failed.length ? `, but some "blocked by" links were refused: ${failed.join('; ')}` : ''));
      if (filesNote) this.error.set(`${filesNote} Add them on its page.`);
      this.files()?.clear();
      // Keep project / requirement / type / priority / assignee for the next one.
      this.title.set(''); this.description.set(''); this.estimate.set(null); this.startDate.set(''); this.dueDate.set('');
      this.status.set('To Do'); this.blockerIds.set([]); this.attempted.set(false);
    } catch (err) {
      this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not create the work item.');
    } finally {
      this.saving.set(false);
    }
  }

  async createBatch() {
    this.attempted.set(true);
    this.notice.set(null);
    if (this.projectError()) return;
    const rows = this.rows();
    if (!rows.length) { this.error.set('Paste or type at least one line.'); return; }
    if (this.rowProblems()) { this.error.set('Fix the highlighted lines first.'); return; }
    this.saving.set(true);
    this.error.set(null);
    try {
      const made = await this.workItemsService.createBatch(rows.map(r => ({ ...this.base(), title: r.title, estimateHours: r.estimateHours } as WorkItem)));
      this.items.update(list => [...made, ...list]);
      this.created.update(list => [...made, ...list]);
      this.notice.set(`Created ${made.length} work item${made.length === 1 ? '' : 's'}`);
      this.batchText.set('');
      this.attempted.set(false);
    } catch (err) {
      this.error.set(((err as HttpErrorResponse)?.error?.message || 'Could not create the work items.') + ' Nothing was created.');
    } finally {
      this.saving.set(false);
    }
  }

  statusClass(s?: string) { return 's-' + (s ?? 'To Do').toLowerCase().replace(/\s+/g, '-'); }
  criteriaOf(r: Requirement) {
    return r.criteria ?? (r.acceptanceCriteria ?? []).map((text, index) => ({ index, text, verified: false, verifiedAt: null, note: null }));
  }
  remaining(w: WorkItem) { return remainingHours(w); }
}
