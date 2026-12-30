import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { HmPipe } from '../../components/hm/hm.pipe';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { AuthService, CurrentUser } from '../../auth/auth.service';
import { Project, ProjectsService } from '../../projects/projects.service';
import { EstimationRound, EstimationSummary, WorkItem, WorkItemsService } from '../work-items.service';
import { MarkdownViewComponent } from '../../components/markdown/markdown-view.component';
import { HOUR_CARDS, accuracy, needsEstimate, openEstimatedHours } from './estimation-math';

type Queue = 'needs' | 'voting' | 'all';

/**
 * Planning poker on real work items plus how accurate past estimates were.
 * Signals throughout (the app is zoneless).
 */
@Component({
  selector: 'app-estimation',
  standalone: true,
  imports: [HmPipe, CommonModule, FormsModule, RouterModule, MarkdownViewComponent],
  templateUrl: './estimation.component.html',
  styleUrls: ['./estimation.component.scss']
})
export class EstimationComponent implements OnInit {
  private workItemsService = inject(WorkItemsService);
  private projectsService = inject(ProjectsService);
  readonly auth = inject(AuthService);
  private route = inject(ActivatedRoute);

  readonly cards = HOUR_CARDS;

  items = signal<WorkItem[]>([]);
  projects = signal<Project[]>([]);
  summaries = signal<Map<string, EstimationSummary>>(new Map());
  me = signal<CurrentUser | null>(null);
  loading = signal(true);
  loadError = signal<string | null>(null);

  project = signal('');
  queue = signal<Queue>('needs');

  selectedId = signal<string | null>(null);
  round = signal<EstimationRound | null>(null);
  roundLoading = signal(false);
  busy = signal<string | null>(null);   // which action is running
  error = signal<string | null>(null);
  customHours = signal<number | null>(null);
  acceptHours = signal<number | null>(null);

  private scoped = computed(() => this.items().filter(w => !this.project() || w.projectId === this.project()));
  /** Open items in the chosen queue. */
  queueItems = computed(() => {
    const sums = this.summaries();
    const open = this.scoped().filter(w => w.status !== 'Done');
    const list = this.queue() === 'needs' ? needsEstimate(open)
      : this.queue() === 'voting' ? open.filter(w => (sums.get(w.id!)?.votes ?? 0) > 0)
      : open;
    return [...list].sort((a, b) => (sums.get(b.id!)?.votes ?? 0) - (sums.get(a.id!)?.votes ?? 0)
      || (a.priority ?? 'P2').localeCompare(b.priority ?? 'P2') || (a.code ?? '').localeCompare(b.code ?? ''));
  });
  counts = computed(() => {
    const open = this.scoped().filter(w => w.status !== 'Done');
    const sums = this.summaries();
    return { needs: needsEstimate(open).length, voting: open.filter(w => (sums.get(w.id!)?.votes ?? 0) > 0).length, all: open.length };
  });
  acc = computed(() => accuracy(this.scoped()));
  openHours = computed(() => openEstimatedHours(this.auth.seesAllHours() ? this.scoped() : this.scoped().map(w => ({ ...w, loggedHours: null }))));
  selected = computed(() => this.items().find(w => w.id === this.selectedId()) ?? null);
  /** Finished items with estimate + logged time, worst overrun first. */
  history = computed(() => this.scoped()
    .filter(w => w.status === 'Done' && (w.estimateHours ?? 0) > 0 && (w.loggedHours ?? 0) > 0)
    .map(w => ({ w, ratio: w.loggedHours! / w.estimateHours! }))
    .sort((a, b) => Math.abs(b.ratio - 1) - Math.abs(a.ratio - 1))
    .slice(0, 15));

