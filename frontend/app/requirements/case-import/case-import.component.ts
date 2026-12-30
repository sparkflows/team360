import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { HmPipe } from '../../components/hm/hm.pipe';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../auth/auth.service';
import { Project, ProjectsService } from '../../projects/projects.service';
import { WorkItem, WorkItemsService } from '../../work-items/work-items.service';
import { AiCaptureStatus, CaseImportCreated, PRIORITIES, Requirement, RequirementPriority, RequirementsService } from '../requirements.service';
import {
  ColumnGuess, LoadedFile, PlanRequirement, groupPlan, guessColumns, readCaseFile, splitHeader, tableToText
} from './case-file';

export interface ItemDraft {
  key: number; include: boolean;
  title: string; description: string | null; type: string; priority: RequirementPriority;
  estimateHours: number | null; assigneeId: string | null; dueDate: string | null; sourceCases: string[];
}
export interface ReqDraft {
  key: number; include: boolean; open: boolean;
  title: string; description: string | null; priority: RequirementPriority;
  criteria: string;   // one per line
  sourceCases: string[]; duplicateOf: string | null; duplicateTitle: string | null;
  items: ItemDraft[];
}
interface Person { id: string; name: string; }
export interface Load { id: string; name: string; openHours: number; openItems: number; newHours: number; newItems: number; unestimated: number; }

const STORE_KEY = 'swos.caseImport.v1';
const MAX_TEXT = 200_000;
const MAX_REQUIREMENTS = 50;
const MAX_ITEMS = 300;
/** Hours assumed for an unestimated item when balancing work. */
const BALANCE_DEFAULT_HOURS = 4;

export const criteriaOf = (d: ReqDraft) => [...new Set(d.criteria.split('\n').map(c => c.trim()).filter(Boolean))];

/** First problem that would make the server refuse this requirement or one of its items, or null. */
export function reqProblem(d: ReqDraft): string | null {
  const title = d.title.trim();
  if (!title) return 'Requirement needs a title';
  if (title.length > 200) return 'Requirement title is over 200 characters';
  if (criteriaOf(d).some(c => c.length > 500)) return 'An acceptance criterion is over 500 characters';
  for (const [n, w] of d.items.filter(w => w.include).entries()) {
    const t = w.title.trim();
    if (!t) return `Work item ${n + 1} needs a title`;
    if (t.length > 200) return `Work item ${n + 1}: title is over 200 characters`;
    if (w.estimateHours != null && (isNaN(w.estimateHours) || w.estimateHours < 0 || w.estimateHours > 10000)) return `Work item ${n + 1}: estimate must be 0–10000 hours`;
  }
  return null;
}

/** "Source test cases" line appended to descriptions, so each record says where it came from. */
function withSources(description: string | null, cases: string[], label: string): string | null {
  const d = (description ?? '').trim();
  if (!cases.length) return d || null;
  const line = `**${label}:** ${cases.join(', ')}`;
  return d ? `${d}\n\n${line}` : line;
}

/** The rows the import endpoint takes: ticked requirements with their ticked work items. */
export function toImportRows(drafts: ReqDraft[], projectId: string, fileName: string | null) {
  return drafts.filter(d => d.include).map(d => ({
    requirement: {
      projectId, title: d.title.trim(), priority: d.priority,
      description: withSources(d.description, d.sourceCases, 'Source test cases'),
      source: fileName ? `Test case import: ${fileName}`.slice(0, 200) : 'Test case import',
      acceptanceCriteria: criteriaOf(d)
    } as Requirement,
    workItems: d.items.filter(w => w.include).map(w => ({
      projectId, title: w.title.trim(), type: w.type, priority: w.priority,
      description: withSources(w.description, w.sourceCases, 'Covers'),
      estimateHours: w.estimateHours ?? null, assigneeId: w.assigneeId || null, dueDate: w.dueDate || null
    } as WorkItem))
  }));
}

