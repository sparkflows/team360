import { Component, OnInit, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../auth/auth.service';
import { errorMessage } from '../../my-work/my-work-format';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';

/**
 * What people are notified about, whether email is set up (that's done on the server), a test email, and where other
 * things that need attention show up.
 */
@Component({
  selector: 'app-admin-notifications',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
  <div class="px-6 py-4 text-slate-800">
    <h1 class="text-2xl font-bold m-0">Notifications</h1>
    <p class="text-slate-500 m-0 text-sm mb-5">People get in-app notifications about new comments, work assigned to them, leave and timesheets. Unread ones can also be emailed.</p>
    <div class="bg-white border border-slate-200 rounded-xl shadow-sm p-5 text-[13px] mb-5">
      <div class="font-bold mb-2">Email</div>
      @if (mail(); as m) {
        @if (m.enabled) {
          <p class="m-0 text-slate-600"><i class="pi pi-check-circle text-emerald-600"></i> On. Sent from <strong>{{ m.from }}</strong> through {{ m.host }}, with links to {{ m.appUrl }}. People can turn their own emails off on their Account page.</p>
          @if (auth.user()?.isAdmin) { <button type="button" (click)="test()" [disabled]="busy()" class="mt-3 px-3 py-1.5 rounded-md border border-slate-200 font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">{{ busy() ? 'Sending…' : 'Send test email' }}</button> }
        } @else {
          <p class="m-0 text-slate-600">Off. To turn it on, set the mail server on the backend (<code>MAIL_HOST</code> and related settings) and restart it. The steps are in <code>docs/email-notifications.md</code>.</p>
        }
      }
      @if (sent()) { <p class="mt-2 mb-0 text-emerald-700 font-semibold" role="status">Sent to {{ sent() }}. Check that it arrived.</p> }
      @if (error()) { <p class="mt-2 mb-0 text-red-700 font-semibold break-words" role="alert">{{ error() }}</p> }
    </div>
    <div class="bg-white border border-slate-200 rounded-xl shadow-sm p-5 text-[13px]">
      <div class="font-bold mb-2">Where people see things that need them today</div>
      <ul class="m-0 pl-5 list-disc text-slate-600 flex flex-col gap-1">
        <li><a routerLink="/notifications" class="font-bold text-indigo-600 hover:underline">Notifications</a>: new comments on work they're doing, have commented on, lead or sponsor; work assigned to them; leave and timesheets to approve, decisions on their own, and a reminder when last week's timesheet isn't submitted. The sidebar shows the unread count.</li>
        <li><a routerLink="/leave" class="font-bold text-indigo-600 hover:underline">Leave</a>: the sidebar badge counts requests waiting for your approval.</li>
        <li><a routerLink="/dashboard" class="font-bold text-indigo-600 hover:underline">Dashboard</a>: "Needs your attention" shows leave and timesheets to approve, your overdue and blocked items, and last week's timesheet.</li>
        <li><a routerLink="/my-work" class="font-bold text-indigo-600 hover:underline">My Work</a>: work assigned to you, what's blocking it, and what's due.</li>
        <li><a routerLink="/timesheets/manager-approval" class="font-bold text-indigo-600 hover:underline">Timesheets → Approvals</a>: submitted timesheets waiting for a decision.</li>
      </ul>
    </div>
  </div>
  `
})
export class NotificationsComponent implements OnInit {
  private http = inject(HttpClient);
  auth = inject(AuthService);
  private api = `${environment.apiUrl}/admin/mail`;

  mail = signal<{ enabled: boolean; host: string; from: string; appUrl: string } | null>(null);
  busy = signal(false);
  sent = signal<string | null>(null);
  error = signal<string | null>(null);

  async ngOnInit() {
    try { this.mail.set(await firstValueFrom(this.http.get<{ enabled: boolean; host: string; from: string; appUrl: string }>(this.api))); }
    catch (e) { this.error.set(errorMessage(e)); }
  }

  async test() {
    this.busy.set(true);
    this.sent.set(null);
    this.error.set(null);
    try { this.sent.set((await firstValueFrom(this.http.post<{ to: string }>(`${this.api}/test`, {}))).to); }
    catch (e) { this.error.set(errorMessage(e)); }
    finally { this.busy.set(false); }
  }
}
