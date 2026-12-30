import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Project, ProjectsService } from '../projects.service';
import { WorkActivitiesService, WorkActivity, byCategory } from '../../timesheets/work-activities.service';
import { environment } from '../../../environments/environment';

interface Option { id: string; name: string; sub?: string; }

@Component({
  selector: 'app-create-project',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './create-project.component.html',
  styleUrls: ['./create-project.component.scss']
})
export class CreateProjectComponent implements OnInit {
  private http = inject(HttpClient);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private projectsService = inject(ProjectsService);
  private activitiesApi = inject(WorkActivitiesService);

  readonly steps = [
    { num: 1, label: 'General & Governance' },
    { num: 2, label: 'Methodology & Cadence' },
    { num: 3, label: 'Budget & CapEx Plan' },
    { num: 4, label: 'Team & Review' }
  ];

  readonly tiers = [
    { value: 'T1' as const, title: 'Tier 1 - Mission Critical', desc: 'Executive board escalation & dedicated 24/7 SRE coverage.' },
    { value: 'T2' as const, title: 'Tier 2 - Strategic Expansion', desc: 'Standard product roadmap with bi-weekly review.' },
    { value: 'T3' as const, title: 'Tier 3 - Operational / R&D', desc: 'Exploratory lab spike or non-customer infrastructure.' }
  ];

  readonly methodologies = [
    { value: 'Scrum' as const, label: 'Scrum Sprints', icon: 'pi-sync' },
    { value: 'Kanban' as const, label: 'Continuous Kanban Flow', icon: 'pi-table' },
    { value: 'Hybrid' as const, label: 'Hybrid Stage-Gate', icon: 'pi-sitemap' }
  ];

  readonly accountingModels = [
    'Internal R&D Capitalization (CapEx)',
    'Operating Expense (OpEx)',
    'Client Billable (T&M)',
    'Client Billable (Fixed Price)'
  ];

  /** Set when editing an existing project (route /projects/:id/edit). */
  original = signal<Project | null>(null);
  editMode = !!this.route.snapshot.paramMap.get('id');
  loadingProject = signal(this.editMode);
  private lookupsFailed = { companies: false, users: false, teams: false };

  currentStep = signal(1);
  maxStepReached = signal(1);
  submitting = signal(false);
  errorMessage = signal<string | null>(null);
  attempted = signal(false);

  companies = signal<Option[]>([]);
  sponsors = signal<Option[]>([]);
  teams = signal<Option[]>([]);
  /** The activity list; null when it couldn't be loaded (the project's own choice is then left alone). */
  activities = signal<WorkActivity[] | null>(null);
  activityGroups = computed(() => { this.formVersion(); return byCategory((this.activities() ?? []).filter(a => a.active || this.form.activityIds.includes(a.id))); });
  lookupsLoading = signal(true);

  newTag = '';

  form: Project & { teamIds: string[]; activityIds: string[] } = {
    name: '',
    companyId: null,
    sponsorId: null,
    tier: 'T2',
    description: '',
    methodology: 'Scrum',
    sprintWeeks: 2,
    startDate: null,
    endDate: null,
    techTags: [],
    budget: null,
    accountingModel: 'Internal R&D Capitalization (CapEx)',
    estimatedHours: null,
    overrunThresholdPercent: 10,
    teamIds: [],
    activityIds: []
  };

  // Bumped on every form change so computed() sidebar values refresh.
  private formVersion = signal(0);
  touch() { this.formVersion.update(v => v + 1); }

  durationWeeks = computed(() => {
    this.formVersion();
    const { startDate, endDate } = this.form;
    if (!startDate || !endDate) return null;
    const ms = new Date(endDate).getTime() - new Date(startDate).getTime();
    return ms < 0 ? null : Math.ceil(ms / (7 * 24 * 3600 * 1000));
  });

  sprintCount = computed(() => {
    const w = this.durationWeeks();
    if (!w || this.form.methodology === 'Kanban' || !this.form.sprintWeeks) return null;
    return Math.ceil(w / this.form.sprintWeeks);
  });

  checklist = computed(() => {
    this.formVersion();
    return [
      { ok: !!this.form.name.trim(), title: 'Project named', detail: 'An official project title is set.' },
      { ok: !!this.form.companyId, title: 'Operating company selected', detail: 'Project is attached to a company.' },
      { ok: !!this.form.sponsorId, title: 'Executive sponsor attached', detail: 'A governance sponsor is assigned.' },
      { ok: !!this.form.startDate && !!this.form.endDate && this.durationWeeks() !== null, title: 'Timeline set', detail: 'Valid kickoff and completion dates.' },
      { ok: this.form.budget != null && this.form.budget > 0, title: 'Budget defined', detail: 'A budget ceiling has been set.' },
      { ok: this.form.teamIds.length > 0, title: 'Squad bound', detail: 'At least one delivery team assigned.' }
    ];
  });
  readyCount = computed(() => this.checklist().filter(c => c.ok).length);

