import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { HmPipe } from '../../components/hm/hm.pipe';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { WorkItem, WorkItemsService } from '../../work-items/work-items.service';
import { CalendarEvent, CalendarsService, EVENT_TYPES, EventInput, WorkingCalendar, typeClass, typeIcon, typeLabel } from './calendars.service';
import * as M from './calendar-model';
import { LeavePanelComponent } from './leave-panel.component';
import { errorMessage } from '../../my-work/my-work-format';

import { AuthService } from '../../auth/auth.service';
type View = 'list' | 'month' | 'year';
const HORIZON_DAYS = 90;

/**
 * Organisation calendar: holidays, closures, code freezes and sprints from /api/global-events, with what they mean for
 * work: working days lost, open items due during a freeze or on a day off, and real core-hours overlap across the
 * working calendars' time zones. View, month and filters live in the URL.
 */
@Component({
  selector: 'app-calendars',
  standalone: true,
  imports: [HmPipe, CommonModule, FormsModule, RouterModule, LeavePanelComponent],
  templateUrl: './calendars.component.html'
})
export class CalendarsComponent implements OnInit {
  readonly auth = inject(AuthService);
  private cal = inject(CalendarsService);
  private workItems = inject(WorkItemsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly M = M;
  readonly EVENT_TYPES = EVENT_TYPES;
  readonly typeClass = typeClass;
  readonly typeIcon = typeIcon;
  readonly typeLabel = typeLabel;
  readonly weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  today = M.todayIso();
  events = signal<CalendarEvent[]>([]);
  calendars = signal<WorkingCalendar[]>([]);
  items = signal<WorkItem[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  error = signal<string | null>(null);
  busy = signal<string | null>(null);
  confirmDelete = signal<string | null>(null);

  view = signal<View>('list');
  month = signal(this.today.slice(0, 7));   // yyyy-MM for the month view
  q = signal('');
  year = signal('');
  region = signal('');
  type = signal('');
  showPast = signal(false);

  // dialog
  dialogOpen = signal(false);
  editing = signal<CalendarEvent | null>(null);
  form = signal<EventInput>(this.blankForm());

  private sorted = computed(() => [...this.events()].sort((a, b) => M.start(a).localeCompare(M.start(b)) || a.title.localeCompare(b.title)));
  years = computed(() => [...new Set(this.events().flatMap(e => [M.start(e).slice(0, 4), M.end(e).slice(0, 4)]))].sort());
  regions = computed(() => [...new Set(this.events().map(e => e.region || 'Global'))].sort());

  filtered = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.sorted().filter(e => (!q || e.title.toLowerCase().includes(q) || (e.impact ?? '').toLowerCase().includes(q))
      && (!this.year() || M.start(e).startsWith(this.year()) || M.end(e).startsWith(this.year()))
      && (!this.region() || (e.region || 'Global') === this.region())
      && (!this.type() || e.type === this.type()));
  });
  /** List view: upcoming/current first; past ones only on request. */
  listEvents = computed(() => this.filtered().filter(e => this.showPast() || M.end(e) >= this.today));
  pastCount = computed(() => this.filtered().filter(e => M.end(e) < this.today).length);
  listGroups = computed(() => {
    const m = new Map<string, CalendarEvent[]>();
    for (const e of this.listEvents()) m.set(M.start(e).slice(0, 7), [...(m.get(M.start(e).slice(0, 7)) ?? []), e]);
    return [...m].map(([ym, events]) => ({ ym, label: M.fmt(ym + '-01', { month: 'long', year: 'numeric' }), events }));
  });

  // ---------- impact ----------
  private horizonEnd = computed(() => M.addDays(this.today, HORIZON_DAYS));
  private openDue = computed(() => this.items().filter(i => i.status !== 'Done' && i.dueDate));

