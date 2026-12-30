import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { AuthService } from '../auth.service';
import { InvitationsService } from '../../administration/invitations/invitations.service';
import { errorMessage } from '../../my-work/my-work-format';

/** Public page behind an invitation link: confirm your name, choose a password, and you're signed in. */
@Component({
  selector: 'app-accept-invite',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  template: `
  <div class="min-h-screen bg-slate-50 flex items-start justify-center p-6">
    <div class="w-full max-w-[440px] mt-16 bg-white border border-slate-200 rounded-xl shadow-sm p-8 text-slate-800">
      <div class="flex items-center gap-2 mb-6">
        <div class="w-8 h-8 bg-blue-700 rounded flex items-center justify-center text-white font-bold text-xl">N</div>
        <span class="font-bold text-lg tracking-tight">NEXUSOPS</span>
      </div>
      @if (loading()) {
        <div class="py-10 text-center text-slate-400"><i class="pi pi-spin pi-spinner text-2xl"></i></div>
      } @else if (problem()) {
        <h1 class="text-2xl font-bold m-0 mb-2">Can't use this invitation</h1>
        <p class="text-slate-600 text-sm">{{ problem() }}</p>
        <a routerLink="/login" class="inline-block mt-4 text-sm font-bold text-blue-600 hover:underline">Go to sign in</a>
      } @else {
        <h1 class="text-2xl font-bold m-0 mb-1">Set up your account</h1>
        <p class="text-slate-500 text-sm mb-5">@if (invitedBy()) { {{ invitedBy() }} invited you. } You'll sign in as <b class="text-slate-700">{{ email() }}</b>.</p>
        <form (ngSubmit)="submit()" class="flex flex-col gap-4">
          <div class="grid grid-cols-2 gap-3">
            <div class="flex flex-col gap-1"><label class="text-sm font-semibold">First name</label>
              <input name="first" [(ngModel)]="firstName" autocomplete="given-name" class="px-3 py-2 border border-slate-200 rounded-md text-sm bg-slate-50"></div>
            <div class="flex flex-col gap-1"><label class="text-sm font-semibold">Last name</label>
              <input name="last" [(ngModel)]="lastName" autocomplete="family-name" class="px-3 py-2 border border-slate-200 rounded-md text-sm bg-slate-50"></div>
          </div>
          <input type="text" name="username" [value]="email()" autocomplete="username" class="hidden" readonly>
          <div class="flex flex-col gap-1"><label class="text-sm font-semibold">Password</label>
            <input name="pw" type="password" [(ngModel)]="password" autocomplete="new-password" class="px-3 py-2 border border-slate-200 rounded-md text-sm bg-slate-50" placeholder="At least 8 characters"></div>
          <div class="flex flex-col gap-1"><label class="text-sm font-semibold">Confirm password</label>
            <input name="pw2" type="password" [(ngModel)]="confirm" autocomplete="new-password" class="px-3 py-2 border border-slate-200 rounded-md text-sm bg-slate-50"></div>
          @if (error()) { <div class="px-3 py-2 rounded-md border border-red-200 bg-red-50 text-sm text-red-700" role="alert">{{ error() }}</div> }
          <button type="submit" [disabled]="busy()" class="w-full py-3 bg-[#311b92] text-white font-semibold rounded-md hover:bg-[#4527a0] disabled:opacity-60">
            {{ busy() ? 'Creating your account…' : 'Create account and sign in' }}</button>
          <p class="text-xs text-slate-400 m-0 text-center">Link expires {{ expiresAt() | date: 'medium' }}.</p>
        </form>
      }
    </div>
  </div>
  `
})
export class AcceptInviteComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private auth = inject(AuthService);
  private invites = inject(InvitationsService);

  token = '';
  firstName = ''; lastName = ''; password = ''; confirm = '';
  email = signal(''); invitedBy = signal<string | null>(null); expiresAt = signal<string | null>(null);
  loading = signal(true); busy = signal(false);
  problem = signal<string | null>(null); error = signal<string | null>(null);

  async ngOnInit() {
    this.token = this.route.snapshot.queryParamMap.get('token') ?? '';
    if (!this.token) { this.problem.set('The link is missing its code. Open the full link from your invitation.'); this.loading.set(false); return; }
    try {
      const p = await this.invites.peek(this.token);
      this.email.set(p.email); this.invitedBy.set(p.invitedByName); this.expiresAt.set(p.expiresAt);
      this.firstName = p.firstName ?? ''; this.lastName = p.lastName ?? '';
      if (p.status === 'Accepted') this.problem.set('This invitation was already used. Sign in with your email and password.');
      else if (p.status === 'Revoked') this.problem.set('This invitation was cancelled. Ask an administrator for a new one.');
      else if (p.status === 'Expired') this.problem.set('This invitation has expired. Ask an administrator to send a new link.');
    } catch (e) {
      this.problem.set(errorMessage(e, "This invitation link isn't valid."));
    } finally { this.loading.set(false); }
  }

  async submit() {
    this.error.set(null);
    if (!this.firstName.trim()) { this.error.set('Enter your first name.'); return; }
    if (this.password.length < 8) { this.error.set('Use at least 8 characters for your password.'); return; }
    if (this.password !== this.confirm) { this.error.set("The passwords don't match."); return; }
    this.busy.set(true);
    try {
      const s = await this.invites.accept({ token: this.token, password: this.password, firstName: this.firstName.trim(), lastName: this.lastName.trim() });
      await this.auth.startSession(s.token);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally { this.busy.set(false); }
  }
}
