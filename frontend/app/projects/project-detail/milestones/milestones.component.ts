import { Component, computed, effect, inject, signal } from '@angular/core';
import { hours as fmtHours } from '../../../my-work/my-work-format';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { ProjectsService } from '../../projects.service';
import { MILESTONE_STATUS_CLASS, Milestone, MilestoneInput, MilestonesService } from '../../milestones.service';
import { WorkItem, WorkItemsService } from '../../../work-items/work-items.service';
import * as F from '../../../my-work/my-work-format';

import { AuthService } from '../../../auth/auth.service';
/**
 * Project milestones: target dates, which work items deliver each one, progress and a derived status
 * (Reached / Missed / At risk / On track / No work, with the reasons). Changes go to the project activity log.
 */
@Component({
  selector: 'app-project-milestones',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './milestones.component.html'
})
export class MilestonesComponent {
  readonly auth = inject(AuthService);
  private projects = inject(ProjectsService);
  private api = inject(MilestonesService);
  private workItems = inject(WorkItemsService);
  readonly F = F;
  readonly STATUS_CLASS = MILESTONE_STATUS_CLASS;

  project = this.projects.current;
  milestones = signal<Milestone[]>([]);
  items = signal<WorkItem[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  error = signal<string | null>(null);
  busy = signal<string | null>(null);

  formOpen = signal(false);
  editingId = signal<string | null>(null);
  form = signal<MilestoneInput>({ name: '', targetDate: '', description: null });
  confirmDelete = signal<string | null>(null);
  /** Milestone whose work-item picker is open, and the ids ticked in it. */
  picking = signal<string | null>(null);
  picked = signal<Set<string>>(new Set());
  pickQuery = signal('');

  private itemsById = computed(() => new Map(this.items().map(i => [i.id!, i])));
  linkedTo = (m: Milestone) => this.items().filter(i => i.milestoneId === m.id)
    .sort((a, b) => (a.status === 'Done' ? 1 : 0) - (b.status === 'Done' ? 1 : 0) || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
  unlinked = computed(() => this.items().filter(i => !i.milestoneId && i.status !== 'Done'));
  nameOf = (id: string | null | undefined) => this.milestones().find(m => m.id === id)?.name ?? '';

  kpis = computed(() => {
    const ms = this.milestones();
    const open = ms.filter(m => m.status !== 'Reached');
    return {
      total: ms.length, reached: ms.filter(m => m.status === 'Reached').length,
      atRisk: ms.filter(m => m.status === 'At risk').length, missed: ms.filter(m => m.status === 'Missed').length,
      next: open.filter(m => m.daysToTarget >= 0).sort((a, b) => a.targetDate.localeCompare(b.targetDate))[0] ?? null
    };
  });

  pickList = computed(() => {
    const q = this.pickQuery().trim().toLowerCase();
    return this.items().filter(i => !q || (i.code + ' ' + i.title).toLowerCase().includes(q))
      .sort((a, b) => (a.status === 'Done' ? 1 : 0) - (b.status === 'Done' ? 1 : 0) || (a.code ?? '').localeCompare(b.code ?? ''));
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
      const [ms, items] = await Promise.all([this.api.list(id), this.workItems.list({ projectId: id })]);
      this.milestones.set(ms);
      this.items.set(items);
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load milestones.'));
    } finally {
      this.loading.set(false);
    }
  }

  // ---------- add / edit ----------
  openNew() {
    this.editingId.set(null);
    const p = this.project();
    const last = this.milestones().at(-1)?.targetDate;
    this.form.set({ name: '', targetDate: last ? F.addDays(last, 14) : (p?.endDate ?? F.addDays(F.todayIso(), 14)), description: null });
    this.error.set(null);
    this.formOpen.set(true);
  }
  edit(m: Milestone) {
    this.editingId.set(m.id);
    this.form.set({ name: m.name, targetDate: m.targetDate, description: m.description });
    this.error.set(null);
    this.formOpen.set(true);
  }
  patch(p: Partial<MilestoneInput>) { this.form.update(f => ({ ...f, ...p })); }

  async save() {
    const f = this.form(), pid = this.project()!.id!;
    if (!f.name.trim()) { this.error.set('Give the milestone a name.'); return; }
    if (!f.targetDate) { this.error.set('Pick a target date.'); return; }
    const body = { name: f.name.trim(), targetDate: f.targetDate, description: f.description?.trim() || null };
    const ok = await this.run('save', () => this.editingId() ? this.api.update(pid, this.editingId()!, body) : this.api.create(pid, body));
    if (ok) this.formOpen.set(false);
  }

  async toggleReached(m: Milestone) {
    await this.run('reach:' + m.id, () => this.api.setReached(this.project()!.id!, m.id, m.status !== 'Reached'));
  }

  async remove(m: Milestone) {
    if (this.confirmDelete() !== m.id) { this.confirmDelete.set(m.id); return; }
    if (await this.run('del:' + m.id, () => this.api.delete(this.project()!.id!, m.id))) this.confirmDelete.set(null);
  }

  // ---------- linking work ----------
  openPicker(m: Milestone) {
    this.picking.set(m.id);
    this.picked.set(new Set(this.items().filter(i => i.milestoneId === m.id).map(i => i.id!)));
    this.pickQuery.set('');
    this.error.set(null);
  }
  toggle(id: string) {
    const s = new Set(this.picked());
    s.has(id) ? s.delete(id) : s.add(id);
    this.picked.set(s);
  }
  async savePicker(m: Milestone) {
    if (await this.run('items:' + m.id, () => this.api.setItems(this.project()!.id!, m.id, [...this.picked()]))) this.picking.set(null);
  }
  async unlink(m: Milestone, item: WorkItem) {
    const ids = this.items().filter(i => i.milestoneId === m.id && i.id !== item.id).map(i => i.id!);
    await this.run('items:' + m.id, () => this.api.setItems(this.project()!.id!, m.id, ids));
  }

  private async run(what: string, action: () => Promise<unknown>) {
    this.busy.set(what);
    this.error.set(null);
    try {
      await action();
      await this.load();
      return true;
    } catch (err) {
      this.error.set(F.errorMessage(err));
      return false;
    } finally {
      this.busy.set(null);
    }
  }

  pct(n: number, d: number) { return d ? Math.round(n / d * 100) : 0; }
  hours(h: number) { return fmtHours(h); }
  countdown(m: Milestone) {
    if (m.status === 'Reached') return 'Reached ' + (m.reachedAt ? F.shortDate(m.reachedAt.slice(0, 10)) : '');
    const d = m.daysToTarget;
    return d === 0 ? 'Due today' : d === 1 ? 'Due tomorrow' : d > 0 ? `In ${d} days` : `${-d} ${d === -1 ? 'day' : 'days'} late`;
  }
  dueClass(i: WorkItem, m: Milestone) {
    if (i.status === 'Done') return 'text-slate-400';
    if (!i.dueDate) return 'text-slate-400';
    if (i.dueDate < F.todayIso()) return 'text-red-600 font-bold';
    if (i.dueDate > m.targetDate) return 'text-amber-700 font-bold';
    return 'text-slate-500';
  }
}