/**
 * Assign every unassigned, ticked item to the person with the least work: their open hours plus what this
 * import already gives them. Biggest items first, so the totals end up even.
 */
export function balance(drafts: ReqDraft[], people: string[], openHours: Map<string, number>): number {
  if (!people.length) return 0;
  const load = new Map(people.map(p => [p, openHours.get(p) ?? 0]));
  const hrs = (w: ItemDraft) => w.estimateHours ?? BALANCE_DEFAULT_HOURS;
  for (const d of drafts) if (d.include) for (const w of d.items) {
    if (w.include && w.assigneeId && load.has(w.assigneeId)) load.set(w.assigneeId, load.get(w.assigneeId)! + hrs(w));
  }
  const todo = drafts.filter(d => d.include).flatMap(d => d.items.filter(w => w.include && !w.assigneeId)).sort((a, b) => hrs(b) - hrs(a));
  for (const w of todo) {
    const [who] = [...load.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))[0];
    w.assigneeId = who;
    load.set(who, load.get(who)! + hrs(w));
  }
  return todo.length;
}

/**
 * Upload test cases or use cases (CSV, Excel, Word, text), get proposed requirements broken down into work
 * items (Claude, or grouping by a column without AI), assign the work, and create it all in one go.
 */
@Component({
  selector: 'app-case-import',
  standalone: true,
  imports: [HmPipe, CommonModule, FormsModule, RouterModule],
  templateUrl: './case-import.component.html',
  styleUrls: ['./case-import.component.scss']
})
export class CaseImportComponent implements OnInit, OnDestroy {
  private requirementsService = inject(RequirementsService);
  private projectsService = inject(ProjectsService);
  private workItemsService = inject(WorkItemsService);
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  protected auth = inject(AuthService);

  /** Team leads (Assign on Work Items) and administrators only; the server enforces the same rule. */
  allowed = computed(() => !!this.auth.user()?.canLead);

  readonly priorities = PRIORITIES;
  readonly prios: RequirementPriority[] = ['P0', 'P1', 'P2', 'P3'];
  readonly MAX_TEXT = MAX_TEXT;
  readonly accept = '.xlsx,.xlsm,.csv,.tsv,.docx,.txt,.md,.markdown,text/plain,text/csv,text/markdown';

  loading = signal(true);
  status = signal<AiCaptureStatus | null>(null);
  projects = signal<Project[]>([]);
  people = signal<Person[]>([]);
  types = signal<string[]>(['Task', 'Story', 'Bug']);
  openWork = signal<WorkItem[]>([]);

  // ---------- source ----------
  projectId = signal<string | null>(null);
  file = signal<LoadedFile | null>(null);
  sheet = signal(0);
  text = signal('');            // text files, or pasted text
  fileError = signal<string | null>(null);
  reading = signal(false);
  dragOver = signal(false);
  mode = signal<'ai' | 'group'>('ai');
  cols = signal<ColumnGuess>({ id: -1, title: -1, group: -1, expected: -1, steps: -1, priority: -1 });
  perCase = signal(true);
  testType = signal('Task');

  table = computed(() => {
    const f = this.file();
    if (f?.kind !== 'table') return null;
    return splitHeader(f.sheets[this.sheet()]?.rows ?? []);
  });
  /** What the AI would be sent. */
  sourceText = computed(() => {
    const t = this.table();
    return t ? tableToText(t.header, t.data) : this.text();
  });

  // ---------- generate ----------
  generating = signal(false);
  elapsed = signal(0);
  genError = signal<string | null>(null);
  lastRun = signal<{ how: string; tookMs?: number; inputTokens?: number; outputTokens?: number } | null>(null);
  questions = signal<string[]>([]);
  /** File the current drafts came from (kept across reloads; the file itself isn't). */
  sourceName = signal<string | null>(null);

  // ---------- review ----------
  drafts = signal<ReqDraft[]>([]);
  createStatus = signal<'Draft' | 'In Review'>('Draft');
  showProblems = signal(false);
  bulkAssignee = signal<string>('');
  balancePick = signal<Set<string>>(new Set());
  balanceNote = signal<string | null>(null);

