import { Component, ElementRef, ViewEncapsulation, computed, inject, input, signal, viewChild } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { renderMarkdown } from './markdown';

/** Renders Markdown text (see markdown.ts: the renderer escapes all input, so its output is safe to trust). */
@Component({
  selector: 'app-markdown-view',
  standalone: true,
  template: `<div class="md-body" [innerHTML]="html()" (click)="onClick($event)"></div>
    <dialog #dlg class="md-zoom" aria-label="Image" (click)="dlg.close()" (close)="zoomed.set(null)" (keydown.escape)="$event.stopPropagation()">
      @if (zoomed(); as url) { <img [src]="url" alt="" /> }
    </dialog>`,
  styleUrls: ['./markdown-view.component.scss'],
  encapsulation: ViewEncapsulation.None
})
export class MarkdownViewComponent {
  private sanitizer = inject(DomSanitizer);
  text = input<string | null | undefined>('');
  /** Attached images that the text may show, by file name (object URLs). */
  images = input<ReadonlyMap<string, string> | null>(null);
  html = computed<SafeHtml>(() => this.sanitizer.bypassSecurityTrustHtml(renderMarkdown(this.text(), this.images())));

  zoomed = signal<string | null>(null);
  private dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');

  onClick(ev: Event) {
    const img = (ev.target as HTMLElement).closest('.md-shot')?.querySelector('img');
    if (!img) return;
    ev.preventDefault();
    this.zoomed.set(img.src);
    this.dlg().nativeElement.showModal();
  }
}
