import { signal } from '@angular/core';
import { errorText } from '../company/company.service';

export interface Work { open: number; late: number; blocked: number; }

/** Loading, messages and dialogs, the same on the Companies, Departments and Employees pages. */
export abstract class OrganizationPage<Data, Form> {
  data = signal<Data | null>(null);
  error = signal<string | null>(null);
  message = signal<string | null>(null);
  form = signal<Form | null>(null);
  formError = signal<string | null>(null);
  busy = signal(false);

  protected abstract fetch(): Promise<Data>;

  async load() {
    try { this.data.set(await this.fetch()); this.error.set(null); }
    catch (e) { this.error.set(errorText(e, 'Could not load this page.')); }
  }

  protected openForm(f: Form | null) { this.formError.set(null); this.message.set(null); this.form.set(f); }

  /** Saves, then says so and reloads. False when it failed; the reason is then in formError. */
  protected async run(action: () => Promise<unknown>, done: string): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.formError.set(null);
    try { await action(); } catch (e) { this.formError.set(errorText(e, 'Could not save. Try again.')); return false; } finally { this.busy.set(false); }
    this.message.set(done);
    await this.load();
    return true;
  }
}

export const has = (q: string, ...texts: (string | null | undefined)[]) => { const s = q.trim().toLowerCase(); return !s || texts.some(t => t?.toLowerCase().includes(s)); };
export const distinct = (l: (string | null | undefined)[]) => [...new Set(l.filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
