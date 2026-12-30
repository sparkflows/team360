import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router, RouterModule, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../auth/auth.service';
import { TimesheetsService } from './timesheets.service';

/** Tab shell. Shows how many timesheets wait for the caller's approval (refreshed on tab changes and inbox loads). */
@Component({
  selector: 'app-timesheets',
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterModule],
  templateUrl: './timesheets.component.html',
  styleUrls: ['./timesheets.component.scss']
})
export class TimesheetsComponent implements OnInit {
  private timesheets = inject(TimesheetsService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  auth = inject(AuthService);
  pending = this.timesheets.pendingCount;

  ngOnInit() {
    this.refresh();
    this.router.events.pipe(filter(e => e instanceof NavigationEnd), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.refresh());
  }

  private async refresh() {
    const me = await this.auth.me();
    if (!me?.canApproveTimesheets) { this.pending.set(0); return; }   // team leads can look, but nothing waits for them
    try {
      await this.timesheets.inbox();
    } catch {
      this.pending.set(0);   // not signed in / server down: just hide the badge
    }
  }
}
