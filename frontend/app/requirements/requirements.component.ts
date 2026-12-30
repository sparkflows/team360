import { ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Params, Router, RouterModule } from '@angular/router';
import { Subscription } from 'rxjs';
import { Requirement, RequirementsService } from './requirements.service';
import { markdownPreviewLines } from '../components/markdown/markdown';
import { WorkItemsService } from '../work-items/work-items.service';
import { AuthService } from '../auth/auth.service';

const PRIORITY_LABELS: Record<string, string> = { P0: 'P0 Blocker', P1: 'P1 High', P2: 'P2 Medium', P3: 'P3 Low' };
const STATUS_ORDER = ['Draft', 'In Review', 'Approved', 'Declined'];
/** Requirements still being worked on (not yet approved or declined). */
const OPEN_STATUSES = new Set(['Draft', 'In Review']);
const NO_SOURCE = '__none';
/** Stage filter value matching every open status (Draft or In Review). */
const OPEN_STAGE = 'Open';
const SEARCH_URL_DEBOUNCE_MS = 300;
const CLOCK_TICK_MS = 30_000;

interface RequirementRow {
  id: string; title: string; desc: string; entity: string; dept: string; origin: string;
  priority: string; status: string;
  link: any[];
  raw: Requirement;
  /** Lower-cased code, title, description, project, company, source and criteria for search. */
  searchText: string;
}

export interface RequirementFilters {
  search: string;
  company: string;   // company name
  project: string;   // project code
  status: string;    // Draft | In Review | Approved | Declined, or OPEN_STAGE
  priority: string;  // P0..P3
  source: string;    // exact "requested by" value, or NO_SOURCE
}

export const EMPTY_FILTERS: RequirementFilters = { search: '', company: '', project: '', status: '', priority: '', source: '' };

export interface RequirementKpis {
  total: number;
  byStatus: { status: string; count: number }[];
  approvedPct: number | null;
  openBlockers: number;
  blockerProjects: string[];     // project codes with open P0s
  withCriteria: number;
  criteriaCoveragePct: number | null;
  totalCriteria: number;
  verifiedCriteria: number;
  verifiedPct: number | null;      // verified / total criteria
  fullyVerified: number;           // requirements with every criterion verified
}

export function computeRequirementKpis(reqs: Requirement[]): RequirementKpis {
  const total = reqs.length;
  const counts = new Map<string, number>();
  reqs.forEach(r => counts.set(r.status ?? 'Draft', (counts.get(r.status ?? 'Draft') ?? 0) + 1));
  const blockers = reqs.filter(r => r.priority === 'P0' && OPEN_STATUSES.has(r.status ?? 'Draft'));
  const withCriteria = reqs.filter(r => (r.acceptanceCriteria?.length ?? 0) > 0).length;
  const totalCriteria = reqs.reduce((s, r) => s + (r.acceptanceCriteria?.length ?? 0), 0);
  const verifiedCriteria = reqs.reduce((s, r) => s + Math.min(r.verifiedCount ?? 0, r.acceptanceCriteria?.length ?? 0), 0);
  return {
    total,
    byStatus: STATUS_ORDER.filter(s => counts.has(s)).map(s => ({ status: s, count: counts.get(s)! })),
    approvedPct: total ? ((counts.get('Approved') ?? 0) / total) * 100 : null,
    openBlockers: blockers.length,
    blockerProjects: [...new Set(blockers.map(r => r.projectCode ?? r.projectId))].sort(),
    withCriteria,
    criteriaCoveragePct: total ? (withCriteria / total) * 100 : null,
    totalCriteria,
    verifiedCriteria,
    verifiedPct: totalCriteria ? (verifiedCriteria / totalCriteria) * 100 : null,
    fullyVerified: reqs.filter(r => (r.acceptanceCriteria?.length ?? 0) > 0 && (r.verifiedCount ?? 0) >= r.acceptanceCriteria!.length).length
  };
}

export interface DecompositionKpi {
  approved: number;          // approved requirements
  decomposed: number;        // approved requirements with at least one work item
  pct: number | null;
  linkedItems: number;       // work items linked to any requirement
}

