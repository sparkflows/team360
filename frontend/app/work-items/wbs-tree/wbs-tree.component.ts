import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../auth/auth.service';
import { HmPipe } from '../../components/hm/hm.pipe';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { Project, ProjectsService } from '../../projects/projects.service';
import { Requirement, RequirementsService } from '../../requirements/requirements.service';
import { WorkItem, WorkItemsService } from '../work-items.service';

/** Roll-up totals for a node: everything below it. */
export interface Rollup {
  items: number;      // work items underneath
  done: number;
  blocked: number;
  estimate: number;   // hours
  logged: number;     // hours
  pct: number | null; // done / items
}

export type NodeKind = 'project' | 'requirement' | 'unlinked' | 'item';

export interface WbsNode {
  key: string;                 // unique, stable across rebuilds (used for expand state)
  kind: NodeKind;
  level: number;               // 0 project, 1 requirement/unlinked group, 2 item
  code?: string;
  title: string;
  rollup: Rollup;
  children: WbsNode[];
  project?: Project;
  requirement?: Requirement;
  item?: WorkItem;
}

function rollupOf(items: WorkItem[]): Rollup {
  const done = items.filter(w => w.status === 'Done').length;
  return {
    items: items.length,
    done,
    blocked: items.filter(w => w.status === 'Blocked').length,
    estimate: items.reduce((s, w) => s + (w.estimateHours ?? 0), 0),
    logged: items.reduce((s, w) => s + (w.loggedHours ?? 0), 0),
    pct: items.length ? (done / items.length) * 100 : null
  };
}

const STATUS_ORDER: Record<string, number> = { 'Blocked': 0, 'In Progress': 1, 'In Review': 2, 'To Do': 3, 'Done': 4 };

/**
 * Builds Project › Requirement › Work item. Work items without a requirement go under a per-project
 * "Not linked to a requirement" group. Projects appear if they have requirements or work items
 * (or if `alwaysShowProjectId` names them, e.g. the filtered project).
 */
export function buildWbs(projects: Project[], requirements: Requirement[], items: WorkItem[], alwaysShowProjectId?: string): WbsNode[] {
  const itemSort = (a: WorkItem, b: WorkItem) =>
    (STATUS_ORDER[a.status ?? 'To Do'] - STATUS_ORDER[b.status ?? 'To Do']) || (a.code ?? '').localeCompare(b.code ?? '');
  const itemNode = (w: WorkItem): WbsNode => ({
    key: 'i:' + w.id, kind: 'item', level: 2, code: w.code, title: w.title, rollup: rollupOf([w]), children: [], item: w
  });

  const byProject = new Map<string, { reqs: Requirement[]; items: WorkItem[] }>();
  const bucket = (id: string) => { if (!byProject.has(id)) byProject.set(id, { reqs: [], items: [] }); return byProject.get(id)!; };
  requirements.forEach(r => bucket(r.projectId).reqs.push(r));
  items.forEach(w => bucket(w.projectId).items.push(w));
  if (alwaysShowProjectId) bucket(alwaysShowProjectId);

  const nodes: WbsNode[] = [];
  for (const [projectId, { reqs, items: pItems }] of byProject) {
    const project = projects.find(p => p.id === projectId);
    const reqIds = new Set(reqs.map(r => r.id));
    const children: WbsNode[] = [...reqs]
      .sort((a, b) => (a.priority ?? 'P2').localeCompare(b.priority ?? 'P2') || (a.code ?? '').localeCompare(b.code ?? ''))
      .map(r => {
        const its = pItems.filter(w => w.requirementId === r.id).sort(itemSort);
        return { key: 'r:' + r.id, kind: 'requirement' as const, level: 1, code: r.code, title: r.title,
                 rollup: rollupOf(its), children: its.map(itemNode), requirement: r };
      });
    // Unlinked: no requirement, or a requirement we can't see (e.g. filtered out / stale link).
    const loose = pItems.filter(w => !w.requirementId || !reqIds.has(w.requirementId)).sort(itemSort);
    if (loose.length) {
      children.push({ key: 'u:' + projectId, kind: 'unlinked', level: 1, title: 'Not linked to a requirement',
                      rollup: rollupOf(loose), children: loose.map(itemNode) });
    }
    const sample = pItems[0] ?? undefined;
    nodes.push({
      key: 'p:' + projectId, kind: 'project', level: 0,
      code: project?.code ?? sample?.projectCode ?? reqs[0]?.projectCode,
      title: project?.name ?? sample?.projectName ?? reqs[0]?.projectName ?? 'Unknown project',
      rollup: rollupOf(pItems), children, project
    });
  }
  return nodes.sort((a, b) => a.title.localeCompare(b.title));
}