  async ngOnInit() {
    const editId = this.route.snapshot.paramMap.get('id');
    const projectLoad = editId ? this.loadForEdit(editId) : Promise.resolve();
    this.activitiesApi.list().then(l => { this.activities.set(l); this.touch(); }).catch(() => {});
    const [companies, users, teams] = await Promise.allSettled([
      firstValueFrom(this.http.get<any[]>(`${environment.apiUrl}/companies`)),
      firstValueFrom(this.http.get<any>(`${environment.apiUrl}/users?size=500`)),
      firstValueFrom(this.http.get<any>(`${environment.apiUrl}/teams?size=500`))
    ]);
    if (companies.status === 'fulfilled') {
      this.companies.set((companies.value ?? []).map(c => ({ id: c.id, name: c.name, sub: c.type })));
    }
    if (users.status === 'fulfilled') {
      const list = Array.isArray(users.value) ? users.value : users.value?.content ?? [];
      this.sponsors.set(list.map((u: any) => ({
        id: u.id,
        name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email,
        sub: u.teamFunction || u.department || ''
      })));
    }
    if (teams.status === 'fulfilled') {
      const list = Array.isArray(teams.value) ? teams.value : teams.value?.content ?? [];
      this.teams.set(list.map((t: any) => ({ id: t.id, name: t.name, sub: t.department })));
    }
    this.lookupsFailed = {
      companies: companies.status === 'rejected',
      users: users.status === 'rejected',
      teams: teams.status === 'rejected'
    };
    if ([companies, users, teams].some(r => r.status === 'rejected')) {
      this.errorMessage.set('Some reference data (companies, users or teams) could not be loaded. Is the backend running?');
    }
    this.lookupsLoading.set(false);
    await projectLoad;
  }

  private async loadForEdit(id: string) {
    try {
      const p = await this.projectsService.getProject(id);
      this.original.set(p);
      this.form = {
        name: p.name ?? '',
        companyId: p.companyId ?? null,
        sponsorId: p.sponsorId ?? null,
        tier: p.tier ?? 'T2',
        description: p.description ?? '',
        methodology: p.methodology ?? 'Scrum',
        sprintWeeks: p.sprintWeeks ?? 2,
        startDate: p.startDate ?? null,
        endDate: p.endDate ?? null,
        techTags: [...(p.techTags ?? [])],
        budget: p.budget ?? null,
        accountingModel: p.accountingModel ?? 'Internal R&D Capitalization (CapEx)',
        estimatedHours: p.estimatedHours ?? null,
        overrunThresholdPercent: p.overrunThresholdPercent ?? 10,
        teamIds: (p.teams ?? []).map(t => t.id),
        activityIds: [...(p.activityIds ?? [])]
      };
      this.maxStepReached.set(this.steps.length); // every step is reachable when editing
      this.touch();
    } catch (err) {
      const e = err as HttpErrorResponse;
      this.errorMessage.set(e?.status === 404 ? 'Project not found.' : (e?.error?.message || 'Failed to load project.'));
    } finally {
      this.loadingProject.set(false);
    }
  }

  // ---------- step navigation ----------
  stepErrors(step: number): string[] {
    const f = this.form;
    const errs: string[] = [];
    if (step === 1) {
      if (!f.name.trim()) errs.push('Project name is required.');
      if (!f.companyId) errs.push('Select an operating company.');
      if (!f.sponsorId) errs.push('Select an executive sponsor.');
    }
    if (step === 2) {
      if (!f.startDate || !f.endDate) errs.push('Kickoff and completion dates are required.');
      else if (f.endDate < f.startDate) errs.push('Completion date must be after kickoff.');
    }
    if (step === 3) {
      if (f.budget == null || f.budget <= 0) errs.push('Enter a budget greater than zero.');
      if (f.estimatedHours != null && f.estimatedHours < 0) errs.push('Estimated hours cannot be negative.');
    }
    if (step === 4) {
      if (f.teamIds.length === 0) errs.push('Assign at least one delivery team.');
    }
    return errs;
  }

  currentErrors() { return this.attempted() ? this.stepErrors(this.currentStep()) : []; }

  setStep(step: number) {
    // Allow going back freely; going forward only to steps already unlocked.
    if (step <= this.maxStepReached()) {
      this.attempted.set(false);
      this.currentStep.set(step);
    }
  }

  next() {
    this.attempted.set(true);
    if (this.stepErrors(this.currentStep()).length) return;
    this.attempted.set(false);
    const n = this.currentStep() + 1;
    this.currentStep.set(n);
    this.maxStepReached.update(m => Math.max(m, n));
  }

