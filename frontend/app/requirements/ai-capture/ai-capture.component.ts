import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { Project, ProjectsService } from '../../projects/projects.service';
import { AiCaptureStatus, AiDraft, PRIORITIES, Requirement, RequirementPriority, RequirementsService } from '../requirements.service';

/** A draft being reviewed on the page. */
export interface ReviewDraft extends AiDraft {
  key: number;
  include: boolean;
}

const STORE_KEY = 'swos.aiCapture.v1';
const MAX_TEXT = 200_000;

/** Turn extracted drafts into the rows the batch endpoint accepts (included ones only). */
export function toRequirements(drafts: ReviewDraft[], projectId: string, status: 'Draft' | 'In Review'): Requirement[] {
  return drafts.filter(d => d.include).map(d => ({
    projectId, status,
    title: d.title.trim(),
    description: d.description?.trim() || null,
    priority: d.priority,
    source: d.source?.trim() || null,
    targetDate: d.targetDate || null,
    acceptanceCriteria: d.acceptanceCriteria.map(c => c.trim()).filter(Boolean)
  }));
}

/** First problem that would make the server refuse a draft, or null. */
export function draftProblem(d: ReviewDraft): string | null {
  const title = d.title.trim();
  if (!title) return 'Needs a title';
  if (title.length > 200) return 'Title is over 200 characters';
  if ((d.source ?? '').trim().length > 200) return '"Requested by" is over 200 characters';
  const crit = d.acceptanceCriteria.map(c => c.trim()).filter(Boolean);
  if (crit.some(c => c.length > 500)) return 'A criterion is over 500 characters';
  if (new Set(crit).size !== crit.length) return 'Two criteria are the same';
  return null;
}

/**
 * Paste meeting notes / emails / transcripts, let Claude (via the backend) propose draft requirements,
 * review and edit them, then create the ones you keep. Signals throughout (the app is zoneless).
 */
@Component({
  selector: 'app-ai-capture',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './ai-capture.component.html',
  styleUrls: ['./ai-capture.component.scss']
})
export class AiCaptureComponent implements OnInit, OnDestroy {
  private requirementsService = inject(RequirementsService);
  private projectsService = inject(ProjectsService);
  private route = inject(ActivatedRoute);

  readonly priorities = PRIORITIES;
  readonly MAX_TEXT = MAX_TEXT;

  status = signal<AiCaptureStatus | null>(null);
  statusError = signal(false);
  projects = signal<Project[]>([]);
  loading = signal(true);

  projectId = signal<string | null>(null);
  text = signal('');
  fileNote = signal<string | null>(null);

  extracting = signal(false);
  elapsed = signal(0);
  extractError = signal<string | null>(null);
  lastRun = signal<{ model: string; tookMs: number; inputTokens: number; outputTokens: number; count: number } | null>(null);

  drafts = signal<ReviewDraft[]>([]);
  questions = signal<string[]>([]);
  createStatus = signal<'Draft' | 'In Review'>('Draft');
  creating = signal(false);
  createError = signal<string | null>(null);
  created = signal<Requirement[]>([]);
  showProblems = signal(false);

  private nextKey = 1;
  private timer: ReturnType<typeof setInterval> | null = null;

  async ngOnInit() {
    const [status, projects] = await Promise.allSettled([this.requirementsService.aiStatus(), this.projectsService.fetchProjects()]);
    if (status.status === 'fulfilled') this.status.set(status.value); else this.statusError.set(true);
    if (projects.status === 'fulfilled') this.projects.set([...projects.value].sort((a, b) => a.name.localeCompare(b.name)));
    this.restore();
    const ref = this.route.snapshot.queryParamMap.get('projectId');
    const p = ref ? this.projects().find(x => x.id === ref || x.code === ref) : undefined;
    if (p) this.projectId.set(p.id!);
    // A remembered project that no longer exists shouldn't stay selected.
    if (this.projectId() && !this.projects().some(x => x.id === this.projectId())) this.projectId.set(null);
    this.loading.set(false);
  }

  ngOnDestroy() { this.stopTimer(); }

  // ---------- source ----------

  setText(v: string) { this.text.set(v); this.fileNote.set(null); this.save(); }
  setProject(id: string | null) { this.projectId.set(id); this.save(); }

