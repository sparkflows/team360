import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { hours as fmtHours } from '../my-work/my-work-format';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { DashProject, Dashboard, DashboardService, DashUpcoming } from './dashboard.service';
import * as F from '../my-work/my-work-format';
import { AuthService } from '../auth/auth.service';

/**
 * Home dashboard: what's waiting on me, portfolio health, work status, this week's hours vs capacity (after holidays
 * and approved leave), who's out, the next two weeks and recent project activity. One snapshot from /api/dashboard.
 */
@Component({
  selector: 'app-home-dashboard',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './dashboard.component.html'
})
export class HomeDashboardComponent implements OnInit {
  private api = inject(DashboardService);
  readonly auth = inject(AuthService);
  readonly F = F;

  data = signal<Dashboard | null>(null);
  loading = signal(true);
  refreshing = signal(false);
  error = signal<string | null>(null);

  greeting = computed(() => {
    const h = new Date().getHours();
    const first = (this.data()?.meName ?? '').split(' ')[0];
    const name = first ? first.charAt(0).toUpperCase() + first.slice(1) : '';
    return `${h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'}${name ? ', ' + name : ''}`;
  });

  /** Attention cards, only those the active role can act on; zero counts render as "all clear". */
  attention = computed(() => {
    const a = this.data()?.attention;
    if (!a) return [];
    const lastWeek = F.addDays(this.data()!.weekStart, -7);
    const me = this.auth.user();
    return [
      ...(!me?.canApproveLeave ? [] : [{ label: 'Leave to approve', text: null as string | null, n: a.leaveToApprove, link: '/leave', query: {}, icon: 'pi-user-minus', tone: 'amber' }]),
      ...(!me?.canApproveTimesheets ? [] : [{ label: 'Timesheets to approve', text: null as string | null, n: a.timesheetsToApprove, link: '/timesheets/manager-approval', query: {}, icon: 'pi-clock', tone: 'amber' }]),
      { label: 'My overdue items', text: null as string | null, n: a.myOverdue, link: '/my-work/tasks', query: {}, icon: 'pi-exclamation-circle', tone: 'red' },
      { label: 'My blocked items', text: null as string | null, n: a.myBlocked, link: '/my-work/blocked', query: {}, icon: 'pi-ban', tone: 'red' },
      // Only for roles that submit timesheets.
      ...(!this.auth.can('Timesheets', 'edit') ? [] : [{ label: 'Last week\'s timesheet', n: a.myTimesheetLastWeek === 'Not submitted' || a.myTimesheetLastWeek === 'Rejected' ? 1 : 0,
        text: a.myTimesheetLastWeek as string | null, link: '/timesheets/submit', query: { week: lastWeek }, icon: 'pi-send', tone: 'amber' }])
    ];
  });
  attentionTotal = computed(() => this.attention().reduce((s, x) => s + x.n, 0));

  atRisk = computed(() => (this.data()?.projects ?? []).filter(p => p.flags.some(f => f !== 'Unassigned work')));
  workBar = computed(() => {
    const w = this.data()?.work;
    if (!w || !w.open) return [];
    const other = w.open - w.toDo - w.inProgress - w.inReview - w.blockedStatus;
    return [
      { label: 'To Do', n: w.toDo, cls: 'bg-slate-300' },
      { label: 'In Progress', n: w.inProgress, cls: 'bg-indigo-500' },
      { label: 'In Review', n: w.inReview, cls: 'bg-violet-400' },
      { label: 'Blocked', n: w.blockedStatus, cls: 'bg-red-500' },
      { label: 'Other', n: Math.max(0, other), cls: 'bg-slate-200' }
    ].filter(x => x.n > 0).map(x => ({ ...x, pct: x.n / w.open * 100 }));
  });

  upcomingGroups = computed(() => {
    const m = new Map<string, DashUpcoming[]>();
    for (const u of this.data()?.upcoming ?? []) {
      const key = u.date < (this.data()?.today ?? '') ? this.data()!.today : u.date;   // ongoing → today
      m.set(key, [...(m.get(key) ?? []), u]);
    }
    return [...m].map(([date, items]) => ({ date, items }));
  });

  async ngOnInit() { await this.load(); }

  async load() {
    this.refreshing.set(true);
    try {
      this.data.set(await this.api.get());
      this.error.set(null);
    } catch (err) {
      this.error.set(F.errorMessage(err, 'Could not load the dashboard.'));
    } finally {
      this.loading.set(false);
      this.refreshing.set(false);
    }
  }

  pct(n: number, d: number) { return d ? Math.round(n / d * 100) : 0; }
  hours(h: number) { return fmtHours(h); }
  money(n: number) { return n.toLocaleString(undefined, { maximumFractionDigits: 0 }); }
  budgetPct(p: DashProject) { return p.budget ? Math.round(p.spent / p.budget * 100) : null; }
  flagClass(f: string) {
    return f === 'Over budget' || f === 'Overdue work' ? 'bg-red-50 text-red-700 border-red-200'
      : f === 'Past end date' || f === 'Blocked work' ? 'bg-orange-50 text-orange-700 border-orange-200'
      : 'bg-amber-50 text-amber-700 border-amber-200';
  }
  kindIcon(k: string) {
    return ({ holiday: 'pi-sun text-emerald-600', closure: 'pi-building text-amber-600', freeze: 'pi-lock text-red-600',
      sprint: 'pi-flag text-indigo-600', leave: 'pi-user-minus text-sky-600', due: 'pi-check-square text-slate-500' } as Record<string, string>)[k] ?? 'pi-calendar';
  }
  subline(u: DashUpcoming) {
    return [u.detail, u.endDate && u.endDate !== u.date ? `until ${F.shortDate(u.endDate)}` : ''].filter(Boolean).join(' · ');
  }
  dayLabel(d: string) {
    const t = this.data()?.today ?? F.todayIso();
    return d === t ? 'Today' : d === F.addDays(t, 1) ? 'Tomorrow' : F.shortDate(d);
  }
  ago(at: string) {
    const mins = Math.round((Date.now() - new Date(at).getTime()) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
    return `${Math.round(mins / 1440)}d ago`;
  }
  toneClass(tone: string, n: number) {
    if (!n) return 'bg-white border-slate-200';
    return tone === 'red' ? 'bg-red-50/60 border-red-200 hover:border-red-300' : 'bg-amber-50/60 border-amber-200 hover:border-amber-300';
  }
}
