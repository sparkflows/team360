import { ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, ParamMap, Params, Router, RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { Subscription, firstValueFrom } from 'rxjs';
import { Project, ProjectsService } from '../projects.service';
import { BudgetLevel, budgetStatus, projectTimeline } from '../project-utils';
import { WorkItem, WorkItemsService } from '../../work-items/work-items.service';
import { todayIso } from '../../my-work/my-work-format';
import { environment } from '../../../environments/environment';

import { AuthService } from '../../auth/auth.service';
interface PortfolioRow {
  id: string; name: string; code: string; entity: string; location: string; tier: string; domain: string;
  health: string; healthClass: string; target: string; targetDate: string;
  budgetSpent: number; budgetAllocated: number; budgetPercentage: number;
  /** Spent as % of budget, null when no budget is set. */
  budgetPct: number | null; budgetLevel: BudgetLevel;
  /** people: in the project's teams; null when it has no teams or the numbers couldn't be loaded. */
  pod: string; people: number | null; riskLevel: string; riskOpen: number;
  /** Raw fields used for KPI filtering. */
  status?: string; tierCode?: string; pastDue: boolean;
  companyId?: string | null; methodology?: string;
  /** Lower-cased name, code, company, sponsor, tags, teams and description for search. */
  searchText: string;
  /** The saved project, for CSV export. */
  raw: Project;
}

type PortfolioTab = 'all' | 'past-due' | 'tier1';

/** URL slug <-> health label used in the table. */
const HEALTH_SLUGS: Record<string, string> = {
  'draft': 'Draft',
  'not-started': 'Not Started',
  'in-progress': 'In Progress',
  'past-due': 'Past Due',
  'no-schedule': 'No Schedule'
};
const TABS: PortfolioTab[] = ['all', 'past-due', 'tier1'];
const TIERS = ['T1', 'T2', 'T3'];
const METHODOLOGIES = ['Scrum', 'Kanban', 'Hybrid'];
const SEARCH_URL_DEBOUNCE_MS = 300;
const CLOCK_TICK_MS = 30_000;

/** Quotes a CSV cell, and defuses spreadsheet formula injection (=, +, -, @ prefixes). */
function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function projectsToCsv(rows: PortfolioRow[], budgets = true): string {
  const money = (cells: unknown[]) => budgets ? cells : [];
  const header = ['Code', 'Name', 'Status', 'Health', 'Company', 'Executive Sponsor', 'Tier', 'Methodology',
    'Sprint Weeks', 'Start Date', 'Target Completion', ...money(['Budget (USD)', 'Spent (USD)', 'Budget Used %']), 'Accounting Model', 'Estimated Hours',
    ...money(['Overrun Threshold %']), 'Teams', 'Tech Tags', 'Created', 'Description'];
  const lines = rows.map(r => {
    const p = r.raw;
    return [p.code, p.name, p.status, r.health, p.companyName, p.sponsorName, p.tier, p.methodology,
      p.sprintWeeks, p.startDate, p.endDate, ...money([p.budget, (p.spent ?? 0).toFixed(2),
      r.budgetPct == null ? '' : r.budgetPct.toFixed(1)]), p.accountingModel, p.estimatedHours,
      ...money([p.overrunThresholdPercent]), (p.teams ?? []).map(t => t.name).join('; '), (p.techTags ?? []).join('; '),
      p.createdAt, p.description].map(csvCell).join(',');
  });
  return [header.map(csvCell).join(','), ...lines].join('\r\n');
}

export interface PortfolioKpis {
  total: number;
  active: number;
  drafts: number;
  onTrack: number;          // active, not past due
  pastDue: number;          // active, past target completion
  companies: number;
  committedBudget: number;  // sum of active project budgets
  spent: number;            // sum of recorded expenses on active projects
  overBudget: number;       // active projects spending above their budget
  draftBudget: number;      // sum of draft project budgets
  scheduled: number;        // active projects with both dates
  unscheduled: number;
  scheduleHealthPct: number | null; // % of scheduled active projects not past due
  dueSoon: number;          // active, completing within 30 days
}

/** Unfinished work that is late or blocked, across every project. */
export interface AttentionWork {
  open: number; late: number; blocked: number;
  /** Projects with any, most first; an item that is both late and blocked counts once in n. */
  projects: { id: string; code: string; name: string; n: number }[];
}
export function attentionWork(projects: Project[], items: WorkItem[]): AttentionWork {
  const known = new Map(projects.map(p => [p.id, p]));
  const open = items.filter(w => !w.general && w.status !== 'Done' && known.has(w.projectId));
  const today = todayIso(), late = open.filter(w => !!w.dueDate && w.dueDate < today), blocked = open.filter(w => w.status === 'Blocked');
  const by = new Map<string, number>();
  new Set([...late, ...blocked]).forEach(w => by.set(w.projectId, (by.get(w.projectId) ?? 0) + 1));
  return { open: open.length, late: late.length, blocked: blocked.length,
    projects: [...by].map(([id, n]) => { const p = known.get(id)!; return { id, code: p.code ?? id, name: p.name, n }; })
      .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)) };
}