/** How many approved requirements have been broken down into work items. */
export function computeDecomposition(reqs: Requirement[], workItemRequirementIds: (string | null | undefined)[]): DecompositionKpi {
  const linked = new Set(workItemRequirementIds.filter((x): x is string => !!x));
  const approved = reqs.filter(r => r.status === 'Approved');
  const decomposed = approved.filter(r => r.id && linked.has(r.id)).length;
  return {
    approved: approved.length,
    decomposed,
    pct: approved.length ? (decomposed / approved.length) * 100 : null,
    linkedItems: workItemRequirementIds.filter(Boolean).length
  };
}

export function filterRequirements(rows: RequirementRow[], f: RequirementFilters): RequirementRow[] {
  const terms = f.search.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(row => {
    const r = row.raw;
    if (f.company && (r.companyName ?? '') !== f.company) return false;
    if (f.project && r.projectCode !== f.project) return false;
    if (f.status === OPEN_STAGE ? !OPEN_STATUSES.has(r.status ?? 'Draft') : f.status && (r.status ?? 'Draft') !== f.status) return false;
    if (f.priority && r.priority !== f.priority) return false;
    if (f.source === NO_SOURCE ? !!r.source : f.source && r.source !== f.source) return false;
    return terms.every(t => row.searchText.includes(t));
  });
}

/** Quotes a CSV cell, and defuses spreadsheet formula injection (=, +, -, @ prefixes). */
function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** "1. [x] text" per line; falls back to the plain list when verification state isn't present. */
function criteriaLines(r: Requirement): string {
  const list = r.criteria ?? (r.acceptanceCriteria ?? []).map((text, index) => ({ index, text, verified: false }));
  return list.map(c => `${c.index + 1}. [${c.verified ? 'x' : ' '}] ${c.text}`).join('\n');
}

export function requirementsToCsv(rows: RequirementRow[]): string {
  const header = ['Code', 'Title', 'Status', 'Priority', 'Project Code', 'Project', 'Company', 'Requested By',
    'Target Date', 'Criteria Verified', 'Acceptance Criteria', 'Description', 'Created', 'Updated'];
  const lines = rows.map(({ raw: r }) => [
    r.code, r.title, r.status, r.priority, r.projectCode, r.projectName, r.companyName, r.source, r.targetDate,
    r.acceptanceCriteria?.length ? `${r.verifiedCount ?? 0}/${r.acceptanceCriteria.length}` : '',
    criteriaLines(r), r.description, r.createdAt, r.updatedAt
  ].map(csvCell).join(','));
  return [header.map(csvCell).join(','), ...lines].join('\r\n');
}