  /** Weekdays in the next 90 days covered by a holiday or closure (any region), and how many are Global. */
  daysOff = computed(() => {
    const all = new Set<string>(), global = new Set<string>();
    for (const e of this.events()) {
      if (e.type !== 'holiday' && e.type !== 'closure') continue;
      const from = M.start(e) > this.today ? M.start(e) : this.today, to = M.end(e) < this.horizonEnd() ? M.end(e) : this.horizonEnd();
      for (const d of M.eachDay(from, to)) {
        if (M.isWeekend(d)) continue;
        all.add(d);
        if ((e.region || 'Global') === 'Global') global.add(d);
      }
    }
    return { all: all.size, global: global.size };
  });

  /** Open work due inside an upcoming/active freeze, or on a holiday/closure day. */
  conflicts = computed(() => {
    const out: { item: WorkItem; event: CalendarEvent; kind: string }[] = [];
    const relevant = this.events().filter(e => e.type !== 'sprint' && M.end(e) >= this.today && M.start(e) <= this.horizonEnd());
    for (const i of this.openDue()) {
      for (const e of relevant) {
        if (!M.covers(e, i.dueDate!)) continue;
        out.push({ item: i, event: e, kind: e.type === 'freeze' ? 'Due during a code freeze' : `Due on a ${e.type === 'holiday' ? 'holiday' : 'closure'}` });
      }
    }
    return out.sort((a, b) => a.item.dueDate!.localeCompare(b.item.dueDate!));
  });
  conflictCount(e: CalendarEvent) { return this.conflicts().filter(c => c.event.id === e.id).length; }

  nextOff = computed(() => this.sorted().find(e => (e.type === 'holiday' || e.type === 'closure') && M.end(e) >= this.today) ?? null);
  nextFreeze = computed(() => this.sorted().find(e => e.type === 'freeze' && M.end(e) >= this.today) ?? null);

  /** Overlap on today, or the next weekday when today is a weekend. */
  overlap = computed(() => {
    let d = this.today;
    while (M.isWeekend(d)) d = M.addDays(d, 1);
    return M.overlapOn(this.calendars(), d);
  });

  // ---------- month & year grids ----------
  monthCells = computed(() => {
    const first = this.month() + '-01';
    const startOffset = (M.parse(first).getDay() + 6) % 7;
    const gridStart = M.addDays(first, -startOffset);
    return Array.from({ length: 42 }, (_, i) => {
      const d = M.addDays(gridStart, i);
      return { date: d, inMonth: d.startsWith(this.month()), today: d === this.today, weekend: M.isWeekend(d),
        events: this.filtered().filter(e => M.covers(e, d)),
        due: this.openDue().filter(it => it.dueDate === d).length };
    });
  });
  monthLabel = computed(() => M.fmt(this.month() + '-01', { month: 'long', year: 'numeric' }));

  yearShown = computed(() => this.year() || this.today.slice(0, 4));
  yearMonths = computed(() => Array.from({ length: 12 }, (_, m) => {
    const ym = `${this.yearShown()}-${String(m + 1).padStart(2, '0')}`;
    const last = M.addDays(M.iso(new Date(+this.yearShown(), m + 1, 1)), -1);
    return { ym, label: M.fmt(ym + '-01', { month: 'long' }),
      events: this.filtered().filter(e => M.start(e) <= last && M.end(e) >= ym + '-01') };
  }));

  async ngOnInit() {
    const p = this.route.snapshot.queryParamMap;
    const v = p.get('view') as View | null;
    if (v === 'list' || v === 'month' || v === 'year') this.view.set(v);
    const mo = p.get('month');
    if (mo && /^\d{4}-\d{2}$/.test(mo)) this.month.set(mo);
    this.q.set(p.get('q') ?? '');
    this.year.set(p.get('year') ?? '');
    this.region.set(p.get('region') ?? '');
    this.type.set(p.get('type') ?? '');
    await this.load();
  }

  async load() {
    const [ev, cals, items] = await Promise.allSettled([this.cal.events(), this.cal.workingCalendars(), this.workItems.list()]);
    if (ev.status === 'fulfilled') { this.events.set(ev.value); this.loadError.set(null); }
    else this.loadError.set(errorMessage(ev.reason, 'Could not load calendar events.'));
    if (cals.status === 'fulfilled') this.calendars.set(cals.value);
    if (items.status === 'fulfilled') this.items.set(items.value);
    this.loading.set(false);
  }

