import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { RouterModule } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Project, ProjectsService } from '../../projects/projects.service';
import { Requirement, RequirementsService } from '../../requirements/requirements.service';
import { LoadedFile, readCaseFile } from '../../requirements/case-import/case-file';
import { WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WorkItem, WorkItemPriority, WorkItemStatus, WorkItemsService } from '../work-items.service';
import { Draft, FIELDS, FieldKey, Mapping, buildDrafts, findHeaderRow, guessMapping, pickSheet } from './work-item-import';
import { environment } from '../../../environments/environment';

/** The server creates at most this many per call (all-or-nothing within a call). */
const BATCH = 100;

/**
 * Import work items from Excel (.xlsx) or CSV: pick the sheet, check the column mapping and defaults,
 * review every row, then create them through the batch API. Signals throughout (the app is zoneless).
 */
@Component({
  selector: 'app-work-item-import',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './work-item-import.component.html',
  styleUrls: ['./work-item-import.component.scss']
})
export class WorkItemImportComponent implements OnInit {
  private workItemsService = inject(WorkItemsService);
  private projectsService = inject(ProjectsService);
  private requirementsService = inject(RequirementsService);
  private http = inject(HttpClient);

  readonly fields = FIELDS;
  readonly statuses = WORK_ITEM_STATUSES;
  readonly priorities = WORK_ITEM_PRIORITIES;

  loading = signal(true);
  loadError = signal<string | null>(null);
  projects = signal<Project[]>([]);
  requirements = signal<Requirement[]>([]);
  users = signal<{ id: string; name: string; email?: string }[]>([]);
  types = signal<string[]>(['Task', 'Story', 'Bug']);
  existing = signal<WorkItem[]>([]);

  file = signal<LoadedFile | null>(null);
  fileError = signal<string | null>(null);
  reading = signal(false);
  dragging = signal(false);
  sheetIndex = signal(0);
  mapping = signal<Mapping>({});

  projectId = signal<string | null>(null);
  requirementId = signal<string | null>(null);
  type = signal('Task');
  status = signal<WorkItemStatus>('To Do');
  priority = signal<WorkItemPriority>('P2');

  skipDuplicates = signal(true);
  /** Rows the user ticked or unticked, by sheet line; others follow the default (ready, minus duplicates when skipping them). */
  picked = signal<Map<number, boolean>>(new Map());
  filter = signal<'all' | 'ready' | 'problems'>('all');

  importing = signal(false);
  progress = signal<string | null>(null);
  error = signal<string | null>(null);
  created = signal<{ sourceId: string; item: WorkItem }[]>([]);

  sheet = computed(() => this.file()?.sheets[this.sheetIndex()] ?? null);
  headerRow = computed(() => { const s = this.sheet(); return s ? findHeaderRow(s.rows) : 0; });
  header = computed(() => this.sheet()?.rows[this.headerRow()] ?? []);
  columns = computed(() => this.header().map((h, i) => ({ index: i, label: h || `Column ${this.colLetter(i)}` })));
  projectRequirements = computed(() => this.requirements().filter(r => r.projectId === this.projectId()));
  /** The default project is needed unless the file's Project column fills every row. */
  needsProject = computed(() => {
    const col = this.mapping().project;
    if (col == null) return true;
    const rows = this.sheet()?.rows ?? [];
    return rows.slice(this.headerRow() + 1).some(r => r.some(c => c) && !(r[col] ?? '').trim());
  });

  drafts = computed<Draft[]>(() => {
    const s = this.sheet();
    if (!s || this.mapping().title == null) return [];
    const titles = new Map<string, Set<string>>();
    for (const w of this.existing()) {
      const set = titles.get(w.projectId) ?? new Set<string>();
      set.add(w.title.trim().toLowerCase());
      titles.set(w.projectId, set);
    }
    return buildDrafts(s.rows, this.headerRow(), this.mapping(), {
      projects: this.projects().filter(p => p.id).map(p => ({ id: p.id!, code: p.code, name: p.name })),
      requirements: this.requirements(),
      users: this.users(),
      types: this.types(),
      existingTitles: titles,
      defaults: { projectId: this.projectId(), requirementId: this.requirementId(), type: this.type(), status: this.status(), priority: this.priority() }
    });
  });

