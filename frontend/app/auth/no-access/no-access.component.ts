import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { AuthService, moduleOf } from '../auth.service';

/** Shown when the active role can't view a page, or can't take the action a page is for (?action=). */
@Component({
  selector: 'app-no-access',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
  <div class="px-6 py-16 max-w-lg mx-auto text-center text-slate-800">
    @if (waiting) {
    <i class="pi pi-hourglass text-4xl text-slate-300"></i>
    <h1 class="text-xl font-bold mt-3 mb-1">Your account needs a role</h1>
    <p class="text-sm text-slate-500 m-0">You're signed in as {{ auth.user()?.email }}, but you can't open anything until an administrator gives you a role.</p>
    @if (stillWaiting()) { <p class="text-sm text-amber-700 mt-3 mb-0" role="status">No role yet. Try again after an administrator has added one.</p> }
    <button (click)="recheck()" [disabled]="checking()" class="mt-5 px-4 py-2 rounded-md bg-indigo-600 text-white text-sm font-bold disabled:opacity-50">Check again</button>
    } @else {
    <i class="pi pi-lock text-4xl text-slate-300"></i>
    <h1 class="text-xl font-bold mt-3 mb-1">Not available for your role</h1>
    <p class="text-sm text-slate-500 m-0">
      @if (action) {
        The <strong>{{ auth.user()?.activeRole?.name || 'current' }}</strong> role can't {{ verb }} {{ module ? 'in "' + module + '"' : 'here' }}.
      } @else {
        {{ module ? '"' + module + '"' : 'This page' }} isn't part of the <strong>{{ auth.user()?.activeRole?.name || 'current' }}</strong> role.
      }
      @if ((auth.user()?.roles?.length ?? 0) > 1) { Switch roles from the sidebar if another of your roles includes it, }
      or ask an administrator to add it in Roles &amp; Permissions.
    </p>
    <a [routerLink]="auth.home()" class="inline-block mt-5 px-4 py-2 rounded-md bg-indigo-600 text-white text-sm font-bold">Go to my home page</a>
    }
  </div>
  `
})
export class NoAccessComponent {
  auth = inject(AuthService);
  private router = inject(Router);
  checking = signal(false);
  stillWaiting = signal(false);
  /** Signed in, but no role yet: every page would be refused. */
  get waiting() { const u = this.auth.user(); return !!u && !u.activeRole && !u.modules.length; }

  async recheck() {
    this.checking.set(true);
    await this.auth.refreshMe();
    this.checking.set(false);
    this.stillWaiting.set(this.waiting);
    if (!this.waiting) this.router.navigateByUrl(this.auth.home());
  }

  private query = inject(ActivatedRoute).snapshot.queryParamMap;
  module = moduleOf(this.query.get('page') ?? '');
  /** Set when the role can see the module but not take this action (create / edit / assign …). */
  action = this.query.get('action');
  get verb() { return ({ create: 'add things', edit: 'make changes', delete: 'delete things', assign: 'assign work', approve: 'approve' } as Record<string, string>)[this.action ?? ''] ?? this.action; }
}
