import { Component, effect, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '../../auth/auth.service';
import { RequirementComment, RequirementsService } from '../requirements.service';

/** Remarks on a requirement: anyone who can open it can add one, and delete their own. */
@Component({
  selector: 'app-req-comments',
  standalone: true,
  imports: [CommonModule, FormsModule],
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
            <p class="m-0 mt-0.5 text-slate-700 whitespace-pre-wrap break-words">{{ c.body }}</p>
          </div>
        </li>
      } @empty { @if (loaded()) { <li class="text-[13px] text-slate-400">No comments yet. Add progress, questions or blockers here so everyone on the project can see them.</li> } }
    </ul>
    <div class="mt-4">
      <textarea rows="3" maxlength="5000" [ngModel]="draft()" (ngModelChange)="draft.set($event)" (keydown)="onKey($event)"
                placeholder="Write a comment… (Ctrl/⌘ + Enter to post)" aria-label="New comment"
                class="w-full px-3 py-2 border border-slate-200 rounded-md text-[13px] text-slate-800"></textarea>
      <div class="mt-1 flex items-center justify-between text-[12px] text-slate-500">
        <span>Posting as <strong>{{ auth.user()?.name }}</strong></span>
        <button type="button" (click)="post()" [disabled]="busy() || !draft().trim()" class="px-3 py-1.5 rounded-md bg-indigo-600 text-white font-bold disabled:opacity-50">
          <i class="pi text-[11px]" [ngClass]="busy() ? 'pi-spin pi-spinner' : 'pi-send'"></i> Comment</button>
      </div>
    </div>
  `
})
export class ReqCommentsComponent {
  readonly requirementId = input.required<string>();
  readonly auth = inject(AuthService);
  private requirements = inject(RequirementsService);

  comments = signal<RequirementComment[]>([]);
  loaded = signal(false);
  draft = signal('');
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

  async post() {
    const body = this.draft().trim(), id = this.requirementId();
    if (!body || this.busy()) return;
    await this.run(async () => {
      const c = await this.requirements.addComment(id, body);
      this.comments.update(l => [...l, c]);
      this.draft.set('');
    }, 'Could not post the comment.');
  }

  async remove(c: RequirementComment) {
    if (!confirm('Delete this comment?')) return;
    await this.run(async () => {
      await this.requirements.deleteComment(this.requirementId(), c.id);
      this.comments.update(l => l.filter(x => x.id !== c.id));
    }, 'Could not delete the comment.');
  }

  onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.post(); }
  }

  initials(n: string | null) { return (n ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]!.toUpperCase()).join('') || '?'; }

  private async run(work: () => Promise<void>, fallback: string) {
    this.busy.set(true);
    this.error.set(null);
    try { await work(); } catch (e) { this.fail(e, fallback); } finally { this.busy.set(false); }
  }

  private fail(e: unknown, fallback: string) { this.error.set((e as HttpErrorResponse)?.error?.message || fallback); }
}
