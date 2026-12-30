import { Component, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { ProjectTeams, ProjectsService, TeamLoad } from '../../projects.service';
import { initials, loadLevel, loadPct } from '../../project-utils';

import { AuthService } from '../../../auth/auth.service';
@Component({
  selector: 'app-capacity',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './capacity.component.html',
  styleUrls: ['./capacity.component.scss']
})
export class CapacityComponent {
  readonly auth = inject(AuthService);
  private projectsService = inject(ProjectsService);

  project = this.projectsService.current;
  data = signal<ProjectTeams | null>(null);
  failed = signal(false);

  teams = computed(() => this.data()?.teams ?? []);
  totals = computed(() => {
    const loads = this.teams().flatMap(t => t.load ?? []);
    const sum = (f: (l: TeamLoad) => number) => loads.reduce((s, l) => s + f(l), 0);
    return {
      people: this.teams().reduce((s, t) => s + t.people, 0),
      week: loadPct(sum(l => l.weekBooked), sum(l => l.weekHours)), ahead: loadPct(sum(l => l.booked), sum(l => l.hours)),
      open: sum(l => l.open), late: sum(l => l.late), blocked: sum(l => l.blocked)
    };
  });

  initials = initials;
  level = loadLevel;
  pct = loadPct;

  constructor() {
    let lastKey = '';
    effect(() => {
      const p = this.project();
      const key = p ? `${p.id}:${(p.teams ?? []).map(t => t.id).join(',')}` : '';
      if (!p?.id || key === lastKey) return;
      lastKey = key;
      this.load(p.id);
    });
  }

  async load(id: string) {
    this.data.set(null);
    this.failed.set(false);
    try {
      const d = await this.projectsService.getProjectTeams(id);
      if (this.project()?.id === id) this.data.set(d);
    } catch {
      if (this.project()?.id === id) this.failed.set(true);
    }
  }
}
