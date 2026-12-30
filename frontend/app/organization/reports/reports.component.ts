import { Component, OnInit, ViewEncapsulation, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Dataset, ReportsService } from './reports.service';
import { Filters, addDays, buildCtx, iso, teamOf } from './report-model';
import { errorMessage } from '../../my-work/my-work-format';
import { ReportCenterComponent } from './tabs/center.component';
import { DeliveryReportComponent } from './tabs/delivery.component';
import { UtilizationReportComponent } from './tabs/utilization.component';
import { EstimationReportComponent } from './tabs/estimation.component';
import { ProjectsReportComponent } from './tabs/projects.component';
import { TeamsReportComponent } from './tabs/teams.component';
import { CustomersReportComponent } from './tabs/customers.component';
import { TimesheetsReportComponent } from './tabs/timesheets.component';
import { CostReportComponent } from './tabs/cost.component';

const TABS = ['Report Center', 'Delivery', 'Utilization', 'Estimation Accuracy', 'Project Performance', 'Team Performance',
  'Customer Performance', 'Timesheet Analysis', 'Cost & Profitability'] as const;
type Tab = typeof TABS[number];
const SLUG: Record<Tab, string> = {
  'Report Center': 'center', 'Delivery': 'delivery', 'Utilization': 'utilization', 'Estimation Accuracy': 'estimation',
  'Project Performance': 'projects', 'Team Performance': 'teams', 'Customer Performance': 'customers',
  'Timesheet Analysis': 'timesheets', 'Cost & Profitability': 'cost'
};
type Preset = 'this-month' | 'last-30' | 'last-90' | 'this-quarter' | 'last-quarter' | 'ytd' | 'custom';

/**
 * Reports over one dataset from /api/reports/dataset for the chosen date range; filters (project, company, team) and
 * every report are computed client-side so all tabs agree. Tab, range and filters live in the URL.
 */
@Component({
  selector: 'app-reports',
  standalone: true,
  encapsulation: ViewEncapsulation.None,   // shared .rpt-scoped styles for the report tabs
  styleUrls: ['./reports-ui.css'],
  imports: [CommonModule, FormsModule, ReportCenterComponent, DeliveryReportComponent, UtilizationReportComponent, EstimationReportComponent,
    ProjectsReportComponent, TeamsReportComponent, CustomersReportComponent, TimesheetsReportComponent, CostReportComponent],
  templateUrl: './reports.component.html'
})
export class ReportsComponent implements OnInit {
  private reports = inject(ReportsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tabs = TABS;
  readonly presets: { key: Preset; label: string }[] = [
    { key: 'this-month', label: 'This month' }, { key: 'last-30', label: 'Last 30 days' }, { key: 'last-90', label: 'Last 90 days' },
    { key: 'this-quarter', label: 'This quarter' }, { key: 'last-quarter', label: 'Last quarter' }, { key: 'ytd', label: 'Year to date' },
    { key: 'custom', label: 'Custom' }
  ];

  tab = signal<Tab>('Report Center');
  preset = signal<Preset>('last-30');
  from = signal('');
  to = signal('');
  filters = signal<Filters>({ project: '', company: '', team: '' });
  ds = signal<Dataset | null>(null);
  loading = signal(true);
  refreshing = signal(false);
  loadError = signal<string | null>(null);

  ctx = computed(() => this.ds() ? buildCtx(this.ds()!, this.filters()) : null);
  projectOptions = computed(() => (this.ds()?.projects ?? []).filter(p => !this.filters().company || (p.companyName ?? '—') === this.filters().company)
    .map(p => ({ id: p.id, name: p.name })).sort((a, b) => a.name.localeCompare(b.name)));
  companyOptions = computed(() => [...new Set((this.ds()?.projects ?? []).map(p => p.companyName ?? '—'))].sort());
  teamOptions = computed(() => [...new Set((this.ds()?.people ?? []).map(teamOf))].sort());
  hasFilters = computed(() => !!(this.filters().project || this.filters().company || this.filters().team));

  async ngOnInit() {
    const q = this.route.snapshot.queryParamMap;
    const t = TABS.find(x => SLUG[x] === q.get('tab'));
    if (t) this.tab.set(t);
    const from = q.get('from'), to = q.get('to'), pr = q.get('range') as Preset | null;
    if (from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) { this.preset.set('custom'); this.from.set(from); this.to.set(to); }
    else this.applyPreset(pr && this.presets.some(x => x.key === pr) && pr !== 'custom' ? pr : 'last-30');
    this.filters.set({ project: q.get('project') ?? '', company: q.get('company') ?? '', team: q.get('team') ?? '' });
    await this.load();
  }

  private applyPreset(p: Preset) {
    this.preset.set(p);
    if (p === 'custom') return;
    const now = new Date(), today = iso(now), y = now.getFullYear(), m = now.getMonth(), q = Math.floor(m / 3);
    const range: Record<Exclude<Preset, 'custom'>, [string, string]> = {
      'this-month': [iso(new Date(y, m, 1)), today],
      'last-30': [addDays(today, -29), today],
      'last-90': [addDays(today, -89), today],
      'this-quarter': [iso(new Date(y, q * 3, 1)), today],
      'last-quarter': [iso(new Date(y, q * 3 - 3, 1)), iso(new Date(y, q * 3, 0))],
      'ytd': [iso(new Date(y, 0, 1)), today]
    };
    this.from.set(range[p][0]);
    this.to.set(range[p][1]);
  }

  async load() {
    if (!this.from() || !this.to() || this.to() < this.from()) { this.loadError.set('Choose a valid date range.'); this.loading.set(false); return; }
    this.refreshing.set(true);
    try {
      this.ds.set(await this.reports.dataset(this.from(), this.to()));
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(errorMessage(err, 'Could not load report data.'));
    } finally {
      this.loading.set(false);
      this.refreshing.set(false);
    }
  }

  async setPreset(p: Preset) {
    this.applyPreset(p);
    this.sync();
    if (p !== 'custom') await this.load();
  }

  async setCustom(which: 'from' | 'to', v: string) {
    (which === 'from' ? this.from : this.to).set(v);
    this.preset.set('custom');
    this.sync();
    if (this.from() && this.to() && this.from() <= this.to()) await this.load();
  }

  setFilter(key: keyof Filters, v: string) {
    const f = { ...this.filters(), [key]: v };
    if (key === 'company') f.project = '';   // project list depends on company
    this.filters.set(f);
    this.sync();
  }

  clearFilters() {
    this.filters.set({ project: '', company: '', team: '' });
    this.sync();
  }

  setTab(t: string) {
    const tab = TABS.find(x => x === t);
    if (!tab) return;
    this.tab.set(tab);
    this.sync();
  }

  print() { window.print(); }

  private sync() {
    const f = this.filters(), custom = this.preset() === 'custom';
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: {
      tab: this.tab() === 'Report Center' ? null : SLUG[this.tab()],
      range: custom || this.preset() === 'last-30' ? null : this.preset(),
      from: custom ? this.from() : null, to: custom ? this.to() : null,
      project: f.project || null, company: f.company || null, team: f.team || null
    } });
  }
}
