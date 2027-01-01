import { Component, OnDestroy, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { attachedImageNames } from '../components/markdown/markdown';
import { MarkdownViewComponent } from '../components/markdown/markdown-view.component';
import { AttachmentStore, PREVIEWABLE, SavedFile } from '../requirements/attachments/req-attachments.component';
import { WorkItemsService } from './work-items.service';

/**
 * A description or comment with its attached images in place. Given [files], the ones the text doesn't show follow
 * below it: images as pictures, anything else as a download. Without [files], they're looked up only if the text needs them.
 */
@Component({
  selector: 'app-item-body',
  standalone: true,
  imports: [MarkdownViewComponent],
  template: `
    @if (text()) { <app-markdown-view [text]="text()" [images]="images()"></app-markdown-view> }
    @if (rest().length) {
      <div class="rest">
        @for (f of rest(); track f.id) {
          @if (urls().get(f.id); as url) {
            <button type="button" class="shot" [class.full]="full() === f.id" (click)="full.set(full() === f.id ? null : f.id)"
                    [title]="full() === f.id ? 'Shrink' : 'Show full size'"><img [src]="url" [alt]="f.fileName" /></button>
          } @else {
            <button type="button" class="file" (click)="download(f)"><i class="pi pi-paperclip"></i> {{ f.fileName }}</button>
          }
        }
      </div>
    }
    @if (error()) { <p class="error">{{ error() }}</p> }
  `,
  styles: [`
    :host { display: block; }
    .rest { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px; align-items: flex-start; }
    .shot { padding: 0; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; overflow: hidden; cursor: zoom-in; max-width: min(100%, 560px); }
    .shot img { display: block; max-width: 100%; max-height: 320px; }
    .shot.full { cursor: zoom-out; max-width: 100%; } .shot.full img { max-height: none; }
    .file { border: 1px solid #e2e8f0; border-radius: 8px; background: #fff; padding: 7px 12px; font: inherit; font-size: 12px; color: #4338ca; cursor: pointer; }
    .error { margin: 6px 0 0; font-size: 12px; color: #b91c1c; }
  `]
})
export class ItemBodyComponent implements OnDestroy {
  private workItems = inject(WorkItemsService);
  /** Where the files are: work items by default; itemId is then that thing's id. */
  store = input<AttachmentStore | null>(null);
  private get api(): AttachmentStore { return this.store() ?? this.workItems; }
  itemId = input.required<string>();
  text = input<string | null | undefined>(null);
  files = input<SavedFile[] | null>(null);

  private loaded = signal<SavedFile[]>([]);
  /** Object URLs of the images, by file id. */
  urls = signal<ReadonlyMap<string, string>>(new Map());
  private inText = computed(() => attachedImageNames(this.text()));
  images = computed(() => new Map(this.loaded().flatMap(f => this.urls().has(f.id) ? [[f.fileName, this.urls().get(f.id)!] as const] : [])));
  rest = computed(() => (this.files() ?? []).filter(f => !(this.inText().has(f.fileName) && PREVIEWABLE.has(f.contentType))));
  full = signal<string | null>(null);
  error = signal<string | null>(null);
  /** Changes when another item is shown (or this is destroyed), so late answers are dropped. */
  private run = 0;

  constructor() {
    effect(() => {
      const id = this.itemId(), files = this.files(), names = this.inText();
      untracked(() => this.load(id, files, names));
    });
  }
  ngOnDestroy() { this.reset(); }

  private reset() {
    this.run++;
    this.urls().forEach(u => URL.revokeObjectURL(u));
    this.urls.set(new Map());
  }

  private async load(id: string, files: SavedFile[] | null, names: Set<string>) {
    this.reset();
    const run = this.run;
    this.loaded.set(files ?? []);
    this.error.set(null);
    if (!files) {
      if (!names.size) return;
      try { files = (await this.api.attachments(id)).filter(f => names.has(f.fileName)); } catch { return; /* the text shows the image's name */ }
      if (run !== this.run) return;
      this.loaded.set(files);
    }
    files.filter(f => PREVIEWABLE.has(f.contentType)).forEach(async f => {
      try {
        const blob = await this.api.attachmentBlob(id, f.id);
        if (run === this.run) this.urls.update(u => new Map(u).set(f.id, URL.createObjectURL(blob)));
      } catch { /* it stays a download link, or its name in the text */ }
    });
  }

  async download(f: SavedFile) {
    this.error.set(null);
    try {
      const url = URL.createObjectURL(await this.api.attachmentBlob(this.itemId(), f.id));
      const a = document.createElement('a');
      a.href = url;
      a.download = f.fileName;   // always save, never navigate: an uploaded HTML file must not run in this origin
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch { this.error.set(`Could not download ${f.fileName}.`); }
  }
}
