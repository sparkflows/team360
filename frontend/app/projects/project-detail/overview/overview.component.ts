import { Component, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { ProjectTeams, ProjectsService } from '../../projects.service';
import { RequirementsService } from '../../../requirements/requirements.service';
import { WorkItemsService } from '../../../work-items/work-items.service';
import { budgetStatus, loadLevel, loadPct, projectTimeline } from '../../project-utils';

import { WorkActivitiesService } from '../../../timesheets/work-activities.service';
import { AuthService } from '../../../auth/auth.service';
@Component({
  selector: 'app-overview',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './overview.component.html',
  styleUrls: ['./overview.component.scss']
})
export class OverviewComponent {
  readonly auth = inject(AuthService);
  private projectsService = inject(ProjectsService);
  private requirementsService = inject(RequirementsService);
  private workItemsService = inject(WorkItemsService);

  /** Delivery counts for this project; null while loading or if they couldn't be loaded. */
  delivery = signal<{ reqTotal: number; reqApproved: number; reqOpenP0: number; wiTotal: number; wiDone: number; wiBlocked: number } | null>(null);
  deliveryError = signal(false);

  project = this.projectsService.current;
  timeline = computed(() => {
    const p = this.project();
    return p ? projectTimeline(p) : null;
  });

  private workActivities = inject(WorkActivitiesService);
  /** Names of what the team can log time as. */
  activities = computed(() => this.workActivities.choices(this.project()?.id).map(a => a.name).join(', '));

  /** Null while loading or if they couldn't be loaded. */
  teamData = signal<ProjectTeams | null>(null);
  teamsError = signal(false);
  teams = computed(() => this.teamData()?.teams ?? []);

  budget = computed(() => {
    const p = this.project();
    return p ? budgetStatus(p) : null;
  });

  /** Budget ÷ estimated hours — the implied blended rate. */
  blendedRate = computed(() => {
    const p = this.project();
    return p?.budget && p.estimatedHours ? p.budget / p.estimatedHours : null;
  });

  peopleInTeams = computed(() => this.teams().reduce((sum, t) => sum + t.people, 0));

  level = loadLevel;
  pct = loadPct;

  constructor() {
    this.workActivities.load();
    // Reload team details whenever the open project (or its team list) changes.
    let lastKey = '';
    effect(() => {
      const p = this.project();
      const key = p ? `${p.id}:${(p.teams ?? []).map(t => t.id).join(',')}` : '';
      if (!p || key === lastKey) return;
      lastKey = key;
      this.loadTeams();
      this.loadDelivery();
    });
  }

  private async loadTeams() {
    const id = this.project()?.id;
    if (!id) return;
    this.teamData.set(null);
    this.teamsError.set(false);
    try {
      const d = await this.projectsService.getProjectTeams(id);
      if (this.project()?.id === id) this.teamData.set(d);
    } catch {
      if (this.project()?.id === id) this.teamsError.set(true);
    }
  }

  private async loadDelivery() {
    const p = this.project();
    if (!p?.id) return;
    this.deliveryError.set(false);
    try {
      const [reqs, items] = await Promise.all([
        this.requirementsService.list(p.id),
        this.workItemsService.list({ projectId: p.id })
      ]);
      this.delivery.set({
        reqTotal: reqs.length,
        reqApproved: reqs.filter(r => r.status === 'Approved').length,
        reqOpenP0: reqs.filter(r => r.priority === 'P0' && (r.status === 'Draft' || r.status === 'In Review')).length,
        wiTotal: items.length,
        wiDone: items.filter(w => w.status === 'Done').length,
        wiBlocked: items.filter(w => w.status === 'Blocked').length
      });
    } catch {
      this.deliveryError.set(true);
    }
  }
}
