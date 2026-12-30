import { Component, inject } from '@angular/core';
import { RouterModule } from '@angular/router';
import { AuthService } from '../auth/auth.service';

/** Shell of the company tracker: its tabs. */
@Component({
  selector: 'app-company',
  standalone: true,
  imports: [RouterModule],
  template: `
  <nav class="bg-white border-b border-slate-200 px-6 flex overflow-x-auto" aria-label="Company tracker">
    @for (t of tabs; track t.path) {
      @if (!t.create || auth.can('Company Tracker', 'create')) {
        <a [routerLink]="t.path" routerLinkActive="!border-indigo-600 !text-indigo-700 font-bold" class="h-12 flex items-center px-4 text-[13px] font-medium text-slate-500 hover:text-indigo-600 border-b-2 border-transparent whitespace-nowrap no-underline">{{ t.label }}</a>
      }
    }
  </nav>
  <div class="px-6 py-6 w-full"><router-outlet></router-outlet></div>`
})
export class CompanyComponent {
  readonly auth = inject(AuthService);
  readonly tabs = [
    { path: 'overview', label: 'Overview' }, { path: 'plan', label: 'Weekly plan' }, { path: 'projects', label: 'Projects' },
    { path: 'jobs', label: 'Regular jobs' }, { path: 'import', label: 'Import from Excel', create: true }
  ];
}
