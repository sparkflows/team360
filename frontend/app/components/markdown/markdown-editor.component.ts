import { Component, ElementRef, Signal, forwardRef, input, signal, viewChild } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { attachmentImage } from './markdown';
import { MarkdownViewComponent } from './markdown-view.component';

/** Keeps the files added to the text (the form's attachments component). */
export interface EditorFiles {
  /** Images that can be shown in the text: file name -> object URL. */
  images: Signal<ReadonlyMap<string, string>>;
  /** Takes the files it can and returns them under their final, unique names. */
  stage(files: File[]): File[];
}

interface Tool { id: string; title: string; path: string; run: () => void; }

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = IS_MAC ? '⌘' : 'Ctrl+';

/** Matches the list marker at the start of a line: indent, marker, and for numbered lists the number and delimiter. */
const LIST_MARK = /^(\s*)(?:([-*+]) \[[ xX]\] |([-*+]) |(\d+)([.)]) )/;

/**
 * A Markdown editor with Write / Preview tabs and a formatting toolbar, styled after GitHub's comment box.
 * Works with [(ngModel)] / formControl. Edits go through execCommand('insertText') so the browser's undo
 * (Ctrl/Cmd+Z and the toolbar's undo) still works after toolbar actions.
 *
 * With [attachments] set, files can be pasted, dropped or picked: they're handed to that component, and images also
 * go into the text at the caret, like on GitHub.
 */
@Component({
  selector: 'app-markdown-editor',
  standalone: true,
  imports: [MarkdownViewComponent],
  templateUrl: './markdown-editor.component.html',
  styleUrls: ['./markdown-editor.component.scss'],
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => MarkdownEditorComponent), multi: true }]
})
export class MarkdownEditorComponent implements ControlValueAccessor {
  placeholder = input('Type your description here…');
  inputId = input<string | null>(null);
  maxLength = input<number | null>(null);
  attachments = input<EditorFiles | null>(null);
  /** Height of the writing area (and the preview), in px. */
  minHeight = input(200);

  tab = signal<'write' | 'preview'>('write');
  value = signal('');
  disabled = signal(false);
  dragOver = signal(false);

  private ta = viewChild.required<ElementRef<HTMLTextAreaElement>>('ta');
  private fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
  private onChange: (v: string) => void = () => {};
  private onTouched: () => void = () => {};