/** Pure KPI calculation over real projects. */
export function computeKpis(projects: Project[], today = new Date()): PortfolioKpis {
  const active = projects.filter(p => p.status !== 'Draft');
  const drafts = projects.filter(p => p.status === 'Draft');
  const timelines = active.map(p => projectTimeline(p, today));
  const pastDue = timelines.filter(t => t.phase === 'past-due').length;
  const scheduled = timelines.filter(t => t.phase !== 'unscheduled').length;
  const dueSoon = timelines.filter(t => t.phase !== 'past-due' && t.remainingDays != null && t.remainingDays <= 30 && t.remainingDays >= 0).length;
  const sum = (list: Project[]) => list.reduce((s, p) => s + (p.budget ?? 0), 0);

  return {
    total: projects.length,
    active: active.length,
    drafts: drafts.length,
    onTrack: active.length - pastDue,
    pastDue,
    companies: new Set(projects.map(p => p.companyId).filter(Boolean)).size,
    committedBudget: sum(active),
    spent: active.reduce((s, p) => s + (p.spent ?? 0), 0),
    overBudget: active.filter(p => { const l = budgetStatus(p).level; return l === 'over' || l === 'alert'; }).length,
    draftBudget: sum(drafts),
    scheduled,
    unscheduled: active.length - scheduled,
    scheduleHealthPct: scheduled ? ((scheduled - pastDue) / scheduled) * 100 : null,
    dueSoon
  };
}

@Component({
  selector: 'app-portfolio',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule],
  templateUrl: './portfolio.component.html',
  styleUrls: ['./portfolio.component.scss']
})
export class PortfolioComponent implements OnInit, OnDestroy {
  readonly auth = inject(AuthService);
  private projectsService = inject(ProjectsService);
  private workItems = inject(WorkItemsService);
  /** The app is zoneless: plain fields changed after an await/timer don't re-render unless we say so. */
  private cdr = inject(ChangeDetectorRef);
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private paramsSub?: Subscription;
  private urlTimer: ReturnType<typeof setTimeout> | null = null;
  /** Serialized query matching the current filter state; lets us ignore our own navigations echoing back. */
  private lastWrittenQuery: string | null = null;

  kpis: PortfolioKpis = computeKpis([]);
  /** Null when work items couldn't be loaded. */
  attention: AttentionWork | null = null;
  private teamSizes: Record<string, number> | null = null;
  activeTab: PortfolioTab = 'all';

  // Filter bar state
  search = '';
  filterCompany = '';     // companyId, or '__none' for projects without one
  filterHealth = '';      // one of healthOptions
  filterTier = '';        // T1 | T2 | T3
  filterMethodology = ''; // Scrum | Kanban | Hybrid

  readonly healthOptions = ['Draft', 'Not Started', 'In Progress', 'Past Due', 'No Schedule'];
  readonly tierOptions = [{ v: 'T1', l: 'Tier 1' }, { v: 'T2', l: 'Tier 2' }, { v: 'T3', l: 'Tier 3' }];
  readonly methodologyOptions = ['Scrum', 'Kanban', 'Hybrid'];
  companyOptions: { id: string; name: string }[] = [];
  hasNoCompany = false;