  included = (d: Draft) => !d.errors.length && (this.picked().get(d.line) ?? !(this.skipDuplicates() && d.duplicate));
  toImport = computed(() => this.drafts().filter(d => this.included(d)));
  counts = computed(() => {
    const ds = this.drafts();
    return {
      total: ds.length,
      errors: ds.filter(d => d.errors.length).length,
      duplicates: ds.filter(d => !d.errors.length && d.duplicate).length,
      warnings: ds.filter(d => !d.errors.length && d.warnings.length).length,
      hours: this.toImport().reduce((s, d) => s + (d.item.estimateHours ?? 0), 0)
    };
  });
  shown = computed(() => {
    const f = this.filter();
    return this.drafts().filter(d => f === 'all' || (f === 'ready' ? this.included(d) : d.errors.length || d.warnings.length));
  });

  async ngOnInit() {
    const [projects, reqs, items, users, options] = await Promise.allSettled([
      this.projectsService.fetchProjects(), this.requirementsService.list(), this.workItemsService.list(),
      firstValueFrom(this.http.get<any>(`${environment.apiUrl}/users?size=500`)), this.workItemsService.options()
    ]);
    if (projects.status === 'fulfilled') this.projects.set([...projects.value].sort((a, b) => a.name.localeCompare(b.name)));
    else this.loadError.set('Could not load projects. Is the backend running?');
    if (reqs.status === 'fulfilled') this.requirements.set(reqs.value);
    if (items.status === 'fulfilled') this.existing.set(items.value);
    if (users.status === 'fulfilled') {
      const list = Array.isArray(users.value) ? users.value : users.value?.content ?? [];
      this.users.set(list.map((u: any) => ({ id: u.id, email: u.email, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email })));
    }
    if (options.status === 'fulfilled' && options.value.types?.length) {
      this.types.set(options.value.types);
      if (!options.value.types.includes(this.type())) this.type.set(options.value.types[0]);
    }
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
      this.selectSheet(pickSheet(loaded.sheets));
    } catch (e) {
      this.file.set(null);
      this.fileError.set((e as Error)?.message || `Couldn't read ${f.name}.`);
    } finally {
      this.reading.set(false);
    }
  }

  selectSheet(i: number) {
    this.sheetIndex.set(i);
    this.mapping.set(guessMapping(this.header()));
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

  setColumn(key: FieldKey, col: number | null) {
    const m: Mapping = { ...this.mapping() };
    if (col == null) delete m[key];
    else {
      for (const k of Object.keys(m) as FieldKey[]) if (m[k] === col) delete m[k]; // one field per column
      m[key] = col;
    }
    this.mapping.set(m);
  }

  setProject(id: string | null) {
    this.projectId.set(id);
    if (this.requirementId() && !this.projectRequirements().some(r => r.id === this.requirementId())) this.requirementId.set(null);
  }

  toggle(d: Draft) {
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

  importable = computed(() => this.drafts().filter(d => !d.errors.length));
  allTicked = computed(() => this.importable().length > 0 && this.importable().every(d => this.included(d)));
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
    const made: { sourceId: string; item: WorkItem }[] = [];
    try {
      for (let i = 0; i < rows.length; i += BATCH) {
        const chunk = rows.slice(i, i + BATCH);
        if (rows.length > BATCH) this.progress.set(`Creating ${i + 1}–${i + chunk.length} of ${rows.length}…`);
        try {
          const res = await this.workItemsService.createBatch(chunk.map(d => d.item));
          res.forEach((w, j) => made.push({ sourceId: chunk[j].sourceId, item: w }));
        } catch (e) {
          const msg = (e as HttpErrorResponse)?.error?.message || 'The server refused the import.';
          // the server numbers rows within the call: point at the sheet's row instead
          const m = /^Row (\d+): (.*)$/.exec(msg);
          const where = m ? `Sheet row ${chunk[+m[1] - 1]?.line ?? '?'}: ${m[2]}` : msg;
          this.error.set(made.length
            ? `${where}. ${made.length} work item(s) were already created; the remaining ${rows.length - made.length} were not.`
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
    const head = ['Work Item ID', 'Title', 'Project', 'Requirement', 'Type', 'Status', 'Priority', 'Assignee', 'Estimate (h)', 'Logged (h)', 'Start date', 'Due date', 'Description'];
    const ex = ['EX-001', 'Example task', '', '', 'Task', 'To Do', 'P2', 'Unassigned', '4', '0', '', '', 'What needs to be done'];
    const csv = [head, ex].map(r => r.map(v => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = 'work-items-template.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }
}