  creating = signal(false);
  createError = signal<string | null>(null);
  created = signal<CaseImportCreated[]>([]);

  private nextKey = 1;
  private timer: ReturnType<typeof setInterval> | null = null;

  counts = computed(() => {
    const reqs = this.drafts().filter(d => d.include);
    const items = reqs.flatMap(d => d.items.filter(w => w.include));
    return {
      reqs: reqs.length, items: items.length,
      unassigned: items.filter(w => !w.assigneeId).length,
      hours: items.reduce((s, w) => s + (w.estimateHours ?? 0), 0),
      unestimated: items.filter(w => w.estimateHours == null).length,
      problems: reqs.filter(d => reqProblem(d)).length
    };
  });

  /** Per person: open work today (remaining estimate on items not Done) and what this import adds. */
  loads = computed<Load[]>(() => {
    const m = new Map<string, Load>(this.people().map(p => [p.id, { id: p.id, name: p.name, openHours: 0, openItems: 0, newHours: 0, newItems: 0, unestimated: 0 }]));
    for (const w of this.openWork()) {
      const l = w.assigneeId ? m.get(w.assigneeId) : undefined;
      if (!l) continue;
      l.openItems++;
      l.openHours += Math.max(0, (w.estimateHours ?? 0) - (w.loggedHours ?? 0));
    }
    for (const d of this.drafts()) if (d.include) for (const w of d.items) {
      const l = w.include && w.assigneeId ? m.get(w.assigneeId) : undefined;
      if (!l) continue;
      l.newItems++;
      if (w.estimateHours == null) l.unestimated++; else l.newHours += w.estimateHours;
    }
    return [...m.values()].sort((a, b) => (b.newItems - a.newItems) || (b.openHours + b.newHours - a.openHours - a.newHours) || a.name.localeCompare(b.name));
  });
  maxLoad = computed(() => Math.max(1, ...this.loads().map(l => l.openHours + l.newHours)));

  async ngOnInit() {
    if (!this.allowed()) { this.loading.set(false); return; }
    const [status, projects, users, options, items] = await Promise.allSettled([
      this.requirementsService.aiStatus(),
      this.projectsService.fetchProjects(),
      firstValueFrom(this.http.get<any>(`${environment.apiUrl}/users?size=500`)),
      this.workItemsService.options(),
      this.workItemsService.list()
    ]);
    if (status.status === 'fulfilled') this.status.set(status.value);
    if (projects.status === 'fulfilled') this.projects.set([...projects.value].sort((a, b) => a.name.localeCompare(b.name)));
    if (users.status === 'fulfilled') {
      const list = Array.isArray(users.value) ? users.value : users.value?.content ?? [];
      this.people.set(list.filter((u: any) => u.status !== 'Inactive')
        .map((u: any) => ({ id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email }))
        .sort((a: Person, b: Person) => a.name.localeCompare(b.name)));
    }
    if (options.status === 'fulfilled' && options.value.types?.length) this.types.set(options.value.types);
    if (items.status === 'fulfilled') this.openWork.set(items.value.filter(w => w.status !== 'Done'));
    if (!this.status()?.configured) this.mode.set('group');
    this.restore();
    const ref = this.route.snapshot.queryParamMap.get('projectId');
    const p = ref ? this.projects().find(x => x.id === ref || x.code === ref) : undefined;
    if (p) this.projectId.set(p.id!);
    if (this.projectId() && !this.projects().some(x => x.id === this.projectId())) this.projectId.set(null);
    this.loading.set(false);
  }

  ngOnDestroy() { this.stopTimer(); }

  // ---------- source ----------

  setProject(id: string | null) { this.projectId.set(id); this.save(); }

  onDragOver(ev: DragEvent) {
    if (!ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
    this.dragOver.set(true);
  }
  onDrop(ev: DragEvent) {
    const f = ev.dataTransfer?.files?.[0];
    if (!f) return;
    ev.preventDefault();
    this.dragOver.set(false);
    this.load(f);
  }
  onPicked(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) this.load(f);
  }

