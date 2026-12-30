import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { WorkItemsService } from '../../work-items/work-items.service';
import { MyWorkItem, MyWorkService } from '../my-work.service';
import * as F from '../my-work-format';

type Range = 'week' | '7' | '30' | '90' | 'all';

/** Items assigned to me that are Done, grouped by the day they finished, with effort vs estimate. Range in the URL. */
@Component({
  selector: 'app-completed',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './completed.component.html',
  styleUrls: ['./completed.component.scss']
})
export class CompletedComponent implements OnInit {
  private myWork = inject(MyWorkService);
  private workItems = inject(WorkItemsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly F = F;
  readonly Math = Math;
  readonly ranges: { key: Range; label: string }[] = [
    { key: 'week', label: 'This week' }, { key: '7', label: 'Last 7 days' }, { key: '30', label: 'Last 30 days' },
    { key: '90', label: 'Last 90 days' }, { key: 'all', label: 'All time' }
  ];

  items = signal<MyWorkItem[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  busy = signal<string | null>(null);
  error = signal<{ id: string; message: string } | null>(null);
  range = signal<Range>('30');

  private since = computed(() => {
    const today = F.todayIso();
    const r = this.range();
    return r === 'week' ? F.mondayOf(today) : r === 'all' ? '0000-01-01' : F.addDays(today, -(Number(r) - 1));
  });

  done = computed(() => this.items()
    .filter(i => i.status === 'Done' && i.completedAt && i.completedAt.slice(0, 10) >= this.since())
    .sort((a, b) => b.completedAt!.localeCompare(a.completedAt!)));

  groups = computed(() => {
    const m = new Map<string, MyWorkItem[]>();
    for (const i of this.done()) {
      const d = i.completedAt!.slice(0, 10);
      m.set(d, [...(m.get(d) ?? []), i]);
    }
    return [...m].map(([date, items]) => ({ date, items, hours: items.reduce((s, i) => s + (i.loggedHours ?? 0), 0) }));
  });

  stats = computed(() => {
    const d = this.done();
    const withLead = d.filter(i => i.createdAt);
    const leadDays = withLead.length
      ? withLead.reduce((s, i) => s + (new Date(i.completedAt!).getTime() - new Date(i.createdAt!).getTime()) / 86_400_000, 0) / withLead.length
      : null;
    const both = d.filter(i => (i.estimateHours ?? 0) > 0 && (i.loggedHours ?? 0) > 0);
    const est = both.reduce((s, i) => s + i.estimateHours!, 0), logged = both.reduce((s, i) => s + i.loggedHours!, 0);
    return {
      count: d.length,
      hours: d.reduce((s, i) => s + (i.loggedHours ?? 0), 0),
      leadDays,
      accuracy: both.length ? { ratio: logged / est, within: both.filter(i => Math.abs(i.loggedHours! / i.estimateHours! - 1) <= 0.2).length, of: both.length } : null,
      onTime: d.filter(i => i.dueDate).length
        ? { met: d.filter(i => i.dueDate && i.completedAt!.slice(0, 10) <= i.dueDate).length, of: d.filter(i => i.dueDate).length } : null
    };
  });

  async ngOnInit() {
    const r = this.route.snapshot.queryParamMap.get('range') as Range | null;
    if (r && this.ranges.some(x => x.key === r)) this.range.set(r);
    await this.load();
  }

  async load() {
    try {
      this.items.set(await this.myWork.items());
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load your completed work.'));
    } finally {
      this.loading.set(false);
    }
  }

  setRange(r: Range) {
    this.range.set(r);
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { range: r === '30' ? null : r } });
  }

  async reopen(item: MyWorkItem) {
    this.busy.set(item.id);
    this.error.set(null);
    try {
      await this.workItems.changeStatus(item.id, 'In Progress');
      await this.load();
    } catch (err) {
      this.error.set({ id: item.id, message: F.errorMessage(err) });
    } finally {
      this.busy.set(null);
    }
  }

  /** Logged vs estimate as "+25%" / "-10%" / "on estimate". */
  variance(i: MyWorkItem): { text: string; cls: string } | null {
    if (!i.estimateHours || i.loggedHours == null) return null;
    const pct = Math.round((i.loggedHours / i.estimateHours - 1) * 100);
    if (Math.abs(pct) <= 5) return { text: 'on estimate', cls: 'text-emerald-600' };
    return { text: `${pct > 0 ? '+' : ''}${pct}%`, cls: pct > 20 ? 'text-red-600' : pct < -20 ? 'text-amber-600' : 'text-slate-500' };
  }

  leadTime(i: MyWorkItem) {
    if (!i.createdAt || !i.completedAt) return null;
    const days = (new Date(i.completedAt).getTime() - new Date(i.createdAt).getTime()) / 86_400_000;
    return days < 1 ? `${Math.max(1, Math.round(days * 24))}h` : `${+days.toFixed(1)}d`;
  }

  dayHeading(iso: string) {
    const today = F.todayIso();
    if (iso === today) return 'Today';
    if (iso === F.addDays(today, -1)) return 'Yesterday';
    return F.longDate(iso);
  }

  exportCsv() {
    const esc = (v: unknown) => {
      const s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [['Code', 'Title', 'Project', 'Type', 'Priority', 'Completed', 'Due', 'Estimate (h)', 'Logged (h)']]
      .concat(this.done().map(i => [i.code, i.title, i.projectName || i.projectCode || '', i.type, i.priority,
        i.completedAt!.slice(0, 10), i.dueDate ?? '', i.estimateHours?.toString() ?? '', (i.loggedHours ?? 0).toString()]));
    const blob = new Blob([rows.map(r => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `completed-work-${this.range()}-${F.todayIso()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
}
