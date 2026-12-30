import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterModule } from '@angular/router';
import { Project, ProjectsService } from '../../projects/projects.service';
import { PRIORITIES, Requirement, RequirementPriority, RequirementStatus, RequirementsService } from '../requirements.service';
import { LoadedFile, readCaseFile } from '../case-import/case-file';
import { findHeaderRow, guessMapping, pickSheet } from '../../work-items/import/work-item-import';
import { REQ_FIELDS, ReqDraft, ReqFieldKey, ReqMapping, buildReqDrafts } from './requirement-import';

/** The server creates at most this many per call (all-or-nothing within a call). */
const BATCH = 50;

/**
 * Import requirements from Excel (.xlsx) or CSV: pick the sheet, check the column mapping and defaults,
 * review every requirement (with its acceptance criteria), then create them through the batch API.
 * Signals throughout (the app is zoneless).
 */
@Component({
  selector: 'app-requirement-import',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './requirement-import.component.html',
  styleUrls: ['../../work-items/import/work-item-import.component.scss', './requirement-import.component.scss']
})
export class RequirementImportComponent implements OnInit {
  private projectsService = inject(ProjectsService);
  private requirementsService = inject(RequirementsService);

  readonly fields = REQ_FIELDS;
  readonly priorities = PRIORITIES;
  readonly stages: RequirementStatus[] = ['Draft', 'In Review'];

  loading = signal(true);
  loadError = signal<string | null>(null);
  projects = signal<Project[]>([]);
  existing = signal<Requirement[]>([]);

  file = signal<LoadedFile | null>(null);
  fileError = signal<string | null>(null);
  reading = signal(false);
  dragging = signal(false);
  sheetIndex = signal(0);
  mapping = signal<ReqMapping>({});

  projectId = signal<string | null>(null);
  priority = signal<RequirementPriority>('P2');
  status = signal<RequirementStatus>('Draft');
  source = signal('');

  skipDuplicates = signal(true);
  /** Requirements the user ticked or unticked, by first sheet line; others follow the default. */
  picked = signal<Map<number, boolean>>(new Map());
  filter = signal<'all' | 'ready' | 'problems'>('all');
  open = signal<number | null>(null);

  importing = signal(false);
  progress = signal<string | null>(null);
  error = signal<string | null>(null);
  created = signal<{ sourceId: string; item: Requirement }[]>([]);

  sheet = computed(() => this.file()?.sheets[this.sheetIndex()] ?? null);
  headerRow = computed(() => { const s = this.sheet(); return s ? findHeaderRow(s.rows, REQ_FIELDS) : 0; });
  header = computed(() => this.sheet()?.rows[this.headerRow()] ?? []);
  columns = computed(() => this.header().map((h, i) => ({ index: i, label: h || `Column ${this.colLetter(i)}` })));
  needsProject = computed(() => {
    const col = this.mapping().project;
    if (col == null) return true;
    const rows = this.sheet()?.rows ?? [];
    return rows.slice(this.headerRow() + 1).some(r => r.some(c => c) && !(r[col] ?? '').trim());
  });

  drafts = computed<ReqDraft[]>(() => {
    const s = this.sheet();
    if (!s || this.mapping().title == null) return [];
    const titles = new Map<string, Set<string>>();
    for (const r of this.existing()) {
      const set = titles.get(r.projectId) ?? new Set<string>();
      set.add(r.title.trim().toLowerCase());
      titles.set(r.projectId, set);
    }
    return buildReqDrafts(s.rows, this.headerRow(), this.mapping(), {
      projects: this.projects().filter(p => p.id).map(p => ({ id: p.id!, code: p.code, name: p.name })),
      existingTitles: titles,
      defaults: { projectId: this.projectId(), priority: this.priority(), status: this.status(), source: this.source() }
    });
  });

  included = (d: ReqDraft) => !d.errors.length && (this.picked().get(d.line) ?? !(this.skipDuplicates() && d.duplicate));
  toImport = computed(() => this.drafts().filter(d => this.included(d)));
  importable = computed(() => this.drafts().filter(d => !d.errors.length));
  allTicked = computed(() => this.importable().length > 0 && this.importable().every(d => this.included(d)));
  counts = computed(() => {
    const ds = this.drafts();
    return {
      total: ds.length,
      rows: ds.reduce((s, d) => s + d.lines, 0),
      errors: ds.filter(d => d.errors.length).length,
      duplicates: ds.filter(d => !d.errors.length && d.duplicate).length,
      warnings: ds.filter(d => !d.errors.length && d.warnings.length).length,
      criteria: this.toImport().reduce((s, d) => s + (d.item.acceptanceCriteria?.length ?? 0), 0)
    };
  });
  shown = computed(() => {
    const f = this.filter();
    return this.drafts().filter(d => f === 'all' || (f === 'ready' ? this.included(d) : d.errors.length || d.warnings.length));
  });

