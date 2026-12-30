import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../auth.service';
import { errorMessage } from '../../my-work/my-work-format';

/** The signed-in user's account: who they are, change password, notification emails, sign out. */
@Component({
  selector: 'app-account',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
  <div class="px-6 py-6 w-full text-slate-800">
    <h1 class="text-2xl font-bold m-0">Account</h1>
    @if (auth.user(); as u) {
      <p class="text-slate-500 text-sm mt-1 mb-6">Signed in as <strong class="text-slate-700">{{ u.name }}</strong> ({{ u.email }}){{ u.isAdmin ? ' · administrator' : '' }}</p>
    }

    @if (auth.user()?.hasPassword === false) {
      <div class="bg-white border border-slate-200 rounded-xl shadow-sm p-5 text-sm text-slate-600">You sign in with Google, so there's no password to manage here.</div>
    } @else {
    <form (ngSubmit)="save()" class="bg-white border border-slate-200 rounded-xl shadow-sm p-5 flex flex-col gap-3 text-sm">
      <h2 class="text-base font-bold m-0">Change password</h2>
      @if (auth.user()?.defaultPassword) {
        <div class="px-3 py-2 rounded-md border border-red-200 bg-red-50 text-red-800 text-[13px]">You're still using the default password. Choose a new one now.</div>
      }
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
      <label class="flex flex-col gap-1 font-semibold text-slate-600">Current password
        <input type="password" name="current" [(ngModel)]="current" autocomplete="current-password" class="px-3 py-2 border border-slate-200 rounded-md font-normal"></label>
      <label class="flex flex-col gap-1 font-semibold text-slate-600">New password
        <input type="password" name="next" [(ngModel)]="next" autocomplete="new-password" class="px-3 py-2 border border-slate-200 rounded-md font-normal">
        <span class="font-normal text-xs text-slate-400">At least 8 characters.</span></label>
      <label class="flex flex-col gap-1 font-semibold text-slate-600">Repeat new password
        <input type="password" name="again" [(ngModel)]="again" autocomplete="new-password" class="px-3 py-2 border border-slate-200 rounded-md font-normal"></label>
      </div>
      @if (error()) { <div class="text-red-600 font-semibold" role="alert">{{ error() }}</div> }
      @if (done()) { <div class="text-emerald-700 font-semibold"><i class="pi pi-check-circle"></i> {{ done() }}</div> }
      <div class="flex justify-end">
        <button type="submit" [disabled]="busy()" class="px-4 py-2 rounded-md bg-indigo-600 text-white font-bold disabled:opacity-50">Change password</button>
      </div>
    </form>
    }

    @if (auth.user()?.emailAvailable) {
    <label class="bg-white border border-slate-200 rounded-xl shadow-sm p-5 mt-5 text-sm flex items-center gap-3 cursor-pointer">
      <span class="flex-1"><span class="block font-bold">Email notifications</span><span class="block text-slate-500 text-[13px]">Also send notifications I haven't read{{ auth.can('Company Tracker', 'approve') ? ' and the weekly company summary' : '' }} to {{ auth.user()?.email }}.</span>
        @if (emailError()) { <span class="block text-red-600 font-semibold" role="alert">{{ emailError() }}</span> }</span>
      <input type="checkbox" name="emailNotifications" class="w-4 h-4" [checked]="auth.user()?.emailNotifications" [disabled]="emailBusy()" (change)="setEmail($event)">
    </label>
    }

    <div class="bg-white border border-slate-200 rounded-xl shadow-sm p-5 mt-5 text-sm flex items-center gap-3">
      <div class="flex-1"><div class="font-bold">Sign out</div><div class="text-slate-500 text-[13px]">Ends this session on the server.</div></div>
      <button (click)="auth.logout()" class="px-4 py-2 rounded-md border border-red-200 text-red-600 font-bold hover:bg-red-50"><i class="pi pi-sign-out text-[11px]"></i> Sign out</button>
    </div>
  </div>
  `
})
export class AccountComponent implements OnInit {
  auth = inject(AuthService);
  current = ''; next = ''; again = '';
  busy = signal(false);
  error = signal<string | null>(null);
  done = signal<string | null>(null);

  emailBusy = signal(false);
  emailError = signal<string | null>(null);

  ngOnInit() { this.auth.refreshMe(); }

  async setEmail(e: Event) {
    const box = e.target as HTMLInputElement;
    this.emailBusy.set(true);
    this.emailError.set(null);
    try { await this.auth.setEmailNotifications(box.checked); }
    catch (err) { box.checked = !box.checked; this.emailError.set(errorMessage(err)); }
    finally { this.emailBusy.set(false); }
  }

  async save() {
    this.error.set(null);
    this.done.set(null);
    if (!this.current) { this.error.set('Enter your current password.'); return; }
    if (this.next.length < 8) { this.error.set('The new password must be at least 8 characters.'); return; }
    if (this.next !== this.again) { this.error.set("The new passwords don't match."); return; }
    this.busy.set(true);
    try {
      const ended = await this.auth.changePassword(this.current, this.next);
      this.done.set('Password changed.' + (ended ? ` Signed out ${ended} other ${ended === 1 ? 'session' : 'sessions'}.` : ''));
      this.current = this.next = this.again = '';
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
