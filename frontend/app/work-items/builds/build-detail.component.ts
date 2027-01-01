import { Component, ElementRef, OnDestroy, inject, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { Subscription, firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../auth/auth.service';
import { ReqAttachmentsComponent } from '../../requirements/attachments/req-attachments.component';
import { WORK_ITEM_PRIORITIES, WorkItemPriority } from '../work-items.service';
import { MarkdownEditorComponent } from '../../components/markdown/markdown-editor.component';
import { BuildBugComponent } from './build-bug.component';
import { BuildFormComponent } from './build-form.component';
import { BUILD_STATUSES, Build, BuildBug, BuildInput, BuildStatus, BuildsService } from './builds.service';

/**
 * One build as a thread, like a GitHub issue: its notes, then each bug in the order it was logged, then the box for the
 * next one (title, description, pasted screenshots).
 */
@Component({
  selector: 'app-build-detail',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, BuildFormComponent, ReqAttachmentsComponent, MarkdownEditorComponent, BuildBugComponent],
  templateUrl: './build-detail.component.html',
  styleUrls: ['./builds.scss']
})
export class BuildDetailComponent implements OnDestroy {
  readonly auth = inject(AuthService);
  private api = inject(BuildsService);
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly statuses = BUILD_STATUSES;
  readonly priorities = WORK_ITEM_PRIORITIES;

  build = signal<Build | null>(null);
  bugs = signal<BuildBug[]>([]);
  /** For the assignee menus. */
  users = signal<{ id: string; name: string }[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  error = signal<string | null>(null);
  busy = signal(false);

  editing = signal(false);
  /** The question what to do with its bugs is open. */
  deleting = signal(false);
  form = signal<BuildInput>({ version: '', environment: '', sourceRef: '', notes: '' });

  // quick bug
  title = signal('');
  description = signal('');
  priority = signal<WorkItemPriority>('P2');
  saving = signal(false);
  bugError = signal<string | null>(null);
  lastSaved = signal<BuildBug | null>(null);
  private files = viewChild(ReqAttachmentsComponent);
  private titleInput = viewChild<ElementRef<HTMLInputElement>>('titleInput');

  private sub: Subscription;
  constructor() { this.sub = this.route.paramMap.subscribe(p => this.load(p.get('id')!)); this.loadUsers(); }
  ngOnDestroy() { this.sub.unsubscribe(); }

  async load(id: string) {
    this.loading.set(true);
    this.loadError.set(null);
    this.deleting.set(false);
    this.build.set(null);
    try {
      const [b, bugs] = await Promise.all([this.api.get(id), this.api.bugs(id)]);
      this.bugs.set(bugs);
      this.build.set(b);
    } catch (err) {
      this.loadError.set((err as HttpErrorResponse)?.error?.message || 'Could not load this build.');
    } finally {
      this.loading.set(false);
    }
  }

  /** Without them the menus still show who has each bug. */
  private async loadUsers() {
    try {
      const r = await firstValueFrom(this.http.get<any>(`${environment.apiUrl}/users?size=500`));
      const list: any[] = Array.isArray(r) ? r : r?.content ?? [];
      this.users.set(list.map(u => ({ id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email }))
        .sort((a, b) => a.name.localeCompare(b.name)));
    } catch { /* see above */ }
  }

  replaceBug(bug: BuildBug) { this.bugs.update(list => list.map(b => b.id === bug.id ? bug : b)); }
  dropBug(bug: BuildBug) {
    this.bugs.update(list => list.filter(b => b.id !== bug.id));
    if (this.lastSaved()?.id === bug.id) this.lastSaved.set(null);
  }

  openCount() { return this.bugs().filter(b => b.status !== 'Done').length; }

  // ---------- quick bug ----------

  jumpToForm() { this.titleInput()?.nativeElement.focus(); }

  onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.addBug(); }
  }

  async addBug() {
    const b = this.build();
    if (!b || this.saving()) return;
    const title = this.title().trim();
    if (!title) { this.bugError.set('Enter a title.'); this.titleInput()?.nativeElement.focus(); return; }
    const files = this.files()?.pendingFiles() ?? [];
    this.saving.set(true);
    this.bugError.set(null);
    this.lastSaved.set(null);
    try {
      const bug = await this.api.addBug(b.id, { title, description: this.description(), priority: this.priority(), files });
      this.bugs.update(list => [...list, bug]);
      this.lastSaved.set(bug);
      this.title.set('');
      this.description.set('');
      this.priority.set('P2');
      this.files()?.discard(files);
    } catch (err) {
      // Everything typed stays, so saving again retries it.
      const e = err as HttpErrorResponse;
      this.bugError.set(e?.status === 413 ? 'The screenshots are too large to send together. Remove some and try again.'
        : e?.error?.message || 'Could not save the bug.');
    } finally {
      this.saving.set(false);
      setTimeout(() => this.titleInput()?.nativeElement.focus());   // after the fields are enabled again
    }
  }

  // ---------- the build ----------

  edit() {
    const b = this.build()!;
    this.form.set({ version: b.version, environment: b.environment ?? '', sourceRef: b.sourceRef ?? '', notes: b.notes ?? '' });
    this.error.set(null);
    this.editing.set(true);
  }

  async saveEdit() { if (await this.change(this.form())) this.editing.set(false); }
  setStatus(status: BuildStatus) {
    const before = this.build()!;
    const done = this.change({ status });
    this.build.set({ ...before, status });   // shown right away, so a refusal visibly puts the select back
    return done;
  }

  private async change(changes: Partial<BuildInput & { status: BuildStatus }>) {
    const b = this.build();
    if (!b || this.busy()) return false;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.build.set(await this.api.update(b.id, changes));
      return true;
    } catch (err) {
      this.build.set(b);
      this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not save the build.');
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async remove(withBugs: boolean) {
    const b = this.build();
    if (!b || this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.delete(b.id, withBugs);
      this.router.navigate(['/work-items/builds']);
    } catch (err) {
      this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not delete the build.');
      this.busy.set(false);
    }
  }
}
