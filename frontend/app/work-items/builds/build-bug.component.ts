import { Component, inject, input, output, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterModule } from '@angular/router';
import { AuthService } from '../../auth/auth.service';
import { MarkdownEditorComponent } from '../../components/markdown/markdown-editor.component';
import { MarkdownViewComponent } from '../../components/markdown/markdown-view.component';
import { ReqAttachmentsComponent } from '../../requirements/attachments/req-attachments.component';
import { ItemBodyComponent } from '../item-body.component';
import { WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WorkItem, WorkItemPriority, WorkItemStatus, WorkItemsService } from '../work-items.service';
import { BuildBug } from './builds.service';

/** One bug in a build's thread. Its status, assignee and text can be changed in place, by whoever may change work items. */
@Component({
  selector: 'app-build-bug',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, MarkdownEditorComponent, MarkdownViewComponent, ReqAttachmentsComponent, ItemBodyComponent],
  templateUrl: './build-bug.component.html',
  styleUrls: ['./builds.scss']
})
export class BuildBugComponent {
  readonly auth = inject(AuthService);
  protected items = inject(WorkItemsService);

  bug = input.required<BuildBug>();
  /** Everyone work can be given to. */
  users = input<{ id: string; name: string }[]>([]);
  changed = output<BuildBug>();
  deleted = output<BuildBug>();

  readonly statuses = WORK_ITEM_STATUSES;
  readonly priorities = WORK_ITEM_PRIORITIES;

  busy = signal(false);
  error = signal<string | null>(null);
  /** Picked but not saved yet; clearing them puts the old choice back if the server refuses. */
  pendingStatus = signal<WorkItemStatus | null>(null);
  pendingAssignee = signal<string | null | undefined>(undefined);

  editing = signal(false);
  title = signal('');
  description = signal('');
  priority = signal<WorkItemPriority>('P2');
  private files = viewChild(ReqAttachmentsComponent);

  canAssign() { return (this.auth.can('Work Items', 'assign') || this.auth.can('Work Items', 'edit')) && this.auth.canReassign(this.bug().assigneeId); }
  assignee() { const p = this.pendingAssignee(); return p === undefined ? this.bug().assigneeId : p; }
  /** People the role may give it to, and always whoever has it now. */
  people() {
    const g = this.bug(), list = this.users().filter(u => u.id === g.assigneeId || this.auth.canReassign(u.id));
    return !g.assigneeId || list.some(u => u.id === g.assigneeId) ? list : [{ id: g.assigneeId, name: g.assigneeName || 'Unknown user' }, ...list];
  }

  async setStatus(status: WorkItemStatus) {
    this.pendingStatus.set(status);
    await this.run(async () => this.emit(await this.items.changeStatus(this.bug().id, status)), 'Could not change the status.');
    this.pendingStatus.set(null);
  }

  async assign(assigneeId: string | null) {
    this.pendingAssignee.set(assigneeId);
    await this.run(async () => this.emit(this.auth.can('Work Items', 'assign')
      ? (await this.items.bulkUpdate([this.bug().id], { assigneeId })).items[0]
      : await this.update({ assigneeId })), 'Could not assign the bug.');
    this.pendingAssignee.set(undefined);
  }

  async remove() {
    const g = this.bug();
    if (!confirm(`Delete ${g.code} "${g.title}"? Its screenshots, comments and time entries are deleted too. This can't be undone.`)) return;
    await this.run(async () => { await this.items.delete(g.id); this.deleted.emit(g); }, 'Could not delete the bug.');
  }

  // ---------- editing ----------

  edit() {
    const g = this.bug();
    this.title.set(g.title);
    this.description.set(g.description ?? '');
    this.priority.set(g.priority);
    this.error.set(null);
    this.editing.set(true);
  }

  async save() {
    const title = this.title().trim();
    if (this.busy()) return;
    if (!title) { this.error.set('Enter a title.'); return; }
    await this.run(async () => {
      const saved = await this.update({ title, description: this.description().trim() || null, priority: this.priority() });
      const files = this.files();
      const filesError = files?.hasChanges() ? await files.commit(saved.id!) : null;
      this.emit(saved, await this.items.attachments(saved.id!));
      // Stays open, so saving again retries the files.
      if (filesError) this.error.set(`The text was saved, but the files were not: ${filesError}`);
      else this.editing.set(false);
    }, 'Could not save the bug.');
  }

  onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.save(); }
  }

  /** A screenshot pasted outside the description belongs to this bug, not to the new-bug form that listens page-wide. */
  onPaste(e: ClipboardEvent) {
    const list = Array.from(e.clipboardData?.files ?? []);
    if (e.defaultPrevented || !list.length || e.clipboardData?.types.includes('text/plain')) return;
    e.preventDefault();
    this.files()?.stage(list);
  }

  /** The server replaces every field, so start from the item as it is now. */
  private async update(changes: Partial<WorkItem>) {
    return this.items.update(this.bug().id, { ...await this.items.get(this.bug().id), ...changes });
  }

  private emit(w: WorkItem, attachments = this.bug().attachments) {
    this.changed.emit({
      ...this.bug(), title: w.title, description: w.description ?? null, status: w.status!, priority: w.priority!,
      assigneeId: w.assigneeId ?? null, assigneeName: w.assigneeName ?? null, attachments
    });
  }

  private async run(work: () => Promise<void>, fallback: string) {
    this.busy.set(true);
    this.error.set(null);
    try { await work(); } catch (e) { this.error.set((e as HttpErrorResponse)?.error?.message || fallback); } finally { this.busy.set(false); }
  }
}
