import { Component, ViewEncapsulation, computed, inject, input } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { renderMarkdown } from './markdown';

/** Renders Markdown text (see markdown.ts: the renderer escapes all input, so its output is safe to trust). */
@Component({
  selector: 'app-markdown-view',
  standalone: true,
  template: `<div class="md-body" [innerHTML]="html()"></div>`,
  styleUrls: ['./markdown-view.component.scss'],
  encapsulation: ViewEncapsulation.None
})
export class MarkdownViewComponent {
  private sanitizer = inject(DomSanitizer);
  text = input<string | null | undefined>('');
  html = computed<SafeHtml>(() => this.sanitizer.bypassSecurityTrustHtml(renderMarkdown(this.text())));
}
