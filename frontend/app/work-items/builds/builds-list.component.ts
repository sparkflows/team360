import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, RouterModule } from '@angular/router';
import { AuthService } from '../../auth/auth.service';
import { Project, ProjectsService } from '../../projects/projects.service';
import { BuildFormComponent } from './build-form.component';
import { Build, BuildInput, BuildsService } from './builds.service';

/** Builds under test. Creating one opens it, ready for logging bugs. */
@Component({
  selector: 'app-builds-list',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, BuildFormComponent],
  templateUrl: './builds-list.component.html',
  styleUrls: ['./builds.scss']
})
export class BuildsListComponent {
  readonly auth = inject(AuthService);
  private api = inject(BuildsService);
  private projectsService = inject(ProjectsService);
  private router = inject(Router);

  builds = signal<Build[]>([]);
  projects = signal<Project[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  filter = signal('');

  formOpen = signal(false);
  projectId = signal('');
  form = signal<BuildInput>({ version: '', environment: '', sourceRef: '', notes: '' });
  saving = signal(false);
  error = signal<string | null>(null);

  shown = computed(() => this.builds().filter(b => !this.filter() || b.projectId === this.filter()));
  /** Projects that have builds, for the filter. */
  filterProjects = computed(() => [...new Map(this.builds().map(b => [b.projectId, b])).values()]);
  environments = computed(() => [...new Set(this.builds().flatMap(b => b.environment ? [b.environment] : []))]);

  constructor() { this.load(); }

  async load() {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.builds.set(await this.api.list());
    } catch (err) {
      this.loadError.set((err as HttpErrorResponse)?.error?.message || 'Could not load builds.');
    } finally {
      this.loading.set(false);
    }
  }

  async openForm() {
    // Start from the last build: the project and environment are usually the same.
    const last = this.shown()[0];
    this.projectId.set(this.filter() || last?.projectId || '');
    this.form.set({ version: '', environment: last?.environment ?? '', sourceRef: '', notes: '' });
    this.error.set(null);
    this.formOpen.set(true);
    if (this.projects().length) return;
    try {
      const list = await this.projectsService.fetchProjects();
      this.projects.set([...list].sort((a, b) => a.name.localeCompare(b.name)));
    } catch (err) {
      this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not load projects.');
    }
  }

  async create() {
    if (this.saving()) return;
    if (!this.projectId()) { this.error.set('Choose a project.'); return; }
    if (!this.form().version.trim()) { this.error.set('Enter the version.'); return; }
    this.saving.set(true);
    this.error.set(null);
    try {
      const b = await this.api.create({ ...this.form(), projectId: this.projectId() });
      this.router.navigate(['/work-items/builds', b.id]);
    } catch (err) {
      this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not add the build.');
    } finally {
      this.saving.set(false);
    }
  }
}
