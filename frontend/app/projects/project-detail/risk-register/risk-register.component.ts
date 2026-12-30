import { Component, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { ProjectsService } from '../../projects.service';
import { budgetStatus } from '../../project-utils';
import { Milestone, MilestonesService } from '../../milestones.service';
import { IMPACT_LABELS, LEVEL_CLASS, PROBABILITY_LABELS, PersonOption, RISK_CATEGORIES, RISK_STATUSES, Risk, RiskInput,
  RiskStatus, RisksService, STATUS_CLASS, levelOf } from '../../risks.service';
import { WorkItem, WorkItemDependency, WorkItemsService } from '../../../work-items/work-items.service';
import * as F from '../../../my-work/my-work-format';

import { AuthService } from '../../../auth/auth.service';
interface Suggestion { key: string; title: string; detail: string; seed: Partial<RiskInput>; }

/**
 * Risks & blockers: a stored risk register (probability × impact, owner, mitigation, review date, status), a 5×5
 * exposure matrix, live blockers from work items, and risks suggested from project signals that can be logged with
 * one click. Changes go to the project activity log.
 */
@Component({
  selector: 'app-project-risks',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './risk-register.component.html'
})
export class RiskRegisterComponent {
  readonly auth = inject(AuthService);
  private projects = inject(ProjectsService);
  private api = inject(RisksService);
  private milestonesApi = inject(MilestonesService);
  private workItems = inject(WorkItemsService);
  readonly F = F;
  readonly CATEGORIES = RISK_CATEGORIES; readonly STATUSES = RISK_STATUSES;
  readonly P = PROBABILITY_LABELS; readonly I = IMPACT_LABELS;
  readonly LEVEL_CLASS = LEVEL_CLASS; readonly STATUS_CLASS = STATUS_CLASS;
  readonly scale = [5, 4, 3, 2, 1];
  readonly today = F.todayIso();

  project = this.projects.current;
  risks = signal<Risk[]>([]);
  milestones = signal<Milestone[]>([]);
  items = signal<WorkItem[]>([]);
  deps = signal<WorkItemDependency[]>([]);
  people = signal<PersonOption[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  error = signal<string | null>(null);
  busy = signal<string | null>(null);

  // filters
  view = signal<'active' | 'closed' | 'all'>('active');
  category = signal('');
  cell = signal<{ p: number; i: number } | null>(null);

  // form
  formOpen = signal(false);
  editingId = signal<string | null>(null);
  form = signal<RiskInput>(this.blank());
  confirmDelete = signal<string | null>(null);
  expanded = signal<string | null>(null);

  private active = computed(() => this.risks().filter(r => r.status !== 'Closed'));
  shown = computed(() => this.risks().filter(r =>
    (this.view() === 'all' || (this.view() === 'closed' ? r.status === 'Closed' : r.status !== 'Closed'))
    && (!this.category() || r.category === this.category())
    && (!this.cell() || (r.probability === this.cell()!.p && r.impact === this.cell()!.i))));
  /** Active risks per matrix cell. */
  matrix = computed(() => {
    const m = new Map<string, number>();
    for (const r of this.active()) m.set(r.probability + ':' + r.impact, (m.get(r.probability + ':' + r.impact) ?? 0) + 1);
    return m;
  });
  kpis = computed(() => {
    const a = this.active();
    return { open: a.length, high: a.filter(r => r.level === 'High').length, overdue: a.filter(r => r.reviewOverdue).length,
      unowned: a.filter(r => !r.ownerId).length, closed: this.risks().length - a.length,
      exposure: a.reduce((s, r) => s + r.score, 0), blockers: this.blockers().length };
  });

  /** Open items that are Blocked, waiting on an unfinished dependency, or overdue. */
  blockers = computed(() => {
    const byId = new Map(this.items().map(i => [i.id!, i]));
    const waits = new Map<string, WorkItem[]>();
    for (const d of this.deps()) {
      const blocker = byId.get(d.blocker.id);
      if (blocker && blocker.status === 'Done') continue;
      waits.set(d.blocked.id, [...(waits.get(d.blocked.id) ?? []), blocker ?? ({ code: d.blocker.code, title: d.blocker.title } as WorkItem)]);
    }
    return this.items().filter(i => i.status !== 'Done').map(i => {
      const reasons: string[] = [];
      if (i.status === 'Blocked') reasons.push('Status Blocked');
      const w = waits.get(i.id!);
      if (w?.length) reasons.push('Waiting on ' + w.map(x => x.code).join(', '));
      if (i.dueDate && i.dueDate < this.today) reasons.push('Overdue since ' + F.shortDate(i.dueDate));
      return { item: i, reasons };
    }).filter(x => x.reasons.length).sort((a, b) => b.reasons.length - a.reasons.length);
  });

  /** Risks suggested by project signals, hidden once an active risk has the same title. */
  suggestions = computed<Suggestion[]>(() => {
    const p = this.project(), out: Suggestion[] = [];
    if (!p) return out;
    const b = budgetStatus(p);
    if (b.budget != null && b.pct != null && b.pct >= 75)
      out.push({ key: 'budget', title: b.pct > 100 ? 'Budget overrun' : 'Budget nearly spent', detail: `${Math.round(b.pct)}% of the budget spent`,
        seed: { category: 'Budget', probability: b.pct > 100 ? 5 : 4, impact: 4, description: `${Math.round(b.pct)}% of the ${b.budget.toLocaleString()} budget spent.` } });
    for (const m of this.milestones()) {
      if (m.status === 'At risk' || m.status === 'Missed')
        out.push({ key: 'ms:' + m.id, title: `${m.name} may slip`, detail: `${m.status}: ${m.reasons.join(', ')}`,
          seed: { category: 'Schedule', probability: m.status === 'Missed' ? 5 : 3, impact: 4, milestoneId: m.id, description: m.reasons.join('; ') } });
    }
    const open = this.items().filter(i => i.status !== 'Done');
    if (p.endDate && p.endDate < this.today && open.length)
      out.push({ key: 'end', title: 'Project past its end date', detail: `${open.length} open items after ${F.shortDate(p.endDate)}`,
        seed: { category: 'Schedule', probability: 5, impact: 3 } });
    const soonUnassigned = open.filter(i => !i.assigneeId && i.dueDate && i.dueDate <= F.addDays(this.today, 14));
    if (soonUnassigned.length)
      out.push({ key: 'unassigned', title: 'Upcoming work has no owner', detail: `${soonUnassigned.length} items due within 14 days are unassigned`,
        seed: { category: 'Resource', probability: 3, impact: 3, description: soonUnassigned.map(i => i.code).join(', ') } });
    const unestimated = open.filter(i => i.estimateHours == null);
    if (unestimated.length >= 3)
      out.push({ key: 'estimates', title: 'Scope not estimated', detail: `${unestimated.length} open items have no estimate`,
        seed: { category: 'Scope', probability: 3, impact: 2 } });
    const titles = new Set(this.active().map(r => r.title.toLowerCase()));
    return out.filter(s => !titles.has(s.title.toLowerCase()));
  });

  constructor() {
    let lastId = '';
    effect(() => {
      const id = this.project()?.id ?? '';
      if (!id || id === lastId) return;
      lastId = id;
      this.load();
    });
  }

  async load() {
    const id = this.project()?.id;
    if (!id) return;
    try {
      const [risks, ms, items, deps] = await Promise.all([this.api.list(id), this.milestonesApi.list(id), this.workItems.list({ projectId: id }), this.workItems.dependencies(id)]);
      this.risks.set(risks); this.milestones.set(ms); this.items.set(items); this.deps.set(deps);
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load risks.'));
    } finally {
      this.loading.set(false);
    }
    if (!this.people().length) this.api.people().then(p => this.people.set(p)).catch(() => {});
  }

  private blank(): RiskInput {
    return { title: '', description: null, category: 'Other', probability: 3, impact: 3, status: 'Open', ownerId: null,
      mitigation: null, reviewDate: F.addDays(F.todayIso(), 14), milestoneId: null };
  }
  patch(p: Partial<RiskInput>) { this.form.update(f => ({ ...f, ...p })); }
  formScore = computed(() => this.form().probability * this.form().impact);
  levelOf = levelOf;

  openNew(seed: Partial<RiskInput> = {}, title = '') {
    this.editingId.set(null);
    this.form.set({ ...this.blank(), ...seed, title });
    this.error.set(null);
    this.formOpen.set(true);
    setTimeout(() => document.getElementById('risk-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }
  fromBlocker(i: WorkItem, reasons: string[]) {
    this.openNew({ category: 'Schedule', probability: 4, impact: 3, ownerId: i.assigneeId ?? null, milestoneId: i.milestoneId ?? null,
      description: `${i.code} ${i.title}: ${reasons.join('; ')}` }, `${i.code} is blocked`);
  }
  edit(r: Risk) {
    this.editingId.set(r.id);
    this.form.set({ title: r.title, description: r.description, category: r.category, probability: r.probability, impact: r.impact,
      status: r.status, ownerId: r.ownerId, mitigation: r.mitigation, reviewDate: r.reviewDate, milestoneId: r.milestoneId });
    this.error.set(null);
    this.formOpen.set(true);
    setTimeout(() => document.getElementById('risk-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }

  async save() {
    const f = this.form(), pid = this.project()!.id!;
    if (!f.title.trim()) { this.error.set('Give the risk a title.'); return; }
    const body: RiskInput = { ...f, title: f.title.trim(), description: f.description?.trim() || null, mitigation: f.mitigation?.trim() || null,
      reviewDate: f.reviewDate || null, ownerId: f.ownerId || null, milestoneId: f.milestoneId || null };
    const ok = await this.run('save', () => this.editingId() ? this.api.update(pid, this.editingId()!, body) : this.api.create(pid, body));
    if (ok) this.formOpen.set(false);
  }
  async setStatus(r: Risk, status: RiskStatus) { await this.run('status:' + r.id, () => this.api.update(this.project()!.id!, r.id, { status })); }
  async remove(r: Risk) {
    if (this.confirmDelete() !== r.id) { this.confirmDelete.set(r.id); return; }
    if (await this.run('del:' + r.id, () => this.api.delete(this.project()!.id!, r.id))) this.confirmDelete.set(null);
  }
  pickCell(p: number, i: number) {
    const c = this.cell();
    this.cell.set(c && c.p === p && c.i === i ? null : { p, i });
    if (this.view() === 'closed') this.view.set('active');
  }

  private async run(what: string, action: () => Promise<unknown>) {
    this.busy.set(what);
    this.error.set(null);
    try { await action(); await this.load(); return true; }
    catch (err) { this.error.set(F.errorMessage(err)); return false; }
    finally { this.busy.set(null); }
  }

  milestoneName(id: string | null) { return id ? this.milestones().find(m => m.id === id)?.name ?? null : null; }
  /** Matrix cell tint by exposure band; the count is always printed so colour isn't the only cue. */
  cellClass(p: number, i: number) {
    const s = p * i;
    return s >= 15 ? 'bg-red-100 text-red-800' : s >= 8 ? 'bg-amber-100 text-amber-900' : 'bg-emerald-50 text-emerald-800';
  }
}