  async load(f: File) {
    this.reading.set(true);
    this.fileError.set(null);
    try {
      const loaded = await readCaseFile(f);
      this.file.set(loaded);
      this.sheet.set(0);
      this.text.set(loaded.kind === 'text' ? loaded.text : '');
      this.pickSheet(0);
      if (loaded.kind === 'text' && this.status()?.configured) this.mode.set('ai');
    } catch (e) {
      this.fileError.set((e as Error)?.message || `Couldn't read ${f.name}.`);
    } finally {
      this.reading.set(false);
    }
  }

  pickSheet(i: number) {
    this.sheet.set(+i);
    const t = this.table();
    if (t) this.cols.set(guessColumns(t.header));
  }
  setCol(k: keyof ColumnGuess, v: number) { this.cols.set({ ...this.cols(), [k]: +v }); }

  clearFile() { this.file.set(null); this.text.set(''); this.fileError.set(null); }
  setText(v: string) { this.text.set(v); }

  canGenerate() {
    if (!this.projectId() || this.generating()) return false;
    if (this.mode() === 'group') return !!this.table()?.data.length && (this.cols().title >= 0 || this.cols().id >= 0);
    const n = this.sourceText().trim().length;
    return !!this.status()?.configured && n >= 20 && n <= MAX_TEXT;
  }

  async generate() {
    if (!this.canGenerate()) return;
    const keeping = this.drafts().length;
    if (keeping && !confirm(`Replace the ${keeping} requirement${keeping === 1 ? '' : 's'} you're reviewing?`)) return;
    this.genError.set(null);
    this.createError.set(null);
    this.created.set([]);
    this.sourceName.set(this.file()?.name ?? null);
    if (this.mode() === 'group') {
      const t = this.table()!;
      const plan = groupPlan(t.header, t.data, this.cols(), this.perCase(), this.file()?.name ?? 'file', this.testType());
      this.setPlan(plan);
      this.questions.set([]);
      this.lastRun.set({ how: `Grouped ${t.data.length} row${t.data.length === 1 ? '' : 's'} by ${this.cols().group >= 0 ? `"${t.header[this.cols().group]}"` : 'file'}` });
      return;
    }
    this.generating.set(true);
    this.elapsed.set(0);
    const started = Date.now();
    this.timer = setInterval(() => this.elapsed.set(Math.round((Date.now() - started) / 1000)), 1000);
    try {
      const res = await this.requirementsService.casePlan(this.sourceText(), this.projectId()!, this.file()?.name ?? null);
      this.setPlan(res.requirements);
      this.questions.set(res.openQuestions);
      this.lastRun.set({ how: res.model, tookMs: res.tookMs, inputTokens: res.inputTokens, outputTokens: res.outputTokens });
    } catch (err) {
      const e = err as HttpErrorResponse;
      this.genError.set(e?.status === 0 ? 'Could not reach the backend.' : (e?.error?.message || 'Generation failed.'));
    } finally {
      this.stopTimer();
      this.generating.set(false);
    }
  }

  private setPlan(plan: PlanRequirement[]) {
    const types = this.types();
    this.drafts.set(plan.map(r => ({
      key: this.nextKey++, include: !r.duplicateOf, open: true,
      title: r.title, description: r.description, priority: r.priority,
      criteria: r.acceptanceCriteria.join('\n'), sourceCases: [...r.sourceCases],
      duplicateOf: r.duplicateOf, duplicateTitle: r.duplicateTitle,
      items: r.workItems.map(w => ({
        key: this.nextKey++, include: true, title: w.title, description: w.description,
        type: types.find(t => t.toLowerCase() === w.type.toLowerCase()) ?? types[0], priority: w.priority,
        estimateHours: w.estimateHours, assigneeId: null, dueDate: null, sourceCases: [...w.sourceCases]
      }))
    })));
    this.showProblems.set(false);
    this.save();
  }