  async ngOnInit() {
    const [projects, reqs] = await Promise.allSettled([this.projectsService.fetchProjects(), this.requirementsService.list()]);
    if (projects.status === 'fulfilled') this.projects.set([...projects.value].sort((a, b) => a.name.localeCompare(b.name)));
    else this.loadError.set('Could not load projects. Is the backend running?');
    if (reqs.status === 'fulfilled') this.existing.set(reqs.value);
    this.loading.set(false);
  }

  // ---------- file ----------

  onPick(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) this.load(f);
  }

  onDrop(ev: DragEvent) {
    ev.preventDefault();
    this.dragging.set(false);
    const f = ev.dataTransfer?.files?.[0];
    if (f) this.load(f);
  }

  async load(f: File) {
    this.fileError.set(null);
    this.error.set(null);
    this.created.set([]);
    const ext = f.name.toLowerCase().split('.').pop() ?? '';
    if (!['xlsx', 'xlsm', 'csv', 'tsv', 'xls'].includes(ext)) {
      this.fileError.set(`${f.name} isn't a spreadsheet. Use an Excel (.xlsx) or CSV file.`);
      return;
    }
    this.reading.set(true);
    try {
      const loaded = await readCaseFile(f);
      if (loaded.kind !== 'table' || !loaded.sheets.length) throw new Error(`${f.name} has no rows to import.`);
      this.file.set(loaded);
      this.selectSheet(pickSheet(loaded.sheets, REQ_FIELDS));
    } catch (e) {
      this.file.set(null);
      this.fileError.set((e as Error)?.message || `Couldn't read ${f.name}.`);
    } finally {
      this.reading.set(false);
    }
  }

  selectSheet(i: number) {
    this.sheetIndex.set(i);
    this.mapping.set(guessMapping(this.header(), REQ_FIELDS));
    this.picked.set(new Map());
  }

  reset() {
    this.file.set(null);
    this.mapping.set({});
    this.picked.set(new Map());
    this.created.set([]);
    this.error.set(null);
    this.fileError.set(null);
  }

  setColumn(key: ReqFieldKey, col: number | null) {
    const m: ReqMapping = { ...this.mapping() };
    if (col == null) delete m[key];
    else {
      for (const k of Object.keys(m) as ReqFieldKey[]) if (m[k] === col) delete m[k];
      m[key] = col;
    }
    this.mapping.set(m);
  }

  toggle(d: ReqDraft) {
    const m = new Map(this.picked());
    m.set(d.line, !this.included(d));
    this.picked.set(m);
  }

  setSkipDuplicates(on: boolean) {
    this.skipDuplicates.set(on);
    const m = new Map(this.picked());
    for (const d of this.drafts()) if (d.duplicate) m.delete(d.line);
    this.picked.set(m);
  }

  toggleAll() {
    const on = !this.allTicked();
    this.picked.set(new Map(this.importable().map(d => [d.line, on] as [number, boolean])));
  }

  colLetter(i: number): string {
    let s = '';
    for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  }

  sample(col: number | undefined): string {
    if (col == null) return '';
    const rows = this.sheet()?.rows ?? [];
    for (let i = this.headerRow() + 1; i < rows.length; i++) if (rows[i][col]) return rows[i][col];
    return '';
  }

  // ---------- import ----------

  async runImport() {
    const rows = this.toImport();
    if (!rows.length || this.importing()) return;
    this.importing.set(true);
    this.error.set(null);
    const made: { sourceId: string; item: Requirement }[] = [];
    try {
      for (let i = 0; i < rows.length; i += BATCH) {
        const chunk = rows.slice(i, i + BATCH);
        if (rows.length > BATCH) this.progress.set(`Creating ${i + 1}–${i + chunk.length} of ${rows.length}…`);
        try {
          const res = await this.requirementsService.createBatch(chunk.map(d => d.item));
          res.forEach((r, j) => made.push({ sourceId: chunk[j].sourceId, item: r }));
        } catch (e) {
          const msg = (e as HttpErrorResponse)?.error?.message || 'The server refused the import.';
          const m = /^Requirement (\d+): (.*)$/.exec(msg);
          const where = m ? `Sheet row ${chunk[+m[1] - 1]?.line ?? '?'}: ${m[2]}` : msg;
          this.error.set(made.length
            ? `${where}. ${made.length} requirement(s) were already created; the remaining ${rows.length - made.length} were not.`
            : `${where}. Nothing was imported.`);
          break;
        }
      }
    } finally {
      this.importing.set(false);
      this.progress.set(null);
    }
    if (made.length) {
      this.created.set(made);
      this.existing.set([...this.existing(), ...made.map(m => m.item)]);
      if (!this.error()) this.file.set(null);
    }
  }

  /** A blank template with the columns this page understands. */
  downloadTemplate() {
    const head = ['Requirement ID', 'Title', 'Description', 'Acceptance criteria', 'Project', 'Priority', 'Stage', 'Requested by', 'Target date'];
    const ex = ['EX-001', 'Example requirement', 'What is needed and why', '- First criterion\n- Second criterion', '', 'P2', 'Draft', '', ''];
    const csv = [head, ex].map(r => r.map(v => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = 'requirements-template.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }
}
