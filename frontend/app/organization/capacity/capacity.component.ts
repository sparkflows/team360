import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { CapacityService, CapacitySnapshot } from './capacity.service';
import { buildModel, teamKeyOf } from './capacity-model';
import * as F from '../../my-work/my-work-format';

import { CapacityOverviewComponent } from './tabs/overview.component';
import { TeamCapacityComponent } from './tabs/team-capacity.component';
import { EmployeeWorkloadComponent } from './tabs/employee-workload.component';
import { AssignmentPlannerComponent } from './tabs/assignment-planner.component';
import { SkillMatchingComponent } from './tabs/skill-matching.component';
import { AllocationCalendarComponent } from './tabs/allocation-calendar.component';
import { OverloadRisksComponent } from './tabs/overload-risks.component';

const TABS = ['Overview', 'Team Capacity', 'Employee Workload', 'Assignment Planner', 'Experience', 'Allocation Calendar', 'Overload & Risks'] as const;
type Tab = typeof TABS[number];
const SLUG: Record<Tab, string> = {
  'Overview': 'overview', 'Team Capacity': 'teams', 'Employee Workload': 'workload', 'Assignment Planner': 'planner',
  'Experience': 'experience', 'Allocation Calendar': 'calendar', 'Overload & Risks': 'risks'
};

/**
 * Capacity planning over one snapshot from /api/capacity (8h per working day less holidays/closures; open work spread over working days).
 * The snapshot is loaded once and analysed client-side by every tab. Tab, horizon and team live in the URL.
 */
@Component({
  selector: 'app-capacity',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, CapacityOverviewComponent, TeamCapacityComponent, EmployeeWorkloadComponent,
    AssignmentPlannerComponent, SkillMatchingComponent, AllocationCalendarComponent, OverloadRisksComponent],
  templateUrl: './capacity.component.html'
})
export class CapacityComponent implements OnInit {
  private capacity = inject(CapacityService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tabs = TABS;
  readonly horizons = [4, 6, 8, 12];

  activeTab = signal<Tab>('Overview');
  weeks = signal(6);
  team = signal('');
  snap = signal<CapacitySnapshot | null>(null);
  loading = signal(true);
  refreshing = signal(false);
  loadError = signal<string | null>(null);

  model = computed(() => this.snap() ? buildModel(this.snap()!, this.team()) : null);
  teamOptions = computed(() => [...new Set((this.snap()?.people ?? []).map(teamKeyOf))].sort());
  riskCount = computed(() => this.model()?.risks.filter(r => r.severity !== 'info').length ?? 0);

  async ngOnInit() {
    const p = this.route.snapshot.queryParamMap;
    const t = TABS.find(x => SLUG[x] === p.get('tab'));
    if (t) this.activeTab.set(t);
    const w = Number(p.get('weeks'));
    if (this.horizons.includes(w)) this.weeks.set(w);
    this.team.set(p.get('team') ?? '');
    await this.load();
  }

  async load() {
    this.refreshing.set(true);
    try {
      this.snap.set(await this.capacity.snapshot(this.weeks(), 4));
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load capacity data.'));
    } finally {
      this.loading.set(false);
      this.refreshing.set(false);
    }
  }

  setTab(tab: Tab) {
    this.activeTab.set(tab);
    this.sync();
  }

  async setWeeks(w: number) {
    this.weeks.set(w);
    this.sync();
    await this.load();
  }

  setTeam(t: string) {
    this.team.set(t);
    this.sync();
  }

  private sync() {
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: {
      tab: this.activeTab() === 'Overview' ? null : SLUG[this.activeTab()],
      weeks: this.weeks() === 6 ? null : this.weeks(), team: this.team() || null
    } });
  }
}
