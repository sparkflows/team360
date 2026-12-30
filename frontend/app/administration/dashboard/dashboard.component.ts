import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../../my-work/my-work-format';
import { environment } from '../../../environments/environment';

const API = `${environment.apiUrl}/admin/overview`;

interface Check { key: string; severity: 'critical' | 'warning' | 'info'; title: string; detail: string; link: string; linkLabel: string; }
interface Count { label: string; count: number; }
interface Overview {
  today: string;
  users: { total: number; active: number; inactive: number; signedIn7d: number; signedIn30d: number; neverSignedIn: number; stale: number;
    withoutRole: number; withoutTeam: number; withRegion: number };
  config: { roles: number; rolesInUse: number; teams: number; departments: number; companies: number; workItemTypes: number;
    lifecycles: number; statuses: number; workingCalendars: number; skills: number; upcomingEvents: number; admins: number };
  ai: { activeName: string | null; activeModel: string | null; testStatus: string | null; testMessage: string | null; providers: number };
  checks: Check[];
  recentSignIns: { userId: string; name: string; email: string; team: string | null; status: string; lastActive: string }[];
  recentChanges: { area: string; name: string; at: string; link: string }[];
  roleCounts: Count[]; teamCounts: Count[];
  leavePending: number; timesheetsPending: number;
}

/**
 * Administration overview built from stored data: user and access health, configuration inventory, computed checks
 * (each linking to where it's fixed), recent sign-ins and recently changed settings. There's no admin audit log yet,
 * so changes show what changed and when, not who.
 */
@Component({
  selector: 'app-admin-dashboard',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './dashboard.component.html'
})
export class DashboardComponent implements OnInit {
  private http = inject(HttpClient);

  data = signal<Overview | null>(null);
  loading = signal(true);
  refreshing = signal(false);
  error = signal<string | null>(null);

  counts = computed(() => {
    const c = this.data()?.checks ?? [];
    return { critical: c.filter(x => x.severity === 'critical').length, warning: c.filter(x => x.severity === 'warning').length, info: c.filter(x => x.severity === 'info').length };
  });
  maxTeam = computed(() => Math.max(1, ...(this.data()?.teamCounts ?? []).map(t => t.count)));

  async ngOnInit() { await this.load(); }

  async load() {
    this.refreshing.set(true);
    try {
      this.data.set(await firstValueFrom(this.http.get<Overview>(API)));
      this.error.set(null);
    } catch (err) {
      this.error.set(errorMessage(err, 'Could not load the admin overview.'));
    } finally {
      this.loading.set(false);
      this.refreshing.set(false);
    }
  }

  icon(s: Check['severity']) { return s === 'critical' ? 'pi-times-circle text-red-600' : s === 'warning' ? 'pi-exclamation-triangle text-amber-600' : 'pi-info-circle text-sky-600'; }
  box(s: Check['severity']) { return s === 'critical' ? 'border-red-200 bg-red-50/60' : s === 'warning' ? 'border-amber-200 bg-amber-50/50' : 'border-slate-200 bg-white'; }
  initials(n: string) { return n.split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]!.toUpperCase()).join('') || '?'; }
  ago(ts: string) {
    const mins = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
    const d = Math.round(mins / 1440);
    return d < 60 ? `${d}d ago` : new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  pct(n: number, d: number) { return d ? Math.round(n / d * 100) : 0; }
}