@Component({
  selector: 'app-requirements',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule],
  templateUrl: './requirements.component.html',
  styleUrls: ['./requirements.component.scss']
})
export class RequirementsComponent implements OnInit, OnDestroy {
  private requirementsService = inject(RequirementsService);
  protected auth = inject(AuthService);
  /** The app is zoneless: plain fields changed after an await/timer don't re-render unless we say so. */
  private cdr = inject(ChangeDetectorRef);
  private workItemsService = inject(WorkItemsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly statusOptions = STATUS_ORDER;
  readonly priorityOptions = Object.entries(PRIORITY_LABELS).map(([value, label]) => ({ value, label }));
  readonly NO_SOURCE = NO_SOURCE;
  readonly OPEN_STAGE = OPEN_STAGE;

  /** Code of a requirement just created, passed via navigation state, to highlight it. */
  justCreated: string | null = history.state?.created ?? null;
  loading = true;
  loadError: string | null = null;
  refreshing = false;
  refreshError: string | null = null;
  loadedAt: Date | null = null;
  now = new Date();
  linkCopied = false;

  requirements: RequirementRow[] = [];
  kpis: RequirementKpis = computeRequirementKpis([]);
  /** Null when work items couldn't be loaded (the card says so instead of showing 0%). */
  decomposition: DecompositionKpi | null = null;
  filters: RequirementFilters = { ...EMPTY_FILTERS };

  companyOptions: string[] = [];
  projectOptions: { code: string; name: string }[] = [];
  sourceOptions: string[] = [];
  hasNoSource = false;

  @ViewChild('searchBox') searchBox?: ElementRef<HTMLInputElement>;
  private paramsSub?: Subscription;
  private urlTimer: ReturnType<typeof setTimeout> | null = null;
  private clock?: ReturnType<typeof setInterval>;
  /** Serialized query matching the current filters; lets us ignore our own navigations echoing back. */
  private lastWrittenQuery: string | null = null;

  async ngOnInit() {
    this.paramsSub = this.route.queryParamMap.subscribe(p => this.applyParams(p));
    this.clock = setInterval(() => { this.now = new Date(); this.cdr.markForCheck(); }, CLOCK_TICK_MS);
    await this.load();
  }

  ngOnDestroy() {
    this.paramsSub?.unsubscribe();
    if (this.urlTimer) clearTimeout(this.urlTimer);
    if (this.clock) clearInterval(this.clock);
  }

  // ---------- data ----------

  async refresh() {
    if (this.loading || this.refreshing) return;
    this.refreshing = true;
    this.refreshError = null;
    await this.load(true);
    this.refreshing = false;
    this.cdr.markForCheck();
  }

  private async load(isRefresh = false) {
    try {
      const [list, workItems] = await Promise.all([
        this.requirementsService.list(),
        this.workItemsService.list().catch(() => null) // the card degrades; the page still works
      ]);
      this.requirements = list.map(r => this.toRow(r));
      this.kpis = computeRequirementKpis(list);
      this.decomposition = workItems ? computeDecomposition(list, workItems.map(w => w.requirementId)) : null;
      this.buildOptions(list);
      this.dropUnknownFilterValues();
      this.loadError = null;
      this.loadedAt = this.now = new Date();
    } catch {
      if (isRefresh) this.refreshError = 'Refresh failed';
      else this.loadError = 'Could not load requirements. Is the backend running?';
    } finally {
      this.loading = false;
      this.cdr.markForCheck();
    }
  }

  private buildOptions(list: Requirement[]) {
    const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
    this.companyOptions = uniq(list.map(r => r.companyName));
    const projects = new Map<string, string>();
    list.forEach(r => { if (r.projectCode) projects.set(r.projectCode, r.projectName ?? r.projectCode); });
    this.projectOptions = [...projects].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name));
    this.sourceOptions = uniq(list.map(r => r.source));
    this.hasNoSource = list.some(r => !r.source);
  }

  /** A value from an old/shared link that matches nothing would hide every row behind a blank dropdown. */
  private dropUnknownFilterValues() {
    const f = this.filters;
    let changed = false;
    if (f.company && !this.companyOptions.includes(f.company)) { f.company = ''; changed = true; }
    if (f.project && !this.projectOptions.some(p => p.code === f.project)) { f.project = ''; changed = true; }
    if (f.source && f.source !== NO_SOURCE && !this.sourceOptions.includes(f.source)) { f.source = ''; changed = true; }
    if (changed) this.syncUrl();
  }

  private toRow(r: Requirement): RequirementRow {
    return {
      id: r.code ?? r.id ?? '',
      title: r.title,
      desc: markdownPreviewLines(r.description) || (r.acceptanceCriteria?.length ? `${r.acceptanceCriteria.length} acceptance criteria` : ''),
      entity: `${r.projectCode ?? ''} ${r.projectName ?? ''}`.trim(),
      dept: r.companyName ?? '',
      origin: r.source ?? '—',
      priority: PRIORITY_LABELS[r.priority] ?? r.priority,
      status: r.status ?? 'Draft',
      link: ['/requirements', r.code ?? r.id],
      raw: r,
      searchText: [r.code, r.title, r.description, r.projectCode, r.projectName, r.companyName, r.source,
                   PRIORITY_LABELS[r.priority], r.status, ...(r.acceptanceCriteria ?? [])]
        .filter(Boolean).join(' ').toLowerCase()
    };
  }

  // ---------- view ----------

  get visible(): RequirementRow[] { return filterRequirements(this.requirements, this.filters); }

  get filtersActive(): boolean {
    const f = this.filters;
    return !!(f.search.trim() || f.company || f.project || f.status || f.priority || f.source);
  }

  get syncedAgo(): string {
    if (!this.loadedAt) return '';
    const sec = Math.max(0, Math.round((this.now.getTime() - this.loadedAt.getTime()) / 1000));
    if (sec < 60) return 'just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    return hr < 24 ? `${hr}h ago` : `${Math.floor(hr / 24)}d ago`;
  }

  setFilter<K extends keyof RequirementFilters>(key: K, value: RequirementFilters[K]) {
    this.filters = { ...this.filters, [key]: value };
    this.syncUrl(key === 'search');
  }

  clearFilters() {
    this.filters = { ...EMPTY_FILTERS };
    this.syncUrl();
  }

  /** Quick filter from the KPI card: exactly the requirements it counts. */
  showOpenBlockers() {
    this.filters = { ...EMPTY_FILTERS, priority: 'P0', status: OPEN_STAGE };
    this.syncUrl();
  }

  async copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      this.linkCopied = true;
      this.cdr.markForCheck();
      setTimeout(() => { this.linkCopied = false; this.cdr.markForCheck(); }, 2000);
    } catch { /* clipboard unavailable (e.g. insecure context): nothing to do */ }
  }

  exportCsv() {
    const rows = this.visible;
    if (!rows.length) return;
    const blob = new Blob(['﻿' + requirementsToCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    a.href = url;
    a.download = `requirements-${stamp}${this.filtersActive ? '-filtered' : ''}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /** "/" focuses search (as the hint promises) unless you're already typing somewhere; Esc clears it. */
  @HostListener('document:keydown', ['$event'])
  onKeydown(e: KeyboardEvent) {
    const box = this.searchBox?.nativeElement;
    if (!box) return;
    const target = e.target as HTMLElement | null;
    const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
    if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      box.focus();
      box.select();
    } else if (e.key === 'Escape' && document.activeElement === box) {
      this.setFilter('search', '');
      box.blur();
    }
  }

  // ---------- URL <-> filters ----------

  private toParams(): Params {
    const f = this.filters;
    return {
      q: f.search.trim() || null,
      company: f.company || null,
      project: f.project || null,
      status: f.status ? f.status.toLowerCase().replace(' ', '-') : null,
      priority: f.priority ? f.priority.toLowerCase() : null,
      source: f.source || null
    };
  }

  private static serialize(p: Params): string {
    return Object.keys(p).filter(k => p[k] != null && p[k] !== '').sort().map(k => `${k}=${p[k]}`).join('&');
  }

  /** Writes filters to the URL (replacing the history entry); search is debounced. */
  syncUrl(debounce = false) {
    if (this.urlTimer) { clearTimeout(this.urlTimer); this.urlTimer = null; }
    const write = () => {
      this.urlTimer = null;
      const params = this.toParams();
      this.lastWrittenQuery = RequirementsComponent.serialize(params);
      this.router.navigate([], { relativeTo: this.route, queryParams: params, replaceUrl: true });
    };
    if (debounce) this.urlTimer = setTimeout(write, SEARCH_URL_DEBOUNCE_MS);
    else write();
  }

  applyParams(params: ParamMap) {
    const incoming: Params = {};
    params.keys.forEach(k => incoming[k] = params.get(k));
    if (this.urlTimer || RequirementsComponent.serialize(incoming) === this.lastWrittenQuery) return;

    const status = [...STATUS_ORDER, OPEN_STAGE].find(s => s.toLowerCase().replace(' ', '-') === (params.get('status') ?? '').toLowerCase());
    const priority = (params.get('priority') ?? '').toUpperCase();
    this.filters = {
      search: params.get('q') ?? '',
      company: params.get('company') ?? '',
      project: params.get('project') ?? '',
      status: status ?? '',
      priority: PRIORITY_LABELS[priority] ? priority : '',
      source: params.get('source') ?? ''
    };
    this.lastWrittenQuery = RequirementsComponent.serialize(incoming);
    this.cdr.markForCheck();
  }
}
