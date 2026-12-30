import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DurationInputComponent, clockHours, durationProblem, parseDuration } from '../../components/duration-input/duration-input.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivitySelectComponent } from '../activity-select.component';
import { WorkActivitiesService } from '../work-activities.service';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MyWorkItem, MyWorkService } from '../../my-work/my-work.service';
import { STATUS_CLASS, TimesheetLine, TimesheetRow, TimesheetsService, WeekView, leaveRows } from '../timesheets.service';
import { WorkItem, WorkItemsService } from '../../work-items/work-items.service';
import * as F from '../ts-format';
import { AuthService } from '../../auth/auth.service';
import { GeneralActivitiesService, GeneralActivity } from '../general-activities.service';

/** A row with no time yet (added by hand or copied from last week). */
interface ExtraRow { workItemId: string; code: string; title: string; projectCode: string | null; projectName: string | null;
  projectId: string | null; activityId: string | null; activity: string | null; }
/** What makes a grid row: a work item and, if its project uses them, an activity. */
type RowRef = { workItemId: string; activityId: string | null };
const sameRow = (a: RowRef, b: RowRef) => a.workItemId === b.workItemId && (a.activityId ?? '') === (b.activityId ?? '');

/**
 * Item × day grid for my week, a row per activity when the project uses them. Each cell is my total for that row that day: editing it replaces the day's entries
 * with one (notes kept); the pencil on a cell opens its entries to edit or delete one by one. Locked weeks and
 * future days are read-only. Week in the URL (?week=).
 */
