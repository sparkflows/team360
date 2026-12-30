import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { Project, ProjectsService } from '../../projects/projects.service';
import { WorkItem, WorkItemDependency, WorkItemsService } from '../work-items.service';
import { NODE_H, NODE_W, computeStats, isWaitingEdge, layout } from './dependency-graph';

import { AuthService } from '../../auth/auth.service';
/**
 * Blocking dependencies between work items: summary, a layered graph and the list of links.
 * Signals throughout (the app is zoneless).
 */
@Component({
  selector: 'app-dependencies',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './dependencies.component.html',
  styleUrls: ['./dependencies.component.scss']
})
export class DependenciesComponent implements OnInit {
  readonly auth = inject(AuthService);
  private workItemsService = inject(WorkItemsService);
  private projectsService = inject(ProjectsService);
  private route = inject(ActivatedRoute);

  readonly NODE_W = NODE_W;
  readonly NODE_H = NODE_H;

  edges = signal<WorkItemDependency[]>([]);
  items = signal<WorkItem[]>([]);
  projects = signal<Project[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);

  projectFilter = signal('');
  openOnly = signal(true);
  chainOnly = signal(false);

  // add-link form
  newBlocker = signal<string | null>(null);
  newBlocked = signal<string | null>(null);
  adding = signal(false);
  addError = signal<string | null>(null);
  removingId = signal<string | null>(null);
  listError = signal<string | null>(null);

  /** Edges after project / open-only filters (stats are computed on these). */
  filtered = computed(() => {
    const pf = this.projectFilter();
    let list = this.edges();
    if (pf) list = list.filter(e => e.blocker.projectId === pf || e.blocked.projectId === pf);
    // An edge stops mattering once the blocked item is done.
    if (this.openOnly()) list = list.filter(e => e.blocked.status !== 'Done');
    return list;
  });

  stats = computed(() => computeStats(this.filtered()));
  chainIds = computed(() => new Set(this.stats().longestChain.map(r => r.id)));

  /** What the graph draws: everything filtered, or just consecutive links along the longest chain. */
  graphEdges = computed(() => {
    if (!this.chainOnly()) return this.filtered();
    const chain = this.stats().longestChain;
    const pairs = new Set(chain.slice(1).map((r, i) => chain[i].id + '>' + r.id));
    return this.filtered().filter(e => pairs.has(e.blocker.id + '>' + e.blocked.id));
  });
  graph = computed(() => layout(this.graphEdges(), this.chainIds()));

  /** Item choices for the add form, filtered to the selected project. */
  itemOptions = computed(() => {
    const pf = this.projectFilter();
    return this.items().filter(w => !pf || w.projectId === pf)
      .sort((a, b) => (a.projectCode ?? '').localeCompare(b.projectCode ?? '') || (a.code ?? '').localeCompare(b.code ?? ''));
  });

  async ngOnInit() {
    const [edges, items, projects] = await Promise.allSettled([
      this.workItemsService.dependencies(), this.workItemsService.list(), this.projectsService.fetchProjects()
    ]);
    if (edges.status === 'fulfilled') this.edges.set(edges.value);
    else this.loadError.set('Could not load dependencies. Is the backend running?');
    if (items.status === 'fulfilled') this.items.set(items.value);
    if (projects.status === 'fulfilled') this.projects.set([...projects.value].sort((a, b) => a.name.localeCompare(b.name)));
    const ref = this.route.snapshot.queryParamMap.get('project');
    const p = ref ? this.projects().find(x => x.id === ref || x.code === ref) : undefined;
    if (p) this.projectFilter.set(p.id!);
    this.loading.set(false);
  }

  async addLink() {
    const blocker = this.newBlocker(), blocked = this.newBlocked();
    if (!blocker || !blocked) { this.addError.set('Pick both work items.'); return; }
    if (blocker === blocked) { this.addError.set("A work item can't depend on itself."); return; }
    this.adding.set(true);
    this.addError.set(null);
    try {
      const e = await this.workItemsService.addDependency(blocker, blocked);
      this.edges.update(list => [...list, e]);
      this.newBlocker.set(null);
      this.newBlocked.set(null);
    } catch (err) {
      this.addError.set((err as HttpErrorResponse)?.error?.message || 'Could not add the dependency.');
    } finally {
      this.adding.set(false);
    }
  }

  async removeLink(e: WorkItemDependency) {
    if (!confirm(`Remove "${e.blocker.code} blocks ${e.blocked.code}"?`)) return;
    this.removingId.set(e.id);
    this.listError.set(null);
    try {
      await this.workItemsService.removeDependency(e.id);
      this.edges.update(list => list.filter(x => x.id !== e.id));
    } catch (err) {
      this.listError.set((err as HttpErrorResponse)?.error?.message || 'Could not remove the dependency.');
    } finally {
      this.removingId.set(null);
    }
  }

  waiting(e: WorkItemDependency) { return isWaitingEdge(e); }
  statusClass(s?: string) { return 's-' + (s ?? 'To Do').toLowerCase().replace(/\s+/g, '-'); }
  trackEdge(_: number, e: { edge?: WorkItemDependency; id?: string }) { return e.edge?.id ?? e.id; }
}