/** Depth-first list of the rows to show, honouring the expanded set. */
export function visibleRows(roots: WbsNode[], expanded: Set<string>): WbsNode[] {
  const out: WbsNode[] = [];
  const walk = (n: WbsNode) => { out.push(n); if (expanded.has(n.key)) n.children.forEach(walk); };
  roots.forEach(walk);
  return out;
}

/** Keys of nodes with children at or above `maxLevel` (what "expand to level" opens). */
export function allKeys(roots: WbsNode[], maxLevel: number): string[] {
  const keys: string[] = [];
  const walk = (n: WbsNode) => { if (n.level <= maxLevel && n.children.length) keys.push(n.key); n.children.forEach(walk); };
  roots.forEach(walk);
  return keys;
}

/** Quotes a CSV cell and defuses spreadsheet formula injection. */
function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** Whole tree (ignores collapse state), one row per node with its level and roll-ups. */
export function wbsToCsv(roots: WbsNode[], everyonesHours = true): string {
  const header = ['Level', 'Kind', 'Code', 'Title', 'Project', 'Requirement', 'Status', 'Priority', 'Assignee',
    'Items', 'Done', 'Blocked', 'Progress %', 'Estimate (h)', ...(everyonesHours ? ['Logged (h)', 'Variance (h)'] : ['Your hours (h)'])];
  const rows: string[] = [header.join(',')];
  const walk = (n: WbsNode, project: string, req: string) => {
    const status = n.item?.status ?? n.requirement?.status ?? n.project?.status ?? '';
    const priority = n.item?.priority ?? n.requirement?.priority ?? '';
    rows.push([n.level + 1, n.kind, n.code, n.title, project, req, status, priority, n.item?.assigneeName,
      n.rollup.items, n.rollup.done, n.rollup.blocked, n.rollup.pct == null ? '' : n.rollup.pct.toFixed(0),
      n.rollup.estimate, n.rollup.logged, ...(everyonesHours ? [(n.rollup.logged - n.rollup.estimate).toFixed(2)] : [])].map(csvCell).join(','));
    const nextProject = n.kind === 'project' ? `${n.code ?? ''} ${n.title}`.trim() : project;
    const nextReq = n.kind === 'requirement' ? n.code ?? '' : n.kind === 'unlinked' ? '(none)' : req;
    n.children.forEach(c => walk(c, nextProject, nextReq));
  };
  roots.forEach(r => walk(r, '', ''));
  return rows.join('\r\n');
}

/**
 * Work breakdown: Project › Requirement › Work item with roll-ups.
 * All state is in signals (the app is zoneless).
 */
@Component({
  selector: 'app-wbs-tree',
  standalone: true,
  imports: [HmPipe, CommonModule, FormsModule, RouterModule],
  templateUrl: './wbs-tree.component.html',
  styleUrls: ['./wbs-tree.component.scss']
})
export class WbsTreeComponent implements OnInit {
  readonly auth = inject(AuthService);
  private projectsService = inject(ProjectsService);
  private requirementsService = inject(RequirementsService);
  private workItemsService = inject(WorkItemsService);
  private route = inject(ActivatedRoute);

  projects = signal<Project[]>([]);
  requirements = signal<Requirement[]>([]);
  items = signal<WorkItem[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);

  search = signal('');
  projectFilter = signal('');
  hideDone = signal(false);
  expanded = signal<Set<string>>(new Set());