  async ngOnInit() {
    const [items, projects, sums] = await Promise.allSettled([
      this.workItemsService.list(), this.projectsService.fetchProjects(), this.workItemsService.estimationSummary()
    ]);
    if (items.status === 'fulfilled') this.items.set(items.value);
    else this.loadError.set('Could not load work items. Is the backend running?');
    if (projects.status === 'fulfilled') this.projects.set([...projects.value].sort((a, b) => a.name.localeCompare(b.name)));
    if (sums.status === 'fulfilled') this.summaries.set(new Map(sums.value.map(s => [s.workItemId, s])));
    this.auth.me().then(u => this.me.set(u));
    const ref = this.route.snapshot.queryParamMap.get('project');
    const p = ref ? this.projects().find(x => x.id === ref || x.code === ref) : undefined;
    if (p) this.project.set(p.id!);
    // Open the item named in ?item=, else the first in the queue.
    const itemRef = this.route.snapshot.queryParamMap.get('item');
    const first = (itemRef && this.items().find(w => w.id === itemRef || w.code === itemRef)) || this.queueItems()[0];
    this.loading.set(false);
    if (first) this.select(first);
  }

  async select(w: WorkItem) {
    this.selectedId.set(w.id!);
    this.error.set(null);
    this.customHours.set(null);
    this.roundLoading.set(true);
    try {
      this.setRound(await this.workItemsService.estimation(w.id!));
    } catch (err) {
      this.round.set(null);
      this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not load votes.');
    } finally {
      this.roundLoading.set(false);
    }
  }

  private setRound(r: EstimationRound) {
    this.round.set(r);
    // Pre-fill "accept" with the median once revealed.
    this.acceptHours.set(r.stats ? r.stats.median : null);
    // Keep the queue's vote counts in step.
    const next = new Map(this.summaries());
    next.set(r.workItemId, { workItemId: r.workItemId, votes: r.voteCount, revealed: r.revealed, acceptedHours: r.accepted?.hours ?? null });
    this.summaries.set(next);
  }

  private async run(label: string, fn: () => Promise<EstimationRound>) {
    this.busy.set(label);
    this.error.set(null);
    try {
      this.setRound(await fn());
    } catch (err) {
      const e = err as HttpErrorResponse;
      this.error.set(e?.status === 401 ? 'Sign in again to vote: your session isn\'t recognised.' : (e?.error?.message || 'Something went wrong.'));
    } finally {
      this.busy.set(null);
    }
  }

  vote(hours: number | null) {
    const id = this.selectedId();
    if (!id || hours == null || !(hours >= 0.5 && hours <= 1000)) { this.error.set('Pick hours between 0.5 and 1000.'); return; }
    return this.run('vote', () => this.workItemsService.vote(id, Number(hours)));
  }
  retract() { const id = this.selectedId(); if (id) return this.run('retract', () => this.workItemsService.retractVote(id)); return; }
  reveal() { const id = this.selectedId(); if (id) return this.run('reveal', () => this.workItemsService.reveal(id)); return; }
  revote() {
    const id = this.selectedId();
    if (!id || !confirm('Clear all votes and estimate again?')) return;
    return this.run('revote', () => this.workItemsService.revote(id));
  }
  async accept() {
    const id = this.selectedId(), h = this.acceptHours();
    if (!id || h == null || !(h >= 0.5 && h <= 1000)) { this.error.set('Enter the estimate to accept (0.5–1000 hours).'); return; }
    await this.run('accept', () => this.workItemsService.acceptEstimate(id, Number(h)));
    const r = this.round();
    if (r?.currentEstimate != null) this.items.update(list => list.map(w => w.id === id ? { ...w, estimateHours: r.currentEstimate } : w));
  }

  voteCount(w: WorkItem) { return this.summaries().get(w.id!)?.votes ?? 0; }
  isRevealed(w: WorkItem) { return !!this.summaries().get(w.id!)?.revealed; }
  initials(name?: string | null) { return name ? name.trim().split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase() : '?'; }
  trackById(_: number, w: WorkItem) { return w.id; }
}