  scrollToLeave() { document.getElementById('leave')?.scrollIntoView({ behavior: 'smooth' }); }

  setView(v: View) { this.view.set(v); this.sync(); }
  setFilter(key: 'q' | 'year' | 'region' | 'type', v: string) {
    ({ q: this.q, year: this.year, region: this.region, type: this.type })[key].set(v);
    this.sync();
  }
  shiftMonth(n: number) {
    const [y, m] = this.month().split('-').map(Number);
    const d = new Date(y, m - 1 + n, 1);
    this.month.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    this.sync();
  }
  thisMonth() { this.month.set(this.today.slice(0, 7)); this.sync(); }
  openMonth(ym: string) { this.month.set(ym); this.setView('month'); }

  private sync() {
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: {
      view: this.view() === 'list' ? null : this.view(), month: this.view() === 'month' && this.month() !== this.today.slice(0, 7) ? this.month() : null,
      q: this.q() || null, year: this.year() || null, region: this.region() || null, type: this.type() || null
    } });
  }

  // ---------- add / edit / delete ----------
  private blankForm(): EventInput {
    return { title: '', type: 'holiday', startDate: M.todayIso(), endDate: M.todayIso(), region: 'Global', impact: null };
  }

  openNew(date?: string) {
    if (!this.auth.can('Calendars', 'create')) return;
    this.editing.set(null);
    const f = this.blankForm();
    if (date) { f.startDate = date; f.endDate = date; }
    this.form.set(f);
    this.error.set(null);
    this.confirmDelete.set(null);
    this.dialogOpen.set(true);
  }

  openEdit(e: CalendarEvent) {
    this.editing.set(e);
    this.form.set({ title: e.title, type: e.type, startDate: M.start(e), endDate: M.end(e), region: e.region || 'Global', impact: e.impact });
    this.error.set(null);
    this.confirmDelete.set(null);
    this.dialogOpen.set(true);
  }

  patch(changes: Partial<EventInput>) {
    const f = { ...this.form(), ...changes };
    if (changes.startDate && f.endDate < changes.startDate) f.endDate = changes.startDate;   // keep the range valid as you pick
    this.form.set(f);
  }

  async save() {
    const f = this.form();
    if (!f.title.trim()) { this.error.set('Give the event a title.'); return; }
    if (!f.startDate || !f.endDate) { this.error.set('Pick the dates.'); return; }
    if (f.endDate < f.startDate) { this.error.set("The end date can't be before the start."); return; }
    const body: EventInput = { ...f, title: f.title.trim(), region: f.region.trim() || 'Global', impact: f.impact?.trim() || null };
    const e = this.editing();
    const ok = await this.run('save', () => e ? this.cal.update(e.id, body) : this.cal.create(body));
    if (ok) this.dialogOpen.set(false);
  }

  async remove(e: CalendarEvent) {
    if (this.confirmDelete() !== e.id) { this.confirmDelete.set(e.id); return; }
    const ok = await this.run('del:' + e.id, () => this.cal.delete(e.id));
    if (ok) { this.confirmDelete.set(null); if (this.editing()?.id === e.id) this.dialogOpen.set(false); }
  }

  private async run(what: string, action: () => Promise<unknown>) {
    this.busy.set(what);
    this.error.set(null);
    try {
      await action();
      this.events.set(await this.cal.events());
      return true;
    } catch (err) {
      this.error.set(errorMessage(err));
      return false;
    } finally {
      this.busy.set(null);
    }
  }

  range(e: CalendarEvent) {
    const s = M.start(e), en = M.end(e);
    return s === en ? M.fmt(s, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
      : `${M.fmt(s, { month: 'short', day: 'numeric' })} – ${M.fmt(en, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  }
  length(e: CalendarEvent) {
    const days = M.diffDays(M.start(e), M.end(e)) + 1, wd = M.workingDaysIn(e);
    return `${days} ${days === 1 ? 'day' : 'days'}${wd !== days ? ` · ${wd} working` : ''}`;
  }
}