  /** Load a plain-text file (notes, .vtt/.srt transcripts, markdown) into the box. */
  async loadFile(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > MAX_TEXT * 4) { this.extractError.set(`${file.name} is too large; paste the relevant part instead.`); return; }
    const content = await file.text();
    if (content.includes('\u0000')) { this.extractError.set(`${file.name} isn't a text file. Use .txt, .md, .vtt or .srt, or paste the text.`); return; }
    this.text.set(content);
    this.fileNote.set(`Loaded ${file.name}`);
    this.extractError.set(null);
    this.save();
  }

  canExtract() {
    return !!this.status()?.configured && !!this.projectId() && this.text().trim().length >= 20 && this.text().length <= MAX_TEXT && !this.extracting();
  }

  async extract() {
    if (!this.canExtract()) return;
    const keeping = this.drafts().length;
    if (keeping && !confirm(`Replace the ${keeping} draft${keeping === 1 ? '' : 's'} you're reviewing with a new extraction?`)) return;
    this.extracting.set(true);
    this.extractError.set(null);
    this.createError.set(null);
    this.created.set([]);
    this.elapsed.set(0);
    const started = Date.now();
    this.timer = setInterval(() => this.elapsed.set(Math.round((Date.now() - started) / 1000)), 1000);
    try {
      const res = await this.requirementsService.aiExtract(this.text(), this.projectId()!);
      // Possible duplicates start unticked so they aren't created by accident.
      this.drafts.set(res.drafts.map(d => ({ ...d, acceptanceCriteria: [...d.acceptanceCriteria], key: this.nextKey++, include: !d.duplicateOf })));
      this.questions.set(res.openQuestions);
      this.lastRun.set({ model: res.model, tookMs: res.tookMs, inputTokens: res.inputTokens, outputTokens: res.outputTokens, count: res.drafts.length });
      this.showProblems.set(false);
      this.save();
    } catch (err) {
      const e = err as HttpErrorResponse;
      this.extractError.set(e?.status === 0 ? 'Could not reach the backend.' : (e?.error?.message || 'Extraction failed.'));
    } finally {
      this.stopTimer();
      this.extracting.set(false);
    }
  }

  // ---------- review ----------

  touch() { this.drafts.set([...this.drafts()]); this.save(); }
  included() { return this.drafts().filter(d => d.include); }
  problems() { return this.included().filter(d => draftProblem(d)).length; }
  problemOf(d: ReviewDraft) { return draftProblem(d); }
  setAll(on: boolean) { this.drafts().forEach(d => d.include = on); this.touch(); }
  remove(d: ReviewDraft) { this.drafts.set(this.drafts().filter(x => x.key !== d.key)); this.save(); }
  addCriterion(d: ReviewDraft) { d.acceptanceCriteria.push(''); this.touch(); }
  removeCriterion(d: ReviewDraft, i: number) { d.acceptanceCriteria.splice(i, 1); this.touch(); }
  addBlank() {
    this.drafts.set([...this.drafts(), { key: this.nextKey++, include: true, title: '', description: null, priority: 'P2', source: null,
      targetDate: null, acceptanceCriteria: [], evidence: null, duplicateOf: null, duplicateTitle: null }]);
    this.save();
  }
  setPriority(d: ReviewDraft, p: RequirementPriority) { d.priority = p; this.touch(); }

  async createSelected() {
    const rows = this.included();
    if (!rows.length) { this.createError.set('Tick at least one draft to create.'); return; }
    if (!this.projectId()) { this.createError.set('Choose the project first.'); return; }
    if (this.problems()) { this.showProblems.set(true); this.createError.set('Fix the highlighted drafts first.'); return; }
    this.creating.set(true);
    this.createError.set(null);
    try {
      const made = await this.requirementsService.createBatch(toRequirements(rows, this.projectId()!, this.createStatus()));
      this.created.set(made);
      const done = new Set(rows.map(d => d.key));
      this.drafts.set(this.drafts().filter(d => !done.has(d.key)));
      if (!this.drafts().length) this.questions.set([]);
      this.save();
    } catch (err) {
      this.createError.set(((err as HttpErrorResponse)?.error?.message || 'Could not create the requirements.') + ' Nothing was created.');
    } finally {
      this.creating.set(false);
    }
  }

  startOver() {
    if ((this.drafts().length || this.text().trim()) && !confirm('Discard the notes and drafts?')) return;
    this.drafts.set([]); this.questions.set([]); this.text.set(''); this.lastRun.set(null);
    this.created.set([]); this.extractError.set(null); this.createError.set(null); this.fileNote.set(null);
    this.save();
  }

  projectCode() { return this.projects().find(p => p.id === this.projectId())?.code ?? null; }
  projectName() { return this.projects().find(p => p.id === this.projectId())?.name ?? ''; }
  trackKey(_: number, d: ReviewDraft) { return d.key; }
  trackIndex(i: number) { return i; }

  // ---------- local persistence (so a refresh doesn't throw away a paid-for extraction) ----------

  private save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        projectId: this.projectId(), text: this.text(), questions: this.questions(),
        drafts: this.drafts().map(({ key, ...d }) => d)
      }));
    } catch { /* storage unavailable or full: not critical */ }
  }

  private restore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const s = JSON.parse(raw);
      if (typeof s.text === 'string') this.text.set(s.text);
      if (typeof s.projectId === 'string') this.projectId.set(s.projectId);
      if (Array.isArray(s.questions)) this.questions.set(s.questions.filter((q: unknown) => typeof q === 'string'));
      if (Array.isArray(s.drafts)) {
        this.drafts.set(s.drafts.filter((d: any) => d && typeof d.title === 'string').map((d: any) => ({
          ...d, key: this.nextKey++, include: d.include !== false,
          priority: ['P0', 'P1', 'P2', 'P3'].includes(d.priority) ? d.priority : 'P2',
          acceptanceCriteria: Array.isArray(d.acceptanceCriteria) ? d.acceptanceCriteria.filter((c: unknown) => typeof c === 'string') : []
        })));
      }
    } catch { /* ignore corrupt state */ }
  }

  private stopTimer() { if (this.timer) { clearInterval(this.timer); this.timer = null; } }
}
