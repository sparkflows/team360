import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { ProjectsService } from '../projects.service';
import { TIER_LABELS, budgetStatus, initials, projectTimeline } from '../project-utils';

import { AuthService } from '../../auth/auth.service';
@Component({
  selector: 'app-project-detail',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './project-detail.component.html',
  styleUrls: ['./project-detail.component.scss']
})
export class ProjectDetailComponent implements OnDestroy {
  readonly auth = inject(AuthService);
  private route = inject(ActivatedRoute);
  private projectsService = inject(ProjectsService);

  project = this.projectsService.current;
  loading = signal(true);
  notFound = signal(false);
  loadError = signal<string | null>(null);
  activating = signal(false);

  timeline = computed(() => {
    const p = this.project();
    return p ? projectTimeline(p) : null;
  });

  budget = computed(() => {
    const p = this.project();
    return p ? budgetStatus(p) : null;
  });

  tierLabel = computed(() => TIER_LABELS[this.project()?.tier ?? ''] ?? null);
  initials = initials;

  private sub: Subscription;

  constructor() {
    this.sub = this.route.paramMap.subscribe(params => this.load(params.get('id')!));
  }

  async load(id: string) {
    this.loading.set(true);
    this.notFound.set(false);
    this.loadError.set(null);
    this.project.set(null);
    try {
      this.project.set(await this.projectsService.getProject(id));
    } catch (err) {
      const e = err as HttpErrorResponse;
      if (e?.status === 404) this.notFound.set(true);
      else this.loadError.set(e?.error?.message || e?.message || 'Failed to load project.');
    } finally {
      this.loading.set(false);
    }
  }

  async activate() {
    const p = this.project();
    if (!p?.id) return;
    this.activating.set(true);
    try {
      await this.projectsService.setStatus(p.id, 'Active');
    } catch (err) {
      const e = err as HttpErrorResponse;
      this.loadError.set(e?.error?.message || 'Failed to activate project.');
    } finally {
      this.activating.set(false);
    }
  }

  ngOnDestroy() {
    this.sub.unsubscribe();
    this.project.set(null);
  }
}
