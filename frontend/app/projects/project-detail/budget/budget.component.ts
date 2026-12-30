import { Component, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { EXPENSE_CATEGORIES, ExpenseCategory, ProjectExpense, ProjectsService } from '../../projects.service';
import { budgetStatus } from '../../project-utils';

import { AuthService } from '../../../auth/auth.service';
interface ExpenseForm {
  date: string;
  amount: number | null;
  category: ExpenseCategory;
  vendor: string;
  description: string;
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

@Component({
  selector: 'app-project-budget',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './budget.component.html',
  styleUrls: ['./budget.component.scss']
})
export class BudgetComponent {
  readonly auth = inject(AuthService);
  private projectsService = inject(ProjectsService);

  readonly categories = EXPENSE_CATEGORIES;
  project = this.projectsService.current;
  status = computed(() => {
    const p = this.project();
    return p ? budgetStatus(p) : null;
  });

  expenses = signal<ProjectExpense[]>([]);
  loading = signal(false);
  listError = signal<string | null>(null);

  // Add / edit form
  formOpen = signal(false);
  editingId = signal<string | null>(null);
  saving = signal(false);
  formError = signal<string | null>(null);
  form: ExpenseForm = this.blankForm();

  deletingId = signal<string | null>(null);

  byCategory = computed(() => {
    const totals = new Map<string, number>();
    for (const e of this.expenses()) totals.set(e.category, (totals.get(e.category) ?? 0) + e.amount);
    const max = Math.max(1, ...totals.values());
    return [...totals]
      .map(([category, total]) => ({ category, total, pct: (total / max) * 100 }))
      .sort((a, b) => b.total - a.total);
  });

  /** Bar scale: whichever is larger of budget, alert line or spend, so all three fit. */
  private scale = computed(() => {
    const s = this.status();
    if (!s?.budget) return 1;
    return Math.max(s.budget, s.alertAt ?? 0, s.spent) * 1.02;
  });
  barPct(v: number | null | undefined) { return v == null ? 0 : Math.min(100, (v / this.scale()) * 100); }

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
    this.loading.set(true);
    this.listError.set(null);
    try {
      this.expenses.set(await this.projectsService.listExpenses(id));
    } catch (err) {
      this.listError.set(this.message(err, 'Could not load expenses.'));
    } finally {
      this.loading.set(false);
    }
  }

  // ---------- form ----------
  private blankForm(): ExpenseForm {
    return { date: todayIso(), amount: null, category: 'Labor', vendor: '', description: '' };
  }

  openAdd() {
    this.form = this.blankForm();
    this.editingId.set(null);
    this.formError.set(null);
    this.formOpen.set(true);
  }

  openEdit(e: ProjectExpense) {
    this.form = { date: e.date, amount: e.amount, category: e.category, vendor: e.vendor ?? '', description: e.description ?? '' };
    this.editingId.set(e.id!);
    this.formError.set(null);
    this.formOpen.set(true);
  }

  closeForm() {
    this.formOpen.set(false);
    this.editingId.set(null);
  }

  private validate(): string | null {
    const f = this.form;
    if (!f.date) return 'Pick the date the money was spent.';
    if (f.amount == null || !(f.amount > 0)) return 'Enter an amount greater than zero.';
    if (Math.round(f.amount * 100) / 100 !== f.amount) return 'Amounts can have at most 2 decimal places.';
    return null;
  }

  async save() {
    const id = this.project()?.id;
    if (!id) return;
    const err = this.validate();
    if (err) { this.formError.set(err); return; }
    this.saving.set(true);
    this.formError.set(null);
    const payload: ProjectExpense = {
      date: this.form.date,
      amount: this.form.amount!,
      category: this.form.category,
      vendor: this.form.vendor.trim() || null,
      description: this.form.description.trim() || null
    };
    try {
      const editing = this.editingId();
      if (editing) await this.projectsService.updateExpense(id, editing, payload);
      else await this.projectsService.createExpense(id, payload);
      this.closeForm();
      await this.load();
    } catch (e) {
      this.formError.set(this.message(e, 'Could not save expense.'));
    } finally {
      this.saving.set(false);
    }
  }

  async remove(e: ProjectExpense) {
    const id = this.project()?.id;
    if (!id || !e.id) return;
    const label = `${e.category} expense of ${e.amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' })} on ${e.date}`;
    if (!confirm(`Delete this ${label}? This can't be undone.`)) return;
    this.deletingId.set(e.id);
    try {
      await this.projectsService.deleteExpense(id, e.id);
      if (this.editingId() === e.id) this.closeForm();
      await this.load();
    } catch (err) {
      this.listError.set(this.message(err, 'Could not delete expense.'));
    } finally {
      this.deletingId.set(null);
    }
  }

  private message(err: unknown, fallback: string) {
    const e = err as HttpErrorResponse;
    return e?.error?.message || fallback;
  }
}