  readonly groups: Tool[][] = [
    [
      { id: 'heading', title: 'Heading', path: 'M6 4v16M18 4v16M6 12h12', run: () => this.linePrefix(() => '### ') },
      { id: 'bold', title: `Bold (${MOD}B)`, path: 'M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z', run: () => this.wrap('**', '**', 'bold text') },
      { id: 'italic', title: `Italic (${MOD}I)`, path: 'M19 4h-9M14 20H5M15 4 9 20', run: () => this.wrap('_', '_', 'italic text') },
      { id: 'quote', title: 'Quote', path: 'M17 6H3M21 12H8M21 18H8M3 12v6', run: () => this.linePrefix(() => '> ') },
      { id: 'code', title: `Code (${MOD}E)`, path: 'm16 18 6-6-6-6M8 6l-6 6 6 6', run: () => this.code() },
      { id: 'link', title: `Link (${MOD}K)`, path: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71', run: () => this.link() }
    ],
    [
      { id: 'ul', title: 'Bulleted list', path: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01', run: () => this.linePrefix(() => '- ') },
      { id: 'ol', title: 'Numbered list', path: 'M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1', run: () => this.linePrefix(n => `${n + 1}. `) },
      { id: 'task', title: 'Task list', path: 'm3 17 2 2 4-4M3 7l2 2 4-4M13 6h8M13 12h8M13 18h8', run: () => this.linePrefix(() => '- [ ] ') }
    ],
    [
      { id: 'undo', title: `Undo (${MOD}Z)`, path: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11', run: () => this.exec('undo') }
    ]
  ];

  // ---------- ControlValueAccessor ----------
  writeValue(v: string | null) { this.value.set(v ?? ''); }
  registerOnChange(fn: (v: string) => void) { this.onChange = fn; }
  registerOnTouched(fn: () => void) { this.onTouched = fn; }
  setDisabledState(d: boolean) { this.disabled.set(d); }

  onInput(ev: Event) {
    const v = (ev.target as HTMLTextAreaElement).value;
    this.value.set(v);
    this.onChange(v);
  }
  onBlur() { this.onTouched(); }

  show(tab: 'write' | 'preview') {
    this.tab.set(tab);
    if (tab === 'write') setTimeout(() => this.ta().nativeElement.focus());
  }

  runTool(t: Tool) {
    if (this.disabled()) return;
    if (this.tab() !== 'write') this.tab.set('write');
    t.run();
  }

  // ---------- keyboard ----------
  onKeydown(ev: KeyboardEvent) {
    const mod = IS_MAC ? ev.metaKey : ev.ctrlKey;
    if (mod && !ev.shiftKey && !ev.altKey) {
      const k = ev.key.toLowerCase();
      const act = k === 'b' ? () => this.wrap('**', '**', 'bold text') : k === 'i' ? () => this.wrap('_', '_', 'italic text')
        : k === 'k' ? () => this.link() : k === 'e' ? () => this.code() : null;
      if (act) { ev.preventDefault(); act(); }
      return;
    }
    if (ev.key === 'Enter' && !ev.shiftKey && !mod && !ev.isComposing) this.continueList(ev);
  }

  /** Enter inside a list item starts the next item; Enter on an empty item ends the list. */
  private continueList(ev: KeyboardEvent) {
    const ta = this.ta().nativeElement;
    const { selectionStart: s, selectionEnd: e, value } = ta;
    if (s !== e) return;
    const lineStart = value.lastIndexOf('\n', s - 1) + 1;
    const before = value.slice(lineStart, s);
    const m = before.match(LIST_MARK);
    if (!m) return;
    ev.preventDefault();
    const lineEnd = value.indexOf('\n', s) === -1 ? value.length : value.indexOf('\n', s);
    if (before.length === m[0].length && !value.slice(s, lineEnd).trim()) {
      this.replace(lineStart, lineEnd, '', 0, 0); // empty item: drop the marker and leave the list
      return;
    }
    const next = m[2] ? `${m[2]} [ ] ` : m[3] ? `${m[3]} ` : `${+m[4] + 1}${m[5]} `;
    const ins = `\n${m[1]}${next}`;
    this.replace(s, s, ins, ins.length, ins.length);
  }

  // ---------- editing primitives ----------

  /**
   * Replace [start, end) with text, then select [text-relative selStart, selEnd).
   * execCommand keeps the native undo stack; setRangeText is the fallback where it's unavailable.
   */
  private replace(start: number, end: number, text: string, selStart: number, selEnd: number) {
    const ta = this.ta().nativeElement;
    ta.focus();
    ta.setSelectionRange(start, end);
    // Still hidden when files are dropped on the preview: it can't take focus, and execCommand would edit another field.
    const ok = document.activeElement !== ta ? false : text ? document.execCommand('insertText', false, text) : (start === end || document.execCommand('delete'));
    if (!ok) {
      ta.setRangeText(text, start, end, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    ta.setSelectionRange(start + selStart, start + selEnd);
  }

  private exec(cmd: 'undo') {
    this.ta().nativeElement.focus();
    document.execCommand(cmd);
  }

  /** Wrap the selection (or a placeholder) in before/after; if it's already wrapped, unwrap it. */
  private wrap(before: string, after: string, placeholder: string) {
    const ta = this.ta().nativeElement;
    const { selectionStart: s, selectionEnd: e, value } = ta;
    const sel = value.slice(s, e);
    if (s >= before.length && value.slice(s - before.length, s) === before && value.slice(e, e + after.length) === after) {
      this.replace(s - before.length, e + after.length, sel, 0, sel.length);
      return;
    }
    const body = sel || placeholder;
    this.replace(s, e, before + body + after, before.length, before.length + body.length);
  }

  /** Add a prefix to every selected line, or remove it if every line already has it. */
  private linePrefix(prefix: (n: number) => string) {
    const ta = this.ta().nativeElement;
    const { selectionStart: s, value } = ta;
    let e = ta.selectionEnd;
    if (e > s && value[e - 1] === '\n') e--;
    const ls = value.lastIndexOf('\n', s - 1) + 1;
    const le = value.indexOf('\n', e) === -1 ? value.length : value.indexOf('\n', e);
    const lines = value.slice(ls, le).split('\n');
    const has = lines.every((l, n) => l.startsWith(prefix(n)));
    const out = has
      ? lines.map((l, n) => l.slice(prefix(n).length))
      : lines.map((l, n) => prefix(n) + l.replace(LIST_MARK, '$1').replace(/^(\s*)(#{1,6} |> )/, '$1'));
    const text = out.join('\n');
    // One empty line: leave the caret after the new marker. Otherwise keep the lines selected.
    if (lines.length === 1 && !lines[0].trim() && !has) this.replace(ls, le, text, text.length, text.length);
    else this.replace(ls, le, text, 0, text.length);
  }

  private code() {
    const ta = this.ta().nativeElement;
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (sel.includes('\n')) this.wrap('```\n', '\n```', '');
    else this.wrap('`', '`', 'code');
  }

  private link() {
    const ta = this.ta().nativeElement;
    const { selectionStart: s, selectionEnd: e, value } = ta;
    const sel = value.slice(s, e);
    if (/^https?:\/\/\S+$/.test(sel)) {
      this.replace(s, e, `[](${sel})`, 1, 1); // caret in the label
      return;
    }
    const label = sel || 'link text';
    const text = `[${label}](url)`;
    this.replace(s, e, text, label.length + 3, label.length + 6); // select "url"
  }

  // ---------- files ----------
  pickFiles() { this.fileInput()?.nativeElement.click(); }

  onPicked(ev: Event) {
    const el = ev.target as HTMLInputElement;
    const list = Array.from(el.files ?? []);
    el.value = '';
    this.addFiles(list);
  }

  onDragOver(ev: DragEvent) {
    if (!this.attachments() || this.disabled() || !ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
    this.dragOver.set(true);
  }

  onDrop(ev: DragEvent) {
    if (!this.attachments() || this.disabled() || !ev.dataTransfer?.files.length) return;
    ev.preventDefault();
    this.dragOver.set(false);
    this.addFiles(Array.from(ev.dataTransfer.files));
  }

  /** Text wins when the clipboard has both (Excel and Word add a picture of the copied cells or text). */
  onPaste(ev: ClipboardEvent) {
    const list = Array.from(ev.clipboardData?.files ?? []);
    if (!this.attachments() || !list.length || ev.clipboardData?.types.includes('text/plain')) return;
    ev.preventDefault();   // also tells the attachments component's page-wide paste listener to leave it
    this.addFiles(list);
  }

  private addFiles(list: File[]) {
    const target = this.attachments();
    if (!target || !list.length) return;
    const added = target.stage(list);
    const shown = target.images();
    const lines = added.filter(f => shown.has(f.name)).map(f => attachmentImage(f.name));
    if (!lines.length) return;
    this.tab.set('write');
    const { selectionStart: s, selectionEnd: e, value } = this.ta().nativeElement;
    // On a line of its own, unless the caret is on an empty line or right after a list marker.
    const before = value.slice(value.lastIndexOf('\n', s - 1) + 1, s);
    const text = (before.replace(LIST_MARK, '').trim() ? '\n' : '') + lines.join('\n') + '\n';
    this.replace(s, e, text, text.length, text.length);
  }
}