  /** Items after search / hide-done; requirements after search (a matching item keeps its requirement). */
  private filtered = computed(() => {
    const terms = this.search().toLowerCase().split(/\s+/).filter(Boolean);
    const pf = this.projectFilter();
    const match = (...parts: (string | null | undefined)[]) => {
      const hay = parts.filter(Boolean).join(' ').toLowerCase();
      return terms.every(t => hay.includes(t));
    };
    let items = this.items().filter(w => !pf || w.projectId === pf);
    if (this.hideDone()) items = items.filter(w => w.status !== 'Done');
    let reqs = this.requirements().filter(r => !pf || r.projectId === pf);
    if (terms.length) {
      const reqMatch = new Set(reqs.filter(r => match(r.code, r.title, r.description)).map(r => r.id));
      items = items.filter(w => match(w.code, w.title, w.assigneeName, w.type) || (!!w.requirementId && reqMatch.has(w.requirementId)));
      const keepReq = new Set<string | null | undefined>([...reqMatch, ...items.map(w => w.requirementId)]);
      reqs = reqs.filter(r => keepReq.has(r.id));
    }
    return { items, reqs };
  });

  tree = computed(() => {
    const { items, reqs } = this.filtered();
    return buildWbs(this.projects(), reqs, items, this.projectFilter() || undefined);
  });
  rows = computed(() => visibleRows(this.tree(), this.expanded()));

  /** Header cards, over the filtered tree. */
  summary = computed(() => {
    const { items, reqs } = this.filtered();
    const linked = new Set(items.map(w => w.requirementId).filter(Boolean));
    const reqIds = new Set(reqs.map(r => r.id));
    const approved = reqs.filter(r => r.status === 'Approved');
    return {
      ...rollupOf(items),
      requirements: reqs.length,
      notBrokenDown: reqs.filter(x => !linked.has(x.id)).length,
      approved: approved.length,
      approvedDecomposed: approved.filter(x => linked.has(x.id)).length,
      unlinked: items.filter(w => !w.requirementId || !reqIds.has(w.requirementId)).length,
      openP0: items.filter(w => w.priority === 'P0' && w.status !== 'Done').length
    };
  });

  filtersActive = computed(() => !!(this.search().trim() || this.projectFilter() || this.hideDone()));

  async ngOnInit() {
    const [p, r, w] = await Promise.allSettled([
      this.projectsService.fetchProjects(), this.requirementsService.list(), this.workItemsService.list()
    ]);
    if (p.status === 'fulfilled') this.projects.set([...p.value].sort((a, b) => a.name.localeCompare(b.name)));
    if (r.status === 'fulfilled') this.requirements.set(r.value);
    if (w.status === 'fulfilled') this.items.set(w.value);
    if (w.status === 'rejected' || r.status === 'rejected') this.loadError.set('Could not load requirements or work items. Is the backend running?');

    const ref = this.route.snapshot.queryParamMap.get('project');
    const proj = ref ? this.projects().find(x => x.id === ref || x.code === ref) : undefined;
    if (proj) this.projectFilter.set(proj.id!);

    this.expandTo(1); // projects + requirements open, so work items are visible
    this.loading.set(false);
  }

  // ---------- expand / collapse ----------
  toggle(n: WbsNode) {
    if (!n.children.length) return;
    const next = new Set(this.expanded());
    if (next.has(n.key)) next.delete(n.key); else next.add(n.key);
    this.expanded.set(next);
  }
  isOpen(n: WbsNode) { return this.expanded().has(n.key); }
  /** -1 = everything collapsed (projects only), 0 = requirements visible, 1 = work items visible. */
  expandTo(level: number) { this.expanded.set(new Set(level < 0 ? [] : allKeys(this.tree(), level))); }

  setProject(id: string) { this.projectFilter.set(id); this.expandTo(1); }
  /**
   * Re-expand on every search change, including clearing it: nodes hidden by the search aren't in the expanded
   * set, so without this they'd come back collapsed and hide their items.
   */
  setSearch(q: string) { this.search.set(q); this.expandTo(1); }
  clear() { this.search.set(''); this.projectFilter.set(''); this.hideDone.set(false); this.expandTo(1); }

  exportCsv() {
    const tree = this.tree();
    if (!tree.length) return;
    const blob = new Blob(['﻿' + wbsToCsv(tree, this.auth.seesAllHours())], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    a.href = url;
    a.download = `wbs-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ---------- view helpers ----------
  trackKey(_: number, n: WbsNode) { return n.key; }
  variance(n: WbsNode) { return n.rollup.logged - n.rollup.estimate; }
  statusClass(s?: string) { return 's-' + (s ?? 'To Do').toLowerCase().replace(/\s+/g, '-'); }
  initials(name?: string | null) { return name ? name.trim().split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase() : ''; }
}
