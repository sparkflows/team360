import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MyWorkEvent, MyWorkService } from '../my-work.service';
import * as F from '../my-work-format';

type Filter = 'all' | 'time' | 'comments' | 'status' | 'other';

const FIELD_LABELS: Record<string, string> = {
  status: 'Status', priority: 'Priority', assigneeId: 'Assignee', assigneeName: 'Assignee', dueDate: 'Due', startDate: 'Start',
  estimateHours: 'Estimate', title: 'Title', description: 'Description', type: 'Type', requirementId: 'Requirement',
  requirementCode: 'Requirement', projectId: 'Project', loggedHours: 'Logged'
};

/**
 * My feed: time I logged and comments I wrote (attributed), plus changes to items assigned to me (the activity log
 * doesn't record who made those yet). Window and filter live in the URL.
 */
@Component({
  selector: 'app-activity',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './activity.component.html',
  styleUrls: ['./activity.component.scss']
})
export class ActivityComponent implements OnInit {
  private myWork = inject(MyWorkService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly F = F;
  readonly windows = [7, 14, 30, 90];
  readonly filters: { key: Filter; label: string }[] = [
    { key: 'all', label: 'Everything' }, { key: 'time', label: 'Time logged' }, { key: 'comments', label: 'Comments' },
    { key: 'status', label: 'Status changes' }, { key: 'other', label: 'Other changes' }
  ];

  events = signal<MyWorkEvent[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  days = signal(14);
  filter = signal<Filter>('all');

  private kindOf(e: MyWorkEvent): Filter {
    if (e.kind === 'TIME') return 'time';
    if (e.kind === 'COMMENT') return 'comments';
    if (e.changes && 'status' in e.changes) return 'status';
    return 'other';
  }

  counts = computed(() => {
    const c: Record<Filter, number> = { all: 0, time: 0, comments: 0, status: 0, other: 0 };
    for (const e of this.events()) { c.all++; c[this.kindOf(e)]++; }
    return c;
  });

  groups = computed(() => {
    const f = this.filter();
    const m = new Map<string, MyWorkEvent[]>();
    for (const e of this.events()) {
      if (f !== 'all' && this.kindOf(e) !== f) continue;
      const d = e.at.slice(0, 10);
      m.set(d, [...(m.get(d) ?? []), e]);
    }
    return [...m].map(([date, events]) => ({
      date, events, hours: events.filter(e => e.kind === 'TIME').reduce((s, e) => s + (e.hours ?? 0), 0)
    }));
  });

  stats = computed(() => {
    const ev = this.events();
    const time = ev.filter(e => e.kind === 'TIME');
    const loggedDays = new Set(time.map(e => e.at.slice(0, 10)));
    // Weekdays in the window, up to today.
    let workdays = 0;
    const today = F.todayIso();
    for (let n = 0; n < this.days(); n++) {
      const d = F.addDays(today, -n);
      const dow = F.parseDate(d).getDay();
      if (dow !== 0 && dow !== 6) workdays++;
    }
    return {
      hours: time.reduce((s, e) => s + (e.hours ?? 0), 0),
      comments: ev.filter(e => e.kind === 'COMMENT').length,
      finished: ev.filter(e => (e.changes?.['status'] as { to?: unknown } | undefined)?.to === 'Done').length,
      loggedDays: [...loggedDays].filter(d => { const w = F.parseDate(d).getDay(); return w !== 0 && w !== 6; }).length,
      workdays
    };
  });

  async ngOnInit() {
    const p = this.route.snapshot.queryParamMap;
    const d = Number(p.get('days'));
    if (this.windows.includes(d)) this.days.set(d);
    const f = p.get('filter') as Filter | null;
    if (f && this.filters.some(x => x.key === f)) this.filter.set(f);
    await this.load();
  }

  async load() {
    this.loadError.set(null);
    try {
      this.events.set(await this.myWork.activity(this.days()));
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load your activity.'));
    } finally {
      this.loading.set(false);
    }
  }

  async setDays(d: number) {
    this.days.set(d);
    this.syncUrl();
    this.loading.set(true);
    await this.load();
  }

  setFilter(f: Filter) {
    this.filter.set(f);
    this.syncUrl();
  }

  private syncUrl() {
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { days: this.days() === 14 ? null : this.days(), filter: this.filter() === 'all' ? null : this.filter() }
    });
  }

  icon(e: MyWorkEvent) {
    switch (this.kindOf(e)) {
      case 'time': return { icon: 'pi-clock', cls: 'bg-indigo-50 text-indigo-600 border-indigo-100' };
      case 'comments': return { icon: 'pi-comment', cls: 'bg-sky-50 text-sky-600 border-sky-100' };
      case 'status': return (e.changes?.['status'] as { to?: unknown })?.to === 'Done'
        ? { icon: 'pi-check', cls: 'bg-emerald-50 text-emerald-600 border-emerald-100' }
        : (e.changes?.['status'] as { to?: unknown })?.to === 'Blocked'
          ? { icon: 'pi-ban', cls: 'bg-red-50 text-red-600 border-red-100' }
          : { icon: 'pi-sync', cls: 'bg-violet-50 text-violet-600 border-violet-100' };
      default: return { icon: e.kind.includes('DEPENDENCY') ? 'pi-link' : e.kind.includes('CREATED') ? 'pi-plus' : 'pi-pencil', cls: 'bg-slate-50 text-slate-500 border-slate-200' };
    }
  }

  label(e: MyWorkEvent) {
    switch (e.kind) {
      case 'TIME': return 'Time logged';
      case 'COMMENT': return 'Comment';
      default: return e.kind.replace(/^WORK_ITEM_/, '').replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase());
    }
  }

  /** Short "Field: from → to" lines; long text fields just say they changed. */
  changeLines(e: MyWorkEvent) {
    if (!e.changes) return [];
    return Object.entries(e.changes).filter(([k]) => k !== 'assigneeId' || !('assigneeName' in e.changes!)).map(([k, v]) => {
      const name = FIELD_LABELS[k] ?? k;
      if (k === 'description') return `${name} changed`;
      const show = (x: unknown) => x == null || x === '' ? '—' : String(x).length > 40 ? String(x).slice(0, 37) + '…' : String(x);
      return `${name}: ${show(v?.from)} → ${show(v?.to)}`;
    });
  }

  dayHeading(iso: string) {
    const today = F.todayIso();
    if (iso === today) return 'Today';
    if (iso === F.addDays(today, -1)) return 'Yesterday';
    return F.longDate(iso);
  }
}
