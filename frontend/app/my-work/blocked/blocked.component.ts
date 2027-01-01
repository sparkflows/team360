import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { MdTextPipe } from '../../components/markdown/md-text.pipe';
import { WorkItemComment, WorkItemStatus, WorkItemsService } from '../../work-items/work-items.service';
import { MyWorkItem, MyWorkService } from '../my-work.service';
import * as F from '../my-work-format';

/**
 * What stops me (flagged Blocked, or waiting on unfinished dependencies) and who is waiting on me.
 * A blocker's "reason" is the item's latest comment; flagging one posts the reason as a comment.
 */
@Component({
  selector: 'app-blocked',
  standalone: true,
  imports: [MdTextPipe, CommonModule, FormsModule, RouterModule],
  templateUrl: './blocked.component.html',
  styleUrls: ['./blocked.component.scss']
})
export class BlockedComponent implements OnInit {
  private myWork = inject(MyWorkService);
  private workItems = inject(WorkItemsService);

  readonly F = F;

  items = signal<MyWorkItem[]>([]);
  latestNote = signal<Map<string, WorkItemComment>>(new Map());
  loading = signal(true);
  loadError = signal<string | null>(null);
  busy = signal<string | null>(null);
  error = signal<{ id: string; message: string } | null>(null);

  noteFor = signal<string | null>(null);
  noteText = signal('');
  flagItem = signal('');
  flagReason = signal('');

  open = computed(() => this.items().filter(i => i.status !== 'Done'));
  flagged = computed(() => this.sorted(this.open().filter(i => i.status === 'Blocked')));
  waiting = computed(() => this.sorted(this.open().filter(i => i.status !== 'Blocked' && i.waitingOn.length > 0)));
  holdingUp = computed(() => this.open().filter(i => i.blocking.length > 0)
    .sort((a, b) => b.blocking.length - a.blocking.length || a.priority.localeCompare(b.priority)));
  flaggable = computed(() => this.open().filter(i => i.status !== 'Blocked'));
  /** Distinct items (anyone's) waiting on something of mine. */
  peopleWaiting = computed(() => new Set(this.holdingUp().flatMap(i => i.blocking.map(b => b.id))).size);

  async ngOnInit() {
    await this.load();
  }

  async load() {
    try {
      this.items.set(await this.myWork.items());
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load your work.'));
    } finally {
      this.loading.set(false);
    }
    await this.loadNotes();
  }

  /** Latest comment per blocked item: usually the reason. Blocked lists are short, so one call per item is fine. */
  private async loadNotes() {
    const targets = [...this.flagged(), ...this.waiting()];
    const results = await Promise.allSettled(targets.map(i => this.workItems.comments(i.id)));
    const m = new Map<string, WorkItemComment>();
    results.forEach((r, n) => {
      if (r.status === 'fulfilled' && r.value.length) m.set(targets[n].id, r.value[r.value.length - 1]);
    });
    this.latestNote.set(m);
  }

  async setStatus(item: MyWorkItem, status: WorkItemStatus) {
    await this.run(item.id, () => this.workItems.changeStatus(item.id, status));
  }

  openNote(item: MyWorkItem) {
    this.noteFor.set(this.noteFor() === item.id ? null : item.id);
    this.noteText.set('');
  }

  async addNote(item: MyWorkItem) {
    const body = this.noteText().trim();
    if (!body) return;
    const ok = await this.run(item.id, () => this.workItems.addComment(item.id, body));
    if (ok) this.noteFor.set(null);
  }

  /** Comment first, so a failed status change doesn't leave a reason without a blocker (the reverse is worse). */
  async flag() {
    const id = this.flagItem(), reason = this.flagReason().trim();
    if (!id) { this.error.set({ id: 'flag', message: 'Choose the blocked work item.' }); return; }
    if (!reason) { this.error.set({ id: 'flag', message: 'Say what is blocking it, so others can help.' }); return; }
    const ok = await this.run('flag', async () => {
      await this.workItems.addComment(id, `Blocked: ${reason}`);
      await this.workItems.changeStatus(id, 'Blocked');
    });
    if (ok) { this.flagItem.set(''); this.flagReason.set(''); }
  }

  private async run(id: string, action: () => Promise<unknown>) {
    this.busy.set(id);
    this.error.set(null);
    try {
      await action();
      await this.load();
      return true;
    } catch (err) {
      this.error.set({ id, message: F.errorMessage(err) });
      return false;
    } finally {
      this.busy.set(null);
    }
  }

  private sorted(list: MyWorkItem[]) {
    return [...list].sort((a, b) => a.priority.localeCompare(b.priority) || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
  }

  /** "3h ago", "2d ago". */
  ago(dt: string) {
    const mins = Math.max(0, Math.round((Date.now() - new Date(dt).getTime()) / 60000));
    if (mins < 60) return `${mins}m ago`;
    if (mins < 60 * 24) return `${Math.round(mins / 60)}h ago`;
    return `${Math.round(mins / 1440)}d ago`;
  }
}
