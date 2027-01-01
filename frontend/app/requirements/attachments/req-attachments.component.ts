import { Component, ElementRef, HostListener, OnDestroy, OnInit, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { EditorFiles } from '../../components/markdown/markdown-editor.component';
import { ATTACHMENT_MAX_BYTES, ATTACHMENTS_MAX_PER_REQUIREMENT, RequirementAttachment, RequirementsService } from '../requirements.service';

/** Raster types shown inline. SVG is left out on purpose: it can carry script. */
export const PREVIEWABLE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/avif']);

/** A saved file, whatever it is attached to. */
export type SavedFile = Omit<RequirementAttachment, 'requirementId'>;

/** Where the files are kept. RequirementsService by default; WorkItemsService has the same methods for work items. */
export interface AttachmentStore {
  attachments(id: string): Promise<SavedFile[]>;
  uploadAttachments(id: string, files: File[]): Promise<SavedFile[]>;
  attachmentBlob(id: string, attachmentId: string): Promise<Blob>;
  deleteAttachment(id: string, attachmentId: string): Promise<void>;
}

/** One row in the list: a saved attachment, or a file chosen but not uploaded yet (staged mode). */
interface Item {
  key: string;
  name: string;
  type: string;
  size: number;
  saved?: SavedFile;
  file?: File;
  /** Object URL of the image, for thumbnails and the viewer. */
  thumb?: string;
  /** Staged mode: a saved attachment marked for removal on save. */
  removing?: boolean;
}

/**
 * Screenshots, images and files on a requirement (or, with another store, a work item). Add by picking, dragging in, or pasting (Ctrl/Cmd+V).
 *
 * - mode "live": every add/remove is sent to the server right away (requirement page).
 * - mode "staged": changes are kept until the parent form saves and calls {@link commit} (create/edit form).
 */
@Component({
  selector: 'app-req-attachments',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './req-attachments.component.html',
  styleUrls: ['./req-attachments.component.scss']
})
export class ReqAttachmentsComponent implements OnInit, OnDestroy, EditorFiles {
  private requirementsService = inject(RequirementsService);

  /** The saved requirement (UUID or code); null while creating a new one. */
  requirementId = input<string | null>(null);
  mode = input<'live' | 'staged'>('live');
  /** View and download only (the role can't change requirements). */
  readonly = input(false);
  /** Set to keep files on something other than a requirement; requirementId is then that thing's id. */
  store = input<AttachmentStore | null>(null);
  /** Only the list of files, for next to an editor that takes them in itself (comments). */
  compact = input(false);
  /** What the files belong to, for the limits text. */
  noun = input('requirement');
  private api = computed<AttachmentStore>(() => this.store() ?? this.requirementsService);

  readonly maxMb = ATTACHMENT_MAX_BYTES / 1024 / 1024;
  readonly maxCount = ATTACHMENTS_MAX_PER_REQUIREMENT;

  items = signal<Item[]>([]);
  /** Images that the description can show, by file name. Not those about to be removed. */
  images = computed<ReadonlyMap<string, string>>(() =>
    new Map(this.items().flatMap(i => i.thumb && !i.removing && this.isImage(i) ? [[i.name, i.thumb] as const] : [])));
  loading = signal(false);
  busy = signal(false);
  error = signal<string | null>(null);
  dragOver = signal(false);
  /** Live mode: the item waiting for delete confirmation. */
  confirmKey = signal<string | null>(null);
  viewing = signal<Item | null>(null);

  private fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
  private urls = new Set<string>();
  private seq = 0;
  private loadedFor: string | null = null;

  constructor() {
    effect(() => {
      const id = this.requirementId();
      untracked(() => { if (id && id !== this.loadedFor) this.load(id); });
    });
  }

  ngOnInit() {
    if (this.compact()) return;
    // After a create whose uploads failed, the form sends the user here with the reason.
    const carried = typeof history !== 'undefined' ? history.state?.attachmentError : null;
    if (typeof carried === 'string') this.error.set(carried);
  }

  ngOnDestroy() { this.urls.forEach(u => URL.revokeObjectURL(u)); }

  /** Count that will exist after saving: kept saved files plus pending ones. */
  private effectiveCount() { return this.items().filter(i => !i.removing).length; }

  /** Pending changes the form still has to send. */
  hasChanges() { return this.items().some(i => i.file || i.removing); }

  private async load(id: string) {
    this.loadedFor = id;
    this.loading.set(true);
    try {
      const list = await this.api().attachments(id);
      this.items.set([...list.map(a => this.fromSaved(a)), ...this.items().filter(i => i.file)]);
      list.filter(a => PREVIEWABLE.has(a.contentType)).forEach(a => this.loadThumb(id, a));
    } catch (err) {
      this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not load attachments.');
    } finally {
      this.loading.set(false);
    }
  }

  private fromSaved(a: SavedFile): Item {
    return { key: a.id, name: a.fileName, type: a.contentType, size: a.sizeBytes, saved: a };
  }

  private async loadThumb(reqId: string, a: SavedFile) {
    try {
      const url = this.track(URL.createObjectURL(await this.api().attachmentBlob(reqId, a.id)));
      this.items.update(list => list.map(i => i.key === a.id ? { ...i, thumb: url } : i));
    } catch { /* the row still shows a file icon */ }
  }

  private track(url: string) { this.urls.add(url); return url; }

  trackKey(_: number, i: Item) { return i.key; }

  isImage(i: Item) { return PREVIEWABLE.has(i.type); }

  icon(i: Item) {
    const t = i.type, n = i.name.toLowerCase();
    if (t.startsWith('image/')) return 'pi-image';
    if (t === 'application/pdf' || n.endsWith('.pdf')) return 'pi-file-pdf';
    if (/\.(xlsx?|csv)$/.test(n) || t.includes('spreadsheet')) return 'pi-file-excel';
    if (/\.(docx?|rtf|odt)$/.test(n) || t.includes('word')) return 'pi-file-word';
    if (t.startsWith('video/')) return 'pi-video';
    return 'pi-file';
  }

  size(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  // ---------- adding ----------

  pick() { this.fileInput()?.nativeElement.click(); }

  onPicked(ev: Event) {
    const el = ev.target as HTMLInputElement;
    this.add(Array.from(el.files ?? []));
    el.value = ''; // picking the same file again should fire change
  }

  onDragOver(ev: DragEvent) {
    if (!ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
    this.dragOver.set(true);
  }

  onDrop(ev: DragEvent) {
    ev.preventDefault();
    this.dragOver.set(false);
    this.add(Array.from(ev.dataTransfer?.files ?? []));
  }

  /**
   * Paste a screenshot anywhere on the page. Text pasted into a field is left alone, even when the clipboard also
   * holds an image of it (Excel and Word put both).
   */
  @HostListener('document:paste', ['$event'])
  onPaste(ev: ClipboardEvent) {
    const files = Array.from(ev.clipboardData?.files ?? []);
    if (this.compact() || ev.defaultPrevented || !files.length || this.viewing()) return;   // the description editor took it
    const t = ev.target as HTMLElement | null;
    const inField = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if (inField && ev.clipboardData?.types.includes('text/plain')) return;
    ev.preventDefault();
    this.add(files);
  }

  /** Pasted screenshots arrive as "image.png"; give them a findable name. */
  private screenshotName(f: File): string {
    if (!/^image\.\w+$/i.test(f.name)) return f.name;
    const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
    const ext = f.name.split('.').pop()!.toLowerCase();
    return `Screenshot ${stamp}.${ext}`;
  }

  /**
   * The description refers to images by file name, so names must be unique here and must be ones the server keeps
   * as they are (its cleanName drops quotes, slashes and control characters, and cuts at 200).
   */
  private withUniqueNames(files: File[]): File[] {
    const taken = new Set(this.items().map(i => i.name));
    return files.map(f => {
      const clean = this.screenshotName(f).replace(/[\u0000-\u001f\u007f"\\/]/g, '').trim() || 'file';
      const dot = clean.lastIndexOf('.');
      const ext = dot > 0 && clean.length - dot <= 12 ? clean.slice(dot) : '';
      const base = clean.slice(0, clean.length - ext.length).slice(0, 180);
      let name = base + ext;
      for (let n = 2; taken.has(name); n++) name = `${base} (${n})${ext}`;
      taken.add(name);
      return name === f.name ? f : new File([f], name, { type: f.type, lastModified: f.lastModified });
    });
  }

  /** Staged files not sent yet, for a parent that uploads them itself; it then calls {@link discard} with what it sent. */
  pendingFiles(): File[] { return this.items().flatMap(i => i.file ? [i.file] : []); }
  discard(files: File[]) {
    this.items.update(list => list.filter(i => !i.file || !files.includes(i.file)));
    this.error.set(null);
  }

  /** Forget everything, for a form that stays open for the next item. */
  clear() { this.items.set([]); this.error.set(null); }

  /** Staged mode: keeps the files that fit the limits until the form saves, and returns them as named here. */
  stage(files: File[]): File[] {
    const ok = this.accept(files);
    if (ok.length) this.items.update(list => [...list, ...ok.map(f => this.fromFile(f))]);
    return ok;
  }

  /** The files within the limits, with unique names; says what was left out. */
  private accept(files: File[]): File[] {
    if (this.readonly() || !files.length) return [];
    this.error.set(null);
    const tooBig = files.filter(f => f.size > ATTACHMENT_MAX_BYTES);
    const empty = files.filter(f => f.size === 0);
    const ok = files.filter(f => f.size > 0 && f.size <= ATTACHMENT_MAX_BYTES);
    const problems: string[] = [];
    if (tooBig.length) problems.push(`${tooBig.map(f => f.name).join(', ')} ${tooBig.length === 1 ? 'is' : 'are'} over ${this.maxMb} MB.`);
    if (empty.length) problems.push(`${empty.map(f => f.name).join(', ')} ${empty.length === 1 ? 'is' : 'are'} empty.`);
    const room = this.maxCount - this.effectiveCount();
    if (ok.length > room) {
      problems.push(room > 0 ? `Only ${room} more file${room === 1 ? '' : 's'} can be added (limit ${this.maxCount}).` : `The limit is ${this.maxCount} attachments.`);
      ok.splice(Math.max(room, 0));
    }
    if (problems.length) this.error.set(problems.join(' '));
    return this.withUniqueNames(ok);
  }

  private async add(files: File[]) {
    if (this.mode() === 'staged' || !this.requirementId()) { this.stage(files); return; }
    const ok = this.accept(files);
    if (!ok.length) return;
    this.busy.set(true);
    try {
      const reqId = this.requirementId()!;
      const saved = await this.api().uploadAttachments(reqId, ok);
      this.items.update(list => [...list, ...saved.map(a => this.fromSaved(a))]);
      saved.filter(a => PREVIEWABLE.has(a.contentType)).forEach(a => this.loadThumb(reqId, a));
    } catch (err) {
      this.error.set(this.uploadError(err));
    } finally {
      this.busy.set(false);
    }
  }

  private fromFile(f: File): Item {
    const type = f.type || 'application/octet-stream';
    return { key: `new-${++this.seq}`, name: f.name, type, size: f.size, file: f,
      thumb: PREVIEWABLE.has(type) ? this.track(URL.createObjectURL(f)) : undefined };
  }

  private uploadError(err: unknown) {
    const e = err as HttpErrorResponse;
    if (e?.status === 413) return `The upload is too large. Each file can be up to ${this.maxMb} MB.`;
    return e?.error?.message || 'Could not upload the files.';
  }

  // ---------- removing ----------

  remove(i: Item) {
    this.error.set(null);
    if (i.file) { this.items.update(list => list.filter(x => x.key !== i.key)); return; }
    if (this.mode() === 'staged') { this.items.update(list => list.map(x => x.key === i.key ? { ...x, removing: true } : x)); return; }
    this.confirmKey.set(i.key);
  }

  undoRemove(i: Item) { this.items.update(list => list.map(x => x.key === i.key ? { ...x, removing: false } : x)); }

  async confirmDelete(i: Item) {
    const reqId = this.requirementId();
    if (!reqId || !i.saved) return;
    this.busy.set(true);
    try {
      await this.api().deleteAttachment(reqId, i.saved.id);
      this.items.update(list => list.filter(x => x.key !== i.key));
      this.confirmKey.set(null);
    } catch (err) {
      this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not remove the attachment.');
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- opening ----------

  async open(i: Item) {
    if (this.isImage(i) && i.thumb) { this.viewing.set(i); return; }
    await this.download(i);
  }

  async download(i: Item) {
    let url = i.thumb;
    try {
      if (!url) {
        const reqId = this.requirementId();
        const blob = i.file ?? (reqId && i.saved ? await this.api().attachmentBlob(reqId, i.saved.id) : null);
        if (!blob) return;
        url = this.track(URL.createObjectURL(blob));
      }
      const a = document.createElement('a');
      a.href = url;
      a.download = i.name; // always save, never navigate: an uploaded HTML/SVG file must not run in this origin
      a.click();
    } catch {
      this.error.set(`Could not download ${i.name}.`);
    }
  }

  /** Esc on the open viewer closes only the viewer, not a panel this sits in. */
  @HostListener('keydown.escape', ['$event'])
  onEscape(ev: Event) { if (this.viewing()) { ev.stopPropagation(); this.closeViewer(); } }

  @HostListener('document:keydown.escape')
  closeViewer() { this.viewing.set(null); }

  // ---------- staged mode ----------

  /**
   * Sends staged changes for a requirement that now exists: removals first, then one upload.
   * Returns null on success or the error to show. On failure, what's left stays staged so saving again retries it.
   */
  async commit(requirementId: string): Promise<string | null> {
    this.busy.set(true);
    try {
      for (const i of this.items().filter(x => x.removing && x.saved)) {
        await this.api().deleteAttachment(requirementId, i.saved!.id);
        this.items.update(list => list.filter(x => x.key !== i.key));
      }
      const pending = this.items().filter(x => x.file);
      if (pending.length) {
        const saved = await this.api().uploadAttachments(requirementId, pending.map(x => x.file!));
        const keys = new Set(pending.map(p => p.key));
        // Keep the local previews for the new rows.
        this.items.update(list => [...list.filter(x => !keys.has(x.key)),
          ...saved.map((a, n) => ({ ...this.fromSaved(a), thumb: pending[n]?.thumb }))]);
      }
      return null;
    } catch (err) {
      const msg = this.uploadError(err);
      this.error.set(msg);
      return msg;
    } finally {
      this.busy.set(false);
    }
  }
}