  readonly isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  @ViewChild('searchBox') searchBox?: ElementRef<HTMLInputElement>;

  projects: PortfolioRow[] = [];
  loading = true;
  loadError: string | null = null;

  // Header sync status
  loadedAt: Date | null = null;
  now = new Date();
  refreshing = false;
  refreshError: string | null = null;
  private clock?: ReturnType<typeof setInterval>;

  async ngOnInit() {
    // Restore filters from the URL now and on back/forward navigation.
    this.paramsSub = this.route.queryParamMap.subscribe(params => this.applyParams(params));
    this.clock = setInterval(() => { this.now = new Date(); this.cdr.markForCheck(); }, CLOCK_TICK_MS);
    await this.load();
  }

  /** Re-fetches everything without blanking the table. */
  async refresh() {
    if (this.refreshing || this.loading) return;
    this.refreshing = true;
    this.refreshError = null;
    await this.load(true);
    this.refreshing = false;
    this.cdr.markForCheck();
  }

  private async load(isRefresh = false) {
    try {
      const [saved, items, risks, sizes] = await Promise.all([
        this.projectsService.fetchProjects(),
        this.fetchWorkItems(),
        this.fetchRisks(),
        this.projectsService.getTeamSizes().catch(() => null)
      ]);
      this.teamSizes = sizes;
      this.riskByProject = new Map(risks.map(r => [r.projectId, r]));
      const active = new Set(saved.filter(p => p.status === 'Active').map(p => p.id));
      const live = risks.filter(r => active.has(r.projectId));
      this.riskTotals = { open: live.reduce((s, r) => s + r.open, 0), high: live.reduce((s, r) => s + r.high, 0),
        projectsWithHigh: live.filter(r => r.high > 0).length, loaded: true };
      this.kpis = computeKpis(saved);
      this.attention = items && attentionWork(saved, items);
      const companies = new Map<string, string>();
      saved.forEach(p => { if (p.companyId) companies.set(p.companyId, p.companyName || p.companyId); });
      this.companyOptions = [...companies].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
      this.hasNoCompany = saved.some(p => !p.companyId);
      // A company id from an old/shared link that no longer matches any project would
      // silently hide every row behind a blank dropdown, so drop it.
      if (this.filterCompany && this.filterCompany !== '__none' && !companies.has(this.filterCompany)) {
        this.filterCompany = '';
        this.syncUrl();
      }
      const rows = saved
        .slice()
        .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
        .map(p => this.toRow(p));
      this.projects = rows;
      this.loadError = null;
      this.loadedAt = this.now = new Date();
    } catch (err) {
      console.error('Failed to load projects', err);
      // On refresh keep showing the last good data and flag the failure in the header instead.
      if (isRefresh) this.refreshError = 'Refresh failed';
      else this.loadError = 'Could not load projects. Is the backend running?';
    } finally {
      this.loading = false;
      this.cdr.markForCheck();
    }
  }

  /** "just now", "5m ago", "2h ago", "3d ago". */
  get syncedAgo(): string {
    if (!this.loadedAt) return '';
    const sec = Math.max(0, Math.round((this.now.getTime() - this.loadedAt.getTime()) / 1000));
    if (sec < 60) return 'just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    return hr < 24 ? `${hr}h ago` : `${Math.floor(hr / 24)}d ago`;
  }