@Component({
  selector: 'app-weekly',
  standalone: true,
  imports: [ActivitySelectComponent, DurationInputComponent, CommonModule, FormsModule, RouterModule],
  templateUrl: './weekly.component.html',
  styleUrls: ['./weekly.component.scss']
})
export class WeeklyComponent implements OnInit {
  /** Submitting, recalling and the week grid need Edit on Timesheets; logging time only needs My Work. */
  readonly auth = inject(AuthService);
  mayEdit = computed(() => this.auth.can('Timesheets', 'edit'));
  private timesheets = inject(TimesheetsService);
  private myWork = inject(MyWorkService);
  private general = inject(GeneralActivitiesService);
  private workItems = inject(WorkItemsService);
  readonly acts = inject(WorkActivitiesService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly F = F;
  readonly clockHours = clockHours;
  readonly STATUS_CLASS = STATUS_CLASS;

  today = F.todayIso();
  weekStart = signal(F.mondayOf(this.today));
  week = signal<WeekView | null>(null);
  items = signal<MyWorkItem[]>([]);
  extra = signal<ExtraRow[]>([]);
  /** All general activities (archived too, so their past time is still grouped with them). */
  activities = signal<GeneralActivity[]>([]);
  generalIds = computed(() => new Set(this.activities().map(a => a.id)));
  loading = signal(true);
  loadError = signal<string | null>(null);
  saving = signal<string | null>(null);   // "itemId:dayIndex"
  error = signal<string | null>(null);
  notice = signal<string | null>(null);
  addItem = signal('');
  showEstimates = signal(false);

  /** Approved leave as read-only rows (changed on the Leave tab, not here). */
  leave = computed(() => this.week() ? leaveRows(this.week()!) : []);
  dates = computed(() => Array.from({ length: 7 }, (_, i) => F.addDays(this.weekStart(), i)));
  locked = computed(() => !!this.week()?.locked || !this.mayEdit());
  /** Sheet rows plus added rows that don't have time yet. */
  rows = computed<(TimesheetRow | (ExtraRow & { extra: true }))[]>(() => {
    const rows: (TimesheetRow | (ExtraRow & { extra: true }))[] = [...(this.week()?.rows ?? [])];
    for (const x of this.extra()) if (!rows.some(r => sameRow(r, x))) rows.push({ ...x, extra: true });
    return rows;
  });
  /** Project rows: everything that isn't a general activity. */
  workRows = computed(() => this.rows().filter(r => !this.generalIds().has(r.workItemId)));
  /** General activities with time this week or added with "Add row" (none are shown by default). */
  generalRows = computed(() => this.rows().filter(r => this.generalIds().has(r.workItemId)));
  /** Every open work item (not just mine), so time can go on something I'm not assigned to. */
  allItems = signal<WorkItem[]>([]);
  /** Row picker options: my open items first, then other open items. */
  private pickable = computed(() => {
    const mine = this.items().filter(i => i.status !== 'Done')
      .map(i => ({ id: i.id, code: i.code, title: i.title + (i.team ? ' (team)' : ''), projectCode: i.projectCode, projectName: i.projectName, projectId: i.projectId as string | null }));
    const mineIds = new Set(mine.map(m => m.id));
    const others = this.allItems().filter(i => i.id && i.status !== 'Done' && !mineIds.has(i.id))
      .map(i => ({ id: i.id!, code: i.code ?? '', title: i.title, projectCode: i.projectCode ?? null, projectName: i.projectName ?? null, projectId: i.projectId ?? null }));
    const general = this.activities().filter(a => a.active)
      .map(a => ({ id: a.id, code: a.code, title: a.title, projectCode: null, projectName: null, projectId: null }));
    return { mine, others, general };
  });
  /**
   * Options for a work item picker. Adding a row offers items not on the grid yet; changing a row's item also offers
   * items that only have an empty row (the time lands there). The row's own item stays listed, and so do items whose
   * project uses activities: they can have a row per activity.
   */
  options(currentId: string | null) {
    const taken = currentId === null ? this.rows() : (this.week()?.rows ?? []);
    const free = (i: { id: string; projectId: string | null }) => i.id === currentId || this.acts.choices(i.projectId).length > 0 || !taken.some(r => r.workItemId === i.id);
    const p = this.pickable();
    return { mine: p.mine.filter(free), others: p.others.filter(free), general: p.general.filter(free) };
  }
  private info(id: string): ExtraRow | null {
    const p = this.pickable();
    const i = [...p.mine, ...p.others, ...p.general].find(x => x.id === id);
    return i ? { workItemId: i.id, code: i.code, title: i.title, projectCode: i.projectCode, projectName: i.projectName, projectId: i.projectId, activityId: null, activity: null } : null;
  }

  key(r: RowRef) { return r.workItemId + '|' + (r.activityId ?? ''); }
  /** The project whose activities a row can use; null for general activities. */
  projectOf(r: { workItemId: string; projectId?: string | null }) { return this.generalIds().has(r.workItemId) ? null : r.projectId ?? null; }
  needsActivity(r: RowRef & { projectId?: string | null }) { return !r.activityId && this.acts.choices(this.projectOf(r)).length > 0; }
  /** Row whose work item picker is open (its key), "new" for the add-row picker. */
  picking = signal<string | null>(null);
  /** Row waiting for "Remove its time?" confirmation. */
  confirmRemove = signal<string | null>(null);
  rowBusy = signal<string | null>(null);

  async ngOnInit() {
    const w = this.route.snapshot.queryParamMap.get('week');
    if (w && /^\d{4}-\d{2}-\d{2}$/.test(w)) this.weekStart.set(F.mondayOf(w));
    try { this.items.set(await this.myWork.items()); } catch { /* add-row list stays empty */ }
    try { this.activities.set(await this.general.list(true)); } catch { /* no general rows */ }
    try { this.allItems.set(await this.workItems.list()); } catch { /* only my items offered */ }
    await Promise.all([this.load(), this.acts.load()]);
  }

  async load() {
    try {
      this.week.set(await this.timesheets.myWeek(this.weekStart()));
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(F.errorMessage(err, 'Could not load your timesheet.'));
    } finally {
      this.loading.set(false);
    }
  }

  async go(weeks: number | 'now') {
    this.weekStart.set(weeks === 'now' ? F.mondayOf(this.today) : F.addDays(this.weekStart(), weeks * 7));
    this.extra.set([]);
    this.closeDetail();
    this.picking.set(null);
    this.confirmRemove.set(null);
    this.error.set(null);
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { week: this.weekStart() === F.mondayOf(this.today) ? null : this.weekStart() } });
    await this.load();
  }

  cell(row: { workItemId: string } & Partial<TimesheetRow>, i: number) {
    return row.days ? row.days[i] : 0;
  }

  editableDay(i: number) {
    return !this.locked() && this.dates()[i] <= this.today;
  }

  async setCell(row: RowRef & Partial<TimesheetRow>, i: number, input: HTMLInputElement) {
    const parsed = parseDuration(input.value);
    const before = this.cell(row, i);
    const reset = () => { input.value = before ? clockHours(before) : ''; };
    if (parsed == null) { this.error.set(`Couldn't read "${input.value.trim()}". Type 1:30, 1h 30m, 45m or 1.5.`); reset(); return; }
    const value = parsed;
    if (value > 24) { this.error.set('A day can have at most 24 hours on one item.'); reset(); return; }
    if (value > 0 && value < 1 / 60 - 1e-9) { this.error.set('Time must be at least 1 minute.'); reset(); return; }
    if (Math.abs(value - before) < 0.0001) { reset(); return; }   // same time typed differently: show it as h:mm
    const key = this.key(row) + ':' + i;
    this.saving.set(key);
    this.error.set(null);
    try {
      await this.timesheets.setCell(row.workItemId, row.activityId, this.dates()[i], value);
      await this.load();
    } catch (err) {
      this.error.set(F.errorMessage(err));
      reset();
    } finally {
      this.saving.set(null);
    }
  }

  add() {
    const i = this.info(this.addItem());
    if (!i) return;
    if (!this.rows().some(r => sameRow(r, i))) this.extra.update(xs => [...xs, i]);
    this.addItem.set('');
    this.picking.set(null);
  }

  /** A pick in a row's work item picker ("new" = the add-row picker). */
  async pick(current: string, value: string) {
    if (current === 'new') { this.addItem.set(value); this.add(); }
    else {
      const row = this.rows().find(r => this.key(r) === current);
      if (row) await this.changeRow(row, value);
    }
  }

  /** Opens the picker on a new, empty row at the bottom of the grid. */
  startAdd() {
    this.addItem.set('');
    this.confirmRemove.set(null);
    this.picking.set('new');
  }

  removeExtra(r: RowRef) {
    this.extra.update(xs => xs.filter(x => !sameRow(x, r)));
  }

  startPick(r: RowRef) {
    this.confirmRemove.set(null);
    this.moveTo.set(null);
    this.picking.set(this.key(r));
  }

  /**
   * Changes a row's work item. A row with time moves all its entries this week to the new item (server side, one
   * transaction); an empty row is just swapped. When the new item's project uses activities and doesn't have this row's,
   * the picker stays open to ask for one (moveTo).
   */
  async changeRow(r: RowRef, toId: string, activityId?: string) {
    if (!toId || toId === r.workItemId) { this.picking.set(null); return; }
    const choices = this.acts.choices(this.info(toId)?.projectId);
    const activity = activityId ?? choices.find(c => c.id === r.activityId)?.id ?? null;
    if (this.hasTime(r) && choices.length && !activity) { this.moveTo.set(toId); return; }
    this.picking.set(null);
    this.moveTo.set(null);
    if (!this.hasTime(r)) {
      const i = this.info(toId);
      if (i) this.extra.update(xs => xs.map(x => sameRow(x, r) ? i : x).filter((x, n, all) => all.findIndex(y => sameRow(x, y)) === n));
      return;
    }
    const to = { workItemId: toId, activityId: activity };
    await this.rowAction(this.key(r), () => this.timesheets.moveRow(this.weekStart(), r, to));
    if (!this.error()) this.removeExtra(to);
  }

  /** The item picked for a row with time, waiting for its activity. */
  moveTo = signal<string | null>(null);
  moveProject = computed(() => this.moveTo() ? this.info(this.moveTo()!)?.projectId ?? null : null);

  /** Picks a row's activity: an empty row just takes it, a row with time moves its entries to it. */
  async setActivity(r: RowRef, id: string) {
    if (!id || id === r.activityId) return;
    const to = { workItemId: r.workItemId, activityId: id };
    if (!this.hasTime(r)) {
      if (this.rows().some(x => sameRow(x, to))) { this.removeExtra(r); this.notice.set('That activity already has a row.'); return; }
      const row = r as ExtraRow, name = this.acts.choices(row.projectId).find(c => c.id === id)?.name ?? null;
      this.extra.update(xs => xs.map(x => sameRow(x, r) ? { ...x, activityId: id, activity: name } : x));
      return;
    }
    await this.rowAction(this.key(r), () => this.timesheets.moveRow(this.weekStart(), r, to));
    if (!this.error()) this.removeExtra(to);
  }

  /** Removes a row: an empty row just goes away; a row with time needs a second click, then its time is deleted. */
  async removeRow(r: RowRef) {
    if (!this.hasTime(r)) { this.removeExtra(r); return; }
    if (this.confirmRemove() !== this.key(r)) { this.picking.set(null); this.confirmRemove.set(this.key(r)); return; }
    this.confirmRemove.set(null);
    await this.rowAction(this.key(r), () => this.timesheets.clearRow(this.weekStart(), r.workItemId, r.activityId));
    this.removeExtra(r);
  }

  private async rowAction(key: string, action: () => Promise<unknown>) {
    this.rowBusy.set(key);
    this.error.set(null);
    this.notice.set(null);
    try {
      await action();
      await this.load();
    } catch (err) {
      this.error.set(F.errorMessage(err));
    } finally {
      this.rowBusy.set(null);
    }
  }

  hasTime(r: object) { return !this.isExtra(r) && this.rowTotal(r) > 0; }

  /** Adds last week's rows (without hours) that aren't here yet, skipping items that are now Done. */
  async copyLastWeek() {
    this.error.set(null);
    this.notice.set(null);
    try {
      const prev = await this.timesheets.myWeek(F.addDays(this.weekStart(), -7));
      const done = new Set(this.items().filter(i => i.status === 'Done').map(i => i.id));
      const add = prev.rows.filter(r => !done.has(r.workItemId) && r.itemStatus !== 'Done')
        .map(r => {
          // An activity the project has dropped isn't copied; the row then asks for one.
          const c = this.acts.choices(this.projectOf(r)).find(x => x.id === r.activityId);
          return { workItemId: r.workItemId, code: r.code ?? '', title: r.title, projectCode: r.projectCode, projectName: r.projectName, projectId: r.projectId, activityId: c?.id ?? null, activity: c?.name ?? null };
        }).filter((r, i, all) => all.findIndex(x => sameRow(x, r)) === i && !this.rows().some(x => sameRow(x, r)));
      if (!add.length) { this.notice.set('Nothing new to copy: last week\'s open items are already here.'); return; }
      this.notice.set(`Added ${add.length} ${add.length === 1 ? 'row' : 'rows'} from last week.`);
      this.extra.update(xs => [...xs, ...add]);
    } catch (err) {
      this.error.set(F.errorMessage(err));
    }
  }

  // ---------- a cell's entries (edit / delete one by one) ----------
  /** The cell whose entries are open in the dialog. */
  detail = signal<{ workItemId: string; activityId: string | null; date: string; code: string | null; title: string } | null>(null);
  detailLines = computed(() => {
    const d = this.detail();
    return d ? (this.week()?.lines ?? []).filter(l => sameRow(l, d) && l.date === d.date) : [];
  });
  editId = signal<string | null>(null);
  editHours = signal<number | null>(null);
  editNote = signal('');
  editActivity = signal('');
  busy = signal<string | null>(null);
  detailError = signal<string | null>(null);

  openDetail(row: RowRef & { code?: string | null; title: string }, i: number) {
    this.detail.set({ workItemId: row.workItemId, activityId: row.activityId, date: this.dates()[i], code: row.code ?? null, title: row.title });
    this.editId.set(null);
    this.detailError.set(null);
    const lines = this.detailLines();
    if (lines.length === 1) this.startEdit(lines[0]);   // one entry: go straight to editing it
  }

  closeDetail() { this.detail.set(null); this.editId.set(null); }

  startEdit(l: TimesheetLine) {
    if (!l.entryId) return;
    this.editId.set(l.entryId);
    this.editHours.set(l.hours);
    this.editNote.set(l.note ?? '');
    this.editActivity.set(l.activityId ?? '');
    this.detailError.set(null);
  }

  async saveEdit(l: TimesheetLine) {
    const entryId = this.editId(), h = this.editHours();
    if (!entryId) return;
    const problem = durationProblem(h) ?? this.acts.missing(this.projectOf(l), this.editActivity());
    if (problem) { this.detailError.set(problem); return; }
    const ok = await this.runDetail(entryId, () => this.workItems.updateTimeEntry(l.workItemId, entryId, { hours: h!, note: this.editNote().trim() || null, activityId: this.editActivity() || null }));
    if (ok) { this.editId.set(null); if (!this.detailLines().length) this.closeDetail(); }
  }

  async deleteEntry(l: TimesheetLine) {
    if (!l.entryId) return;
    const ok = await this.runDetail(l.entryId, () => this.workItems.deleteTimeEntry(l.workItemId, l.entryId!));
    if (ok && !this.detailLines().length) this.closeDetail();
  }

  private async runDetail(what: string, action: () => Promise<unknown>) {
    this.busy.set(what);
    this.detailError.set(null);
    this.notice.set(null);
    try {
      await action();
      await this.load();
      return true;
    } catch (err) {
      this.detailError.set(F.errorMessage(err));
      return false;
    } finally {
      this.busy.set(null);
    }
  }

  exportCsv() {
    const w = this.week();
    if (w) F.csvDownload(`timesheet-${w.weekStart}.csv`, F.weekCsv(w.weekStart, w.rows));
  }

  isExtra(r: object): boolean { return 'extra' in r; }
  descriptionOf(r: object) { return this.activities().find(a => a.id === (r as ExtraRow).workItemId)?.description ?? ''; }
  rowTotal(r: object) { return (r as TimesheetRow).total ?? 0; }
  asRow(r: object) { return r as TimesheetRow; }
}
