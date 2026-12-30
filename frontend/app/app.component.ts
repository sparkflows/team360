import { Component, DestroyRef, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router, NavigationEnd } from '@angular/router';
import { LeaveService } from './organization/calendars/leave.service';
import { NotificationsService } from './notifications/notifications.service';
import { AuthService } from './auth/auth.service';

@Component({
  selector: 'app-root',
  imports: [CommonModule, RouterModule],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss'
})
export class AppComponent {
  isAuthRoute = false;
  private router = inject(Router);
  private leave = inject(LeaveService);
  auth = inject(AuthService);
  notifications = inject(NotificationsService);

  /** Pending leave requests the signed-in user can approve (sidebar badge). */
  leaveToDecide = this.leave.toDecideCount;

  constructor() {
    this.router.events.subscribe(event => {
      if (event instanceof NavigationEnd) {
        this.isAuthRoute = event.urlAfterRedirects.includes('/login') || event.urlAfterRedirects.startsWith('/accept-invite');
        this.refreshBadges();
      }
    });
    this.refreshBadges();   // first load (also covers a failed first navigation)
    // Others' requests arrive without any navigation here, so poll gently.
    const timer = setInterval(() => this.refreshBadges(), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  initials(n: string) { return n.split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]!.toUpperCase()).join('') || '?'; }

  signOut() { this.auth.logout(); }

  switching = false;
  async switchRole(id: string) {
    if (!id || id === this.auth.user()?.activeRole?.id) return;
    this.switching = true;
    try { await this.auth.switchRole(id); this.leave.refreshCount(); } finally { this.switching = false; }
  }

  /** Show a sidebar group only if its active role can open at least one of its pages. */
  anyVisible(paths: string[]) { return paths.some(p => this.auth.canView(p)); }

  private async refreshBadges() {
    if (this.isAuthRoute || !this.auth.isLoggedIn()) { this.leave.toDecideCount.set(0); this.notifications.unread.set(0); return; }
    const me = await this.auth.me();
    if (me?.modules.length) this.notifications.refreshCount();   // without a role every call is refused
    if (me && this.auth.canView('/leave', me)) this.leave.refreshCount(); else this.leave.toDecideCount.set(0);
  }
}
