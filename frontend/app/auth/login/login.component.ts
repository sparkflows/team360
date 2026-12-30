import { Component, ElementRef, OnDestroy, OnInit, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { InputTextModule } from 'primeng/inputtext';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { AuthService } from '../auth.service';
import { GoogleIdentity, loadGoogleIdentity } from '../google-identity';
import { MessageService } from 'primeng/api';
import { ToastModule } from 'primeng/toast';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, InputTextModule, ButtonModule, CheckboxModule, ToastModule],
  providers: [MessageService],
  template: `
    <div class="flex min-h-screen bg-slate-50">
      <p-toast></p-toast>
      <div class="hidden lg:flex flex-col flex-1 bg-[#EEF2FC] p-12 lg:p-24 relative overflow-hidden">
        <div class="z-10 max-w-md mt-16">
          <div class="flex items-center gap-2 mb-12">
            <div class="w-8 h-8 bg-blue-700 rounded flex items-center justify-center text-white font-bold text-xl">N</div>
            <span class="font-bold text-xl tracking-tight text-slate-800">NEXUSOPS</span>
          </div>
          
          <div class="inline-flex items-center gap-2 px-3 py-1 bg-blue-100 text-blue-700 text-xs font-semibold rounded-full mb-6">
            <div class="w-1.5 h-1.5 rounded-full bg-blue-600"></div>
            NEXUSOPS PLATFORM
          </div>
          
          <h1 class="text-4xl lg:text-5xl font-bold text-slate-900 leading-tight mb-6 tracking-tight">
            Orchestrate enterprise delivery with total precision.
          </h1>
          <p class="text-slate-600 text-lg leading-relaxed max-w-md">
            Connect requirements, sprint backlogs, timesheets, and capacity in one unified system.
          </p>
        </div>
      </div>
      
      <div class="flex-1 flex flex-col items-center justify-center p-8 bg-white h-screen overflow-y-auto">
        <div class="w-full max-w-[400px]">
          <h2 class="text-3xl font-bold text-slate-900 mb-2">Sign in</h2>
          <p class="text-slate-500 mb-6">{{ googleOn() ? 'Use your company Google account, or your password.' : 'Use your work email (or username) and password.' }}</p>

          @if (notice()) { <div class="mb-4 px-3 py-2 rounded-md border border-sky-200 bg-sky-50 text-sm text-sky-900">{{ notice() }}</div> }
          @if (error()) { <div class="mb-4 px-3 py-2 rounded-md border border-red-200 bg-red-50 text-sm text-red-700" role="alert">{{ error() }}</div> }

          <div [class.hidden]="!googleOn()" class="mb-6">
            <div #googleButton class="flex justify-center min-h-[44px]"></div>
            @if (googleBusy()) { <div class="mt-2 text-center text-sm text-slate-500"><i class="pi pi-spin pi-spinner text-xs"></i> Signing in with Google…</div> }
            <div class="flex items-center gap-3 mt-6 text-xs text-slate-400"><span class="flex-1 h-px bg-slate-200"></span>or<span class="flex-1 h-px bg-slate-200"></span></div>
          </div>

          <form [formGroup]="loginForm" (ngSubmit)="onSubmit()" class="flex flex-col gap-5">
            <div class="flex flex-col gap-1.5">
              <label for="login" class="text-sm font-semibold text-slate-700">Email or username</label>
              <input id="login" pInputText type="text" formControlName="email" autocomplete="username" autofocus class="w-full p-inputtext-sm bg-slate-50" placeholder="name@company.com" />
            </div>
            <div class="flex flex-col gap-1.5">
              <label for="password" class="text-sm font-semibold text-slate-700">Password</label>
              <input id="password" pInputText type="password" formControlName="password" autocomplete="current-password" class="w-full p-inputtext-sm bg-slate-50" />
              <span class="text-xs text-slate-400">Forgot it? Ask an administrator to set a new one in Administration → Users.</span>
            </div>
            <div class="flex items-center gap-2">
              <p-checkbox formControlName="remember" [binary]="true" inputId="rememberMe"></p-checkbox>
              <label for="rememberMe" class="text-sm text-slate-600">Keep me signed in for 30 days <span class="text-slate-400">(otherwise 12 hours)</span></label>
            </div>
            <button type="submit" [disabled]="isLoading" class="w-full mt-2 py-3 bg-[#311b92] text-white font-semibold rounded-md border-none hover:bg-[#4527a0] transition-all flex justify-center items-center gap-2 disabled:opacity-60">
              <i *ngIf="isLoading" class="pi pi-spin pi-spinner"></i>
              <span>{{ isLoading ? 'Signing in…' : 'Sign in' }}</span>
            </button>
          </form>
          <div class="mt-8 text-center text-sm text-slate-500">
            New here? Ask an administrator to invite you.
          </div>
        </div>
      </div>
    </div>
  `,
  styles: []
})
export class LoginComponent implements OnInit, OnDestroy {
  googleOn = signal(false);
  googleBusy = signal(false);
  private googleButton = viewChild.required<ElementRef<HTMLElement>>('googleButton');
  private google: GoogleIdentity | null = null;
  private destroyed = false;
  error = signal<string | null>(null);
  notice = signal<string | null>(null);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  loginForm: FormGroup;
  isLoading = false;
  private authService = inject(AuthService);
  private messageService = inject(MessageService);

