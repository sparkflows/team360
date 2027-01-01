import { Component, effect, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '../../auth/auth.service';
import { CommentBoxComponent } from '../../components/comment-box/comment-box.component';
import { ItemBodyComponent } from '../../work-items/item-body.component';
import { RequirementComment, RequirementsService } from '../requirements.service';

/** Remarks on a requirement: anyone who can open it can add one, and delete their own. */
@Component({
  selector: 'app-req-comments',
  standalone: true,
  imports: [CommonModule, CommentBoxComponent, ItemBodyComponent],
  template: `
    @if (error()) { <div class="mb-3 text-[13px] text-red-700" role="alert"><i class="pi pi-exclamation-circle"></i> {{ error() }}</div> }
    <ul class="list-none m-0 p-0 flex flex-col gap-4">
      @for (c of comments(); track c.id) {
        <li class="flex gap-3">
          <span class="w-8 h-8 shrink-0 rounded-full bg-indigo-100 text-indigo-700 text-[11px] font-bold flex items-center justify-center">{{ initials(c.authorName) }}</span>
          <div class="min-w-0 flex-1 text-[13px]">
            <div class="flex items-center gap-2 text-[12px] text-slate-400">
              <strong class="text-[13px] text-slate-800">{{ c.authorName || 'Unknown user' }}</strong>
              <span [title]="c.createdAt | date:'full'">{{ c.createdAt | date:'MMM d, h:mm a' }}</span>
              @if (c.authorId && c.authorId === auth.user()?.id) {
                <button type="button" (click)="remove(c)" [disabled]="busy()" class="text-red-600 hover:underline">Delete</button>
              }
            </div>
            <app-item-body class="mt-0.5" [store]="requirements" [itemId]="requirementId()" [text]="c.body" [files]="c.files"></app-item-body>
          </div>
        </li>
      } @empty { @if (loaded()) { <li class="text-[13px] text-slate-400">No comments yet. Add progress, questions or blockers here so everyone on the project can see them.</li> } }
    </ul>
    <div class="mt-4">
      <app-comment-box [send]="send" [author]="auth.user()?.name"></app-comment-box>
    </div>
  `
})
export class ReqCommentsComponent {
  readonly requirementId = input.required<string>();
  readonly auth = inject(AuthService);
  protected requirements = inject(RequirementsService);

  comments = signal<RequirementComment[]>([]);
  loaded = signal(false);
  busy = signal(false);
  error = signal<string | null>(null);

  constructor() { effect(() => { this.load(this.requirementId()); }); }

  private async load(id: string) {
    this.loaded.set(false);
    this.comments.set([]);
    try {
      const list = await this.requirements.comments(id);
      if (id === this.requirementId()) { this.comments.set(list); this.loaded.set(true); }
    } catch (e) { this.fail(e, 'Could not load the comments.'); }
  }

  /** To the requirement it was written on, even if another is open by the time it's saved. */
  readonly send = async (body: string, files: File[]) => {
    const id = this.requirementId();
    const c = await this.requirements.addComment(id, body, files);
    if (id === this.requirementId()) this.comments.update(l => [...l, c]);
  };

  async remove(c: RequirementComment) {
    if (!confirm('Delete this comment?')) return;
    await this.run(async () => {
      await this.requirements.deleteComment(this.requirementId(), c.id);
      this.comments.update(l => l.filter(x => x.id !== c.id));
    }, 'Could not delete the comment.');
  }

  initials(n: string | null) { return (n ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]!.toUpperCase()).join('') || '?'; }

  private async run(work: () => Promise<void>, fallback: string) {
    this.busy.set(true);
    this.error.set(null);
    try { await work(); } catch (e) { this.fail(e, fallback); } finally { this.busy.set(false); }
  }

  private fail(e: unknown, fallback: string) { this.error.set((e as HttpErrorResponse)?.error?.message || fallback); }
}