  // ---------- review ----------

  touch() { this.drafts.set([...this.drafts()]); this.save(); }
  problemOf(d: ReqDraft) { return reqProblem(d); }
  criteriaCount(d: ReqDraft) { return criteriaOf(d).length; }
  includedItems(d: ReqDraft) { return d.items.filter(w => w.include).length; }
  reqHours(d: ReqDraft) { return d.items.filter(w => w.include).reduce((s, w) => s + (w.estimateHours ?? 0), 0); }
  setAll(on: boolean) { this.drafts().forEach(d => d.include = on); this.touch(); }
  expandAll(on: boolean) { this.drafts().forEach(d => d.open = on); this.touch(); }
  removeReq(d: ReqDraft) { this.drafts.set(this.drafts().filter(x => x.key !== d.key)); this.save(); }
  removeItem(d: ReqDraft, w: ItemDraft) { d.items = d.items.filter(x => x.key !== w.key); this.touch(); }
  addItem(d: ReqDraft) {
    d.items.push({ key: this.nextKey++, include: true, title: '', description: null, type: this.types()[0], priority: d.priority,
      estimateHours: null, assigneeId: null, dueDate: null, sourceCases: [] });
    d.open = true;
    this.touch();
  }
  addReq() {
    this.drafts.set([...this.drafts(), { key: this.nextKey++, include: true, open: true, title: '', description: null, priority: 'P2',
      criteria: '', sourceCases: [], duplicateOf: null, duplicateTitle: null, items: [] }]);
    this.save();
  }
  setEstimate(w: ItemDraft, v: string | number | null) {
    const n = v === '' || v == null ? null : +v;
    w.estimateHours = n == null || isNaN(n) ? null : n;
    this.touch();
  }
  assignAll(d: ReqDraft, who: string) {
    if (!who) return;
    d.items.forEach(w => { if (w.include) w.assigneeId = who === '-' ? null : who; });
    this.touch();
  }
  assignUnassigned() {
    const who = this.bulkAssignee();
    if (!who) return;
    this.drafts().forEach(d => d.include && d.items.forEach(w => { if (w.include && !w.assigneeId) w.assigneeId = who; }));
    this.bulkAssignee.set('');
    this.touch();
  }
  clearAssignees() {
    this.drafts().forEach(d => d.items.forEach(w => w.assigneeId = null));
    this.touch();
  }
  toggleBalance(id: string) {
    const s = new Set(this.balancePick());
    s.has(id) ? s.delete(id) : s.add(id);
    this.balancePick.set(s);
  }
  runBalance() {
    const open = new Map(this.loads().map(l => [l.id, l.openHours]));
    const n = balance(this.drafts(), [...this.balancePick()], open);
    this.balanceNote.set(n ? `Assigned ${n} item${n === 1 ? '' : 's'}${this.counts().unestimated ? ` (unestimated items counted as ${BALANCE_DEFAULT_HOURS}h)` : ''}.` : 'Nothing left to assign.');
    this.touch();
  }
  personName(id: string | null) { return id ? this.people().find(p => p.id === id)?.name ?? 'Unknown' : 'Unassigned'; }

  async createAll() {
    const c = this.counts();
    if (!this.projectId()) { this.createError.set('Choose the project first.'); return; }
    if (!c.reqs) { this.createError.set('Tick at least one requirement.'); return; }
    if (c.reqs > MAX_REQUIREMENTS) { this.createError.set(`At most ${MAX_REQUIREMENTS} requirements per import; untick some and import the rest after.`); return; }
    if (c.items > MAX_ITEMS) { this.createError.set(`At most ${MAX_ITEMS} work items per import; untick some and import the rest after.`); return; }
    if (c.problems) { this.showProblems.set(true); this.createError.set('Fix the highlighted requirements first.'); return; }
    this.creating.set(true);
    this.createError.set(null);
    try {
      const made = await this.requirementsService.caseImport(this.projectId()!, this.createStatus(), toImportRows(this.drafts(), this.projectId()!, this.sourceName()));
      this.created.set(made);
      this.drafts.set(this.drafts().filter(d => !d.include));
      if (!this.drafts().length) this.questions.set([]);
      this.openWork.set([...this.openWork(), ...made.flatMap(m => m.workItems)]);
      this.save();
    } catch (err) {
      this.createError.set(((err as HttpErrorResponse)?.error?.message || 'Could not create them.') + ' Nothing was created.');
    } finally {
      this.creating.set(false);
    }
  }