  constructor(private fb: FormBuilder) {
    this.loginForm = this.fb.group({
      email: ['', Validators.required],
      password: ['', Validators.required],
      remember: [false]
    });
  }

  ngOnInit() {
    const q = this.route.snapshot.queryParamMap;
    if (q.get('expired')) this.notice.set('Your session ended. Sign in again to continue.');
    if (this.authService.isLoggedIn() && !q.get('expired')) { this.router.navigateByUrl(q.get('returnUrl') || '/'); return; }
    this.setUpGoogle();
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.google?.cancel();
  }

  /** Shows the Google button when the server has it configured. Password sign-in keeps working if any of this fails. */
  private async setUpGoogle() {
    try {
      const clientId = await this.authService.googleClientId();
      if (!clientId) return;
      const google = await loadGoogleIdentity();
      if (this.destroyed) return;
      this.google = google;
      const auto = !this.authService.signedOutOnPurpose();
      google.initialize({ client_id: clientId, auto_select: auto, callback: r => this.onGoogle(r.credential) });
      google.renderButton(this.googleButton().nativeElement, { theme: 'outline', size: 'large', text: 'signin_with', width: 400 });
      this.googleOn.set(true);
      if (auto) google.prompt();   // offers the account already signed in to this browser
    } catch (e) {
      console.warn('Google sign-in is unavailable', e);
    }
  }

  private async onGoogle(credential: string) {
    if (this.googleBusy()) return;
    this.error.set(null);
    this.googleBusy.set(true);
    try {
      await this.authService.loginWithGoogle(credential, !!this.loginForm.value.remember, this.route.snapshot.queryParamMap.get('returnUrl') || '/');
    } catch (e: unknown) {
      const err = e as { status?: number; error?: { message?: string } };
      this.error.set(err?.status === 0 ? "Can't reach the server. Is the backend running?" : err?.error?.message || 'Google sign-in failed. Try again.');
    } finally {
      this.googleBusy.set(false);
    }
  }

  async onSubmit() {
    this.error.set(null);
    if (this.loginForm.invalid) { this.error.set('Enter your email or username and your password.'); return; }
    this.isLoading = true;
    try {
      const v = this.loginForm.value;
      await this.authService.login({ email: v.email.trim(), password: v.password, remember: !!v.remember }, this.route.snapshot.queryParamMap.get('returnUrl') || '/');
    } catch (e: unknown) {
      const err = e as { status?: number; error?: { message?: string } };
      this.error.set(err?.status === 0 ? "Can't reach the server. Is the backend running?" : err?.error?.message || 'Sign-in failed. Try again.');
      this.loginForm.patchValue({ password: '' });
    } finally {
      this.isLoading = false;
    }
  }
}