  back() { this.setStep(this.currentStep() - 1); }

  // ---------- field helpers ----------
  addTag() {
    const t = this.newTag.trim();
    if (t && !this.form.techTags!.includes(t)) this.form.techTags = [...this.form.techTags!, t];
    this.newTag = '';
  }
  removeTag(tag: string) { this.form.techTags = this.form.techTags!.filter(t => t !== tag); }

  toggleTeam(id: string) {
    const ids = this.form.teamIds;
    this.form.teamIds = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
    this.touch();
  }

  toggleActivity(id: string) {
    const ids = this.form.activityIds;
    this.form.activityIds = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
    this.touch();
  }
  allChosen(items: WorkActivity[]) { return items.every(a => this.form.activityIds.includes(a.id)); }
  /** Ticks a whole category, or clears it when it's all ticked. */
  toggleCategory(items: WorkActivity[]) {
    const ids = items.map(a => a.id), rest = this.form.activityIds.filter(x => !ids.includes(x));
    this.form.activityIds = this.allChosen(items) ? rest : [...rest, ...ids];
    this.touch();
  }
  activityNames() { return (this.activities() ?? []).filter(a => this.form.activityIds.includes(a.id)).map(a => a.name).join(', '); }

  optionName(list: Option[], id?: string | null) { return list.find(o => o.id === id)?.name ?? '—'; }
  tierLabel(v?: string) { return this.tiers.find(t => t.value === v)?.title ?? '—'; }
  initials(name: string) { return name.split(' ').map(p => p[0]).join('').slice(0, 2).toUpperCase(); }

  // ---------- submit ----------
  private buildPayload(status: 'Draft' | 'Active'): Project {
    const { teamIds, activityIds, ...rest } = this.form;
    const orig = this.original();
    // If a lookup list failed to load, fall back to the saved values rather than wiping them.
    const companyName = this.companies().find(c => c.id === rest.companyId)?.name
      ?? (rest.companyId && rest.companyId === orig?.companyId ? orig.companyName : null);
    const sponsorName = this.sponsors().find(s => s.id === rest.sponsorId)?.name
      ?? (rest.sponsorId && rest.sponsorId === orig?.sponsorId ? orig.sponsorName : null);
    const teams = this.lookupsFailed.teams && orig
      ? (orig.teams ?? []).filter(t => teamIds.includes(t.id))
      : this.teams().filter(t => teamIds.includes(t.id)).map(t => ({ id: t.id, name: t.name }));
    return {
      ...rest,
      name: rest.name.trim(),
      companyName: companyName ?? null,
      sponsorName: sponsorName ?? null,
      sprintWeeks: rest.methodology === 'Kanban' ? null : rest.sprintWeeks,
      teams,
      ...(this.activities() ? { activityIds } : {}),
      status
    };
  }

  async saveDraft() {
    if (!this.form.name.trim()) {
      this.errorMessage.set('A project name is required to save a draft.');
      return;
    }
    await this.submit('Draft');
  }

  async create() {
    // Validate every step, jump to the first failing one.
    for (const s of this.steps) {
      if (this.stepErrors(s.num).length) {
        this.maxStepReached.update(m => Math.max(m, s.num));
        this.currentStep.set(s.num);
        this.attempted.set(true);
        return;
      }
    }
    await this.submit('Active');
  }

  private async submit(status: 'Draft' | 'Active') {
    // Never fall through to "create" if the project being edited failed to load.
    if (this.editMode && !this.original()) return;
    this.submitting.set(true);
    this.errorMessage.set(null);
    try {
      const orig = this.original();
      if (orig?.id) {
        const saved = await this.projectsService.updateProject(orig.id, this.buildPayload(status));
        this.router.navigate(['/projects', saved.code ?? saved.id]);
      } else {
        await this.projectsService.createProject(this.buildPayload(status));
        this.router.navigate(['/projects']);
      }
      this.activitiesApi.stale();
    } catch (err) {
      const e = err as HttpErrorResponse;
      this.errorMessage.set(e?.error?.message || e?.message || (this.editMode ? 'Failed to save project.' : 'Failed to create project.'));
    } finally {
      this.submitting.set(false);
    }
  }

  cancel() {
    const orig = this.original();
    this.router.navigate(orig ? ['/projects', orig.code ?? orig.id] : ['/projects']);
  }

  /** Drafts can be re-saved as drafts; active projects can't be demoted from this form. */
  canSaveDraft() { return !this.editMode || this.original()?.status === 'Draft'; }

  primaryLabel() {
    if (!this.editMode) return 'Create Project';
    return this.original()?.status === 'Draft' ? 'Save & Activate' : 'Save Changes';
  }
}