  createdItems() { return this.created().reduce((s, c) => s + c.workItems.length, 0); }
  createdByPerson() {
    const m = new Map<string, number>();
    this.created().forEach(c => c.workItems.forEach(w => m.set(w.assigneeName ?? 'Unassigned', (m.get(w.assigneeName ?? 'Unassigned') ?? 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }

  startOver() {
    if (this.drafts().length && !confirm('Discard the file and the requirements you\'re reviewing?')) return;
    this.drafts.set([]); this.questions.set([]); this.lastRun.set(null); this.created.set([]); this.sourceName.set(null);
    this.genError.set(null); this.createError.set(null); this.clearFile();
    this.save();
  }

  projectCode() { return this.projects().find(p => p.id === this.projectId())?.code ?? null; }

  // ---------- local persistence (a refresh shouldn't lose a paid-for plan or the assignments) ----------

  private save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        projectId: this.projectId(), fileName: this.sourceName(), questions: this.questions(),
        drafts: this.drafts().map(({ key, items, ...d }) => ({ ...d, items: items.map(({ key: _k, ...w }) => w) }))
      }));
    } catch { /* storage unavailable or full */ }
  }

  private restore() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');
      if (!s) return;
      if (typeof s.projectId === 'string') this.projectId.set(s.projectId);
      if (Array.isArray(s.questions)) this.questions.set(s.questions.filter((q: unknown) => typeof q === 'string'));
      const ids = new Set(this.people().map(p => p.id));
      const types = this.types();
      const prio = (p: unknown): RequirementPriority => (['P0', 'P1', 'P2', 'P3'] as unknown[]).includes(p) ? p as RequirementPriority : 'P2';
      const strs = (a: unknown) => Array.isArray(a) ? a.filter(x => typeof x === 'string') : [];
      if (Array.isArray(s.drafts)) this.drafts.set(s.drafts.filter((d: any) => d && typeof d.title === 'string').map((d: any) => ({
        key: this.nextKey++, include: d.include !== false, open: d.open !== false, title: d.title,
        description: typeof d.description === 'string' ? d.description : null, priority: prio(d.priority),
        criteria: typeof d.criteria === 'string' ? d.criteria : '', sourceCases: strs(d.sourceCases),
        duplicateOf: d.duplicateOf ?? null, duplicateTitle: d.duplicateTitle ?? null,
        items: (Array.isArray(d.items) ? d.items : []).filter((w: any) => w && typeof w.title === 'string').map((w: any) => ({
          key: this.nextKey++, include: w.include !== false, title: w.title,
          description: typeof w.description === 'string' ? w.description : null,
          type: types.includes(w.type) ? w.type : types[0], priority: prio(w.priority),
          estimateHours: typeof w.estimateHours === 'number' ? w.estimateHours : null,
          assigneeId: ids.has(w.assigneeId) ? w.assigneeId : null,
          dueDate: typeof w.dueDate === 'string' ? w.dueDate : null, sourceCases: strs(w.sourceCases)
        }))
      })));
      if (typeof s.fileName === 'string') this.sourceName.set(s.fileName);
      if (this.drafts().length && s.fileName) this.lastRun.set({ how: `Restored from ${s.fileName}` });
    } catch { /* ignore corrupt state */ }
  }

  private stopTimer() { if (this.timer) { clearInterval(this.timer); this.timer = null; } }
}