  /** Downloads the rows currently shown (respecting search, filters and tab). */
  exportCsv() {
    const rows = this.visibleProjects;
    if (!rows.length) return;
    // BOM so Excel opens UTF-8 (names, currency symbols) correctly.
    const blob = new Blob(['\uFEFF' + projectsToCsv(rows, this.auth.seesBudgets())], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    a.href = url;
    a.download = `projects-${stamp}${this.filtersActive || this.activeTab !== 'all' ? '-filtered' : ''}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /** Open risks per project from the risk registers (empty on failure: the card then says so). */
  riskByProject = new Map<string, { projectId: string; open: number; high: number; medium: number; topLevel: string }>();
  riskTotals = { open: 0, high: 0, projectsWithHigh: 0, loaded: false };
  private async fetchRisks(): Promise<{ projectId: string; open: number; high: number; medium: number; topLevel: string }[]> {
    try { return await firstValueFrom(this.http.get<{ projectId: string; open: number; high: number; medium: number; topLevel: string }[]>(`${environment.apiUrl}/risks/summary`)); }
    catch { return []; }
  }

  /** A failure here shouldn't break the portfolio. */
  private async fetchWorkItems(): Promise<WorkItem[] | null> {
    try { return await this.workItems.list(); } catch { return null; }
  }

  get visibleProjects(): PortfolioRow[] {
    // Each search word must appear somewhere in the row (AND across words).
    const terms = this.search.toLowerCase().split(/\s+/).filter(Boolean);
    return this.projects.filter(r => {
      if (this.activeTab === 'past-due' && !r.pastDue) return false;
      if (this.activeTab === 'tier1' && r.tierCode !== 'T1') return false;
      if (this.filterCompany === '__none' ? !!r.companyId : this.filterCompany && r.companyId !== this.filterCompany) return false;
      if (this.filterHealth && r.health !== this.filterHealth) return false;
      if (this.filterTier && r.tierCode !== this.filterTier) return false;
      if (this.filterMethodology && r.methodology !== this.filterMethodology) return false;
      return terms.every(t => r.searchText.includes(t));
    });
  }

  get filtersActive(): boolean {
    return !!(this.search.trim() || this.filterCompany || this.filterHealth || this.filterTier || this.filterMethodology);
  }

  clearFilters() {
    this.search = '';
    this.filterCompany = this.filterHealth = this.filterTier = this.filterMethodology = '';
    this.syncUrl();
  }

  setTab(tab: PortfolioTab) {
    this.activeTab = tab;
    this.syncUrl();
  }

  // ---------- URL <-> filter state ----------

  /** Current filter state as query params; defaults are omitted to keep URLs short. */
  private toParams(): Params {
    const healthSlug = Object.keys(HEALTH_SLUGS).find(k => HEALTH_SLUGS[k] === this.filterHealth);
    const q: Params = {
      q: this.search.trim() || null,
      company: this.filterCompany || null,
      health: healthSlug ?? null,
      tier: this.filterTier ? this.filterTier.toLowerCase() : null,
      method: this.filterMethodology ? this.filterMethodology.toLowerCase() : null,
      tab: this.activeTab !== 'all' ? this.activeTab : null
    };
    return q;
  }

  private static serialize(p: Params): string {
    return Object.keys(p).filter(k => p[k] != null && p[k] !== '').sort().map(k => `${k}=${p[k]}`).join('&');
  }

  /**
   * Writes the filters to the URL. Replaces the history entry so typing doesn't
   * flood the back button; search is debounced, other filters apply immediately.
   */
  syncUrl(debounce = false) {
    if (this.urlTimer) { clearTimeout(this.urlTimer); this.urlTimer = null; }
    const write = () => {
      this.urlTimer = null;
      const params = this.toParams();
      this.lastWrittenQuery = PortfolioComponent.serialize(params);
      this.router.navigate([], { relativeTo: this.route, queryParams: params, replaceUrl: true });
    };
    if (debounce) this.urlTimer = setTimeout(write, SEARCH_URL_DEBOUNCE_MS);
    else write();
  }

  /** Applies query params to the filter state; unknown values are ignored. */
  applyParams(params: ParamMap) {
    const incoming: Params = {};
    params.keys.forEach(k => incoming[k] = params.get(k));
    // Our own write echoing back, or a stale echo while the user is still typing: skip.
    if (this.urlTimer || PortfolioComponent.serialize(incoming) === this.lastWrittenQuery) return;

    const tier = (params.get('tier') ?? '').toUpperCase();
    const method = METHODOLOGIES.find(m => m.toLowerCase() === (params.get('method') ?? '').toLowerCase());
    const tab = params.get('tab') as PortfolioTab;

    this.search = params.get('q') ?? '';
    this.filterCompany = params.get('company') ?? '';
    this.filterHealth = HEALTH_SLUGS[params.get('health') ?? ''] ?? '';
    this.filterTier = TIERS.includes(tier) ? tier : '';
    this.filterMethodology = method ?? '';
    this.activeTab = TABS.includes(tab) ? tab : 'all';
    this.lastWrittenQuery = PortfolioComponent.serialize(incoming);
    this.cdr.markForCheck();
  }

  ngOnDestroy() {
    this.paramsSub?.unsubscribe();
    if (this.clock) clearInterval(this.clock);
    if (this.urlTimer) clearTimeout(this.urlTimer);
  }

  /** ⌘F / Ctrl+F focuses the search box (as the shortcut hint promises); Esc clears it. */
  @HostListener('document:keydown', ['$event'])
  onKeydown(e: KeyboardEvent) {
    const box = this.searchBox?.nativeElement;
    if (!box) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      box.focus();
      box.select();
    } else if (e.key === 'Escape' && document.activeElement === box) {
      this.search = '';
      this.syncUrl();
      box.blur();
    }
  }

  get tier1Count() { return this.projects.filter(r => r.tierCode === 'T1').length; }

  pct(part: number, whole: number) { return whole ? (part / whole) * 100 : 0; }

  private toRow(p: Project): PortfolioRow {
    const phase = projectTimeline(p).phase;
    const b = budgetStatus(p);
    const health = p.status === 'Draft'
      ? { label: 'Draft', cls: 'warning' }
      : ({
          'past-due': { label: 'Past Due', cls: 'critical' },
          'in-progress': { label: 'In Progress', cls: 'success' },
          'not-started': { label: 'Not Started', cls: 'success' },
          'unscheduled': { label: 'No Schedule', cls: 'warning' }
        } as const)[phase];
    const tierLabel: Record<string, string> = { T1: 'T1 Core', T2: 'T2 Strategic', T3: 'T3 R&D' };
    const fmt = (d?: string | null) => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
    return {
      id: p.code ?? p.id ?? '',
      name: p.name,
      code: ([...(p.name ?? '').trim()][0] ?? 'P').toUpperCase(),
      entity: p.companyName ?? '—',
      location: p.sponsorName ? `Sponsor: ${p.sponsorName}` : '',
      tier: tierLabel[p.tier ?? ''] ?? '—',
      domain: p.techTags?.length ? p.techTags.slice(0, 2).join(' & ') : (p.methodology ?? ''),
      health: health.label,
      healthClass: health.cls,
      target: p.endDate ? 'Target Completion' : 'No target set',
      targetDate: `${fmt(p.startDate)} → ${fmt(p.endDate)}`,
      budgetSpent: b.spent,
      budgetAllocated: p.budget ?? 0,
      budgetPercentage: b.pct == null ? 0 : Math.round(b.pct),
      budgetPct: b.pct,
      budgetLevel: b.level,
      pod: p.teams?.length ? p.teams.map(t => t.name).join(', ') : 'Unassigned',
      people: p.teams?.length && this.teamSizes ? [...new Set(p.teams.map(t => t.id))].reduce((s, id) => s + (this.teamSizes![id] ?? 0), 0) : null,
      riskLevel: this.riskByProject.get(p.id!)?.topLevel ?? 'None',
      riskOpen: this.riskByProject.get(p.id!)?.open ?? 0,
      status: p.status,
      tierCode: p.tier,
      pastDue: p.status !== 'Draft' && phase === 'past-due',
      companyId: p.companyId,
      methodology: p.methodology,
      searchText: [p.name, p.code, p.companyName, p.sponsorName, p.description, p.methodology,
                   ...(p.techTags ?? []), ...(p.teams ?? []).map(t => t.name)]
        .filter(Boolean).join(' ').toLowerCase(),
      raw: p
    };
  }
}
