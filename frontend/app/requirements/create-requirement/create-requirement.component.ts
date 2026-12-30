import { Component, OnInit, inject, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { ProjectsService, Project } from '../../projects/projects.service';
import { MarkdownEditorComponent } from '../../components/markdown/markdown-editor.component';
import { ReqAttachmentsComponent } from '../attachments/req-attachments.component';
import { PRIORITIES, Requirement, RequirementPriority, RequirementStatus, RequirementsService } from '../requirements.service';

@Component({
  selector: 'app-create-requirement',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, ReqAttachmentsComponent, MarkdownEditorComponent],
  templateUrl: './create-requirement.component.html',
  styleUrls: ['./create-requirement.component.scss']
})
export class CreateRequirementComponent implements OnInit {
  private requirementsService = inject(RequirementsService);
  private projectsService = inject(ProjectsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly priorities = PRIORITIES;

  projects = signal<Project[]>([]);
  projectsLoading = signal(true);
  saving = signal<RequirementStatus | null>(null);
  error = signal<string | null>(null);
  attempted = signal(false);
  /** Set when opened from a project page (?projectId=PRJ-1234): return there after saving. */
  private returnToProject: string | null = null;
  /** Files are uploaded after the requirement itself is saved. */
  protected attachments = viewChild(ReqAttachmentsComponent);

  /** Edit mode: /requirements/:id/edit. */
  readonly editId = this.route.snapshot.paramMap.get('id');
  original = signal<Requirement | null>(null);
  loadingOriginal = signal(!!this.editId);

  form = {
    title: '',
    projectId: null as string | null,
    priority: 'P2' as RequirementPriority,
    description: '',
    criteria: [''] as string[],
    source: '',
    targetDate: ''
  };

  async ngOnInit() {
    const fromQuery = this.route.snapshot.queryParamMap.get('projectId');
    if (this.editId) await this.loadOriginal(this.editId);
    try {
      const list = await this.projectsService.fetchProjects();
      this.projects.set([...list].sort((a, b) => a.name.localeCompare(b.name)));
      if (fromQuery) {
        const match = list.find(p => p.id === fromQuery || p.code === fromQuery);
        if (match) { this.form.projectId = match.id!; this.returnToProject = match.code ?? match.id!; }
      }
    } catch {
      this.error.set('Could not load projects. Is the backend running?');
    } finally {
      this.projectsLoading.set(false);
    }
  }

  private async loadOriginal(id: string) {
    try {
      const r = await this.requirementsService.get(id);
      this.original.set(r);
      this.form = {
        title: r.title,
        projectId: r.projectId,
        priority: r.priority,
        description: r.description ?? '',
        criteria: r.acceptanceCriteria?.length ? [...r.acceptanceCriteria] : [''],
        source: r.source ?? '',
        targetDate: r.targetDate ?? ''
      };
    } catch (err) {
      const e = err as HttpErrorResponse;
      this.error.set(e?.status === 404 ? 'Requirement not found.' : (e?.error?.message || 'Could not load the requirement.'));
    } finally {
      this.loadingOriginal.set(false);
    }
  }

  // ---------- acceptance criteria ----------
  addCriterion() { this.form.criteria = [...this.form.criteria, '']; }
  removeCriterion(i: number) {
    this.form.criteria = this.form.criteria.filter((_, idx) => idx !== i);
    if (!this.form.criteria.length) this.form.criteria = [''];
  }
  trackByIndex(i: number) { return i; }

  get priorityHint() {
    const p = this.priorities.find(x => x.value === this.form.priority);
    return p ? `${p.label}: ${p.hint}` : '';
  }

  // ---------- validation ----------
  get titleError() { return this.attempted() && !this.form.title.trim() ? 'Give the requirement a title.' : null; }
  get projectError() { return this.attempted() && !this.form.projectId ? 'Choose the project this belongs to.' : null; }

  // ---------- save ----------
  async save(status: RequirementStatus) {
    this.attempted.set(true);
    if (this.titleError || this.projectError) return;
    // Never fall through to "create" if the requirement being edited failed to load.
    if (this.editId && !this.original()) return;
    this.saving.set(status);
    this.error.set(null);
    const orig = this.original();
    if (orig?.id) {
      try {
        const saved = await this.requirementsService.update(orig.id, this.payload(orig.status ?? 'Draft'));
        // On an attachment failure stay here: the error shows next to the files, and saving again retries them.
        if (await this.attachments()?.commit(saved.id!)) return;
        this.router.navigate(['/requirements', saved.code ?? saved.id]);
      } catch (err) {
        this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not save your changes.');
      } finally {
        this.saving.set(null);
      }
      return;
    }
    try {
      const saved = await this.requirementsService.create(this.payload(status));
      const attachmentError = await this.attachments()?.commit(saved.id!);
      if (attachmentError) {
        // The requirement exists now, so don't offer to create it again: open it, where the files can be re-added.
        this.router.navigate(['/requirements', saved.code ?? saved.id],
          { state: { attachmentError: `${saved.code} was saved, but its attachments were not: ${attachmentError} Add them again below.` } });
        return;
      }
      this.router.navigate(this.returnToProject ? ['/projects', this.returnToProject, 'requirements'] : ['/requirements'],
        { state: { created: saved.code } });
    } catch (err) {
      this.error.set((err as HttpErrorResponse)?.error?.message || 'Could not save the requirement.');
    } finally {
      this.saving.set(null);
    }
  }

  private payload(status: RequirementStatus): Requirement {
    return {
      projectId: this.form.projectId!,
      title: this.form.title.trim(),
      priority: this.form.priority,
      status,
      description: this.form.description.trim() || null,
      acceptanceCriteria: this.form.criteria.map(c => c.trim()).filter(Boolean),
      source: this.form.source.trim() || null,
      targetDate: this.form.targetDate || null
    };
  }

  cancel() {
    const orig = this.original();
    if (orig) { this.router.navigate(['/requirements', orig.code ?? orig.id]); return; }
    this.router.navigate(this.returnToProject ? ['/projects', this.returnToProject, 'requirements'] : ['/requirements']);
  }
}
