import { Component, input, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ReqAttachmentsComponent } from '../../requirements/attachments/req-attachments.component';
import { MarkdownEditorComponent } from '../markdown/markdown-editor.component';

const MAX = 5000;

/** Writes a comment: Markdown, with screenshots pasted in place. The page does the posting through [send]. */
@Component({
  selector: 'app-comment-box',
  standalone: true,
  imports: [FormsModule, MarkdownEditorComponent, ReqAttachmentsComponent],
  template: `
    <div (keydown)="onKey($event)">
      <app-markdown-editor inputId="new-comment" [minHeight]="80" [attachments]="files" [placeholder]="placeholder()"
                           [ngModel]="draft()" (ngModelChange)="draft.set($event)" [disabled]="busy()"></app-markdown-editor>
      <app-req-attachments #files mode="staged" noun="comment" [compact]="true"></app-req-attachments>
      @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
      <div class="row">
        <span>@if (author()) { Posting as <strong>{{ author() }}</strong> }</span>
        <button type="button" (click)="post()" [disabled]="busy() || !canPost()">
          <i class="pi" [class.pi-send]="!busy()" [class.pi-spin]="busy()" [class.pi-spinner]="busy()"></i> Comment</button>
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 8px; font-size: 12px; color: #64748b; }
    .row button { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border: none; border-radius: 8px; background: #4338ca; color: #fff;
      font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
    .row button:disabled { opacity: .5; cursor: default; }
    .error { margin: 8px 0 0; font-size: 12px; color: #b91c1c; }
  `]
})
export class CommentBoxComponent {
  /** Posts it. What was typed stays in the box if this fails. */
  send = input.required<(body: string, files: File[]) => Promise<unknown>>();
  author = input<string | null | undefined>(null);
  placeholder = input('Write a comment… Paste screenshots right here. (Ctrl/⌘ + Enter to post)');

  draft = signal('');
  busy = signal(false);
  error = signal<string | null>(null);
  private files = viewChild.required(ReqAttachmentsComponent);

  /** Text, or just files. */
  canPost() { return !!this.draft().trim() || this.files().pendingFiles().length > 0; }

  onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.post(); }
  }

  async post() {
    if (this.busy() || !this.canPost()) return;
    const files = this.files().pendingFiles();
    const body = this.draft().trim() || (files.length === 1 ? 'Attached a file' : `Attached ${files.length} files`);
    if (body.length > MAX) { this.error.set(`A comment can have at most ${MAX} characters; this one has ${body.length}.`); return; }
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.send()(body, files);
      this.draft.set('');
      this.files().discard(files);
    } catch (err) {
      const e = err as HttpErrorResponse;
      this.error.set(e?.status === 413 ? 'The files are too large to send together. Remove some and try again.' : e?.error?.message || 'Could not post the comment.');
    } finally {
      this.busy.set(false);
    }
  }
}
