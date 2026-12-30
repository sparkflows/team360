import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { WorkItem } from '../work-items/work-items.service';
import { AuthService } from '../auth/auth.service';
import { environment } from '../../environments/environment';

const API = `${environment.apiUrl}/timesheets`;

export type TimesheetStatus = 'Draft' | 'Submitted' | 'Approved' | 'Rejected';
export type Classification = 'Billable' | 'CapEx' | 'OpEx' | 'Unclassified' | 'Leave';

/** A day of approved leave counted as time (type: Vacation, Sick leave, Personal leave, Leave). */
export interface LeaveDay { date: string; type: string; hours: number; }

export interface TimesheetLine {
  entryId: string | null; workItemId: string; code: string | null; title: string; projectId: string | null;
  projectCode: string | null; projectName: string | null; date: string; hours: number; note: string | null;
  activityId: string | null; activity: string | null;
}
/** One work item, or one of its activities when the time names one. */
export interface TimesheetRow {
  workItemId: string; code: string | null; title: string; itemStatus: string | null; projectId: string | null;
  projectCode: string | null; projectName: string | null; classification: Classification;
  estimateHours: number | null; itemLoggedHours: number | null;
  /** Mon..Sun */
  days: number[]; total: number; entriesWithoutNote: number; notes: string[];
  activityId: string | null; activity: string | null;
}
export interface TimesheetCheck { key: string; level: 'ok' | 'warn' | 'error'; title: string; detail: string; }
export interface TrailEvent { at: string; action: string; byId: string; byName: string; note?: string; }
export interface WeekView {
  userId: string; userName: string; manager: string | null; weekStart: string; weekEnd: string;
  status: TimesheetStatus; timesheetId: string | null; locked: boolean; fromSnapshot: boolean;
  /** totalHours and standardHours both include approved leave (leaveHours). */
  totalHours: number; standardHours: number; leaveHours: number; leave: LeaveDay[]; byClassification: Record<Classification, number>;
  /** dayOff: holiday/closure title when that weekday is off for the person. */
  /** hours includes leaveHours. */
  days: { date: string; hours: number; weekend: boolean; future: boolean; today: boolean; dayOff: string | null; leaveHours: number }[];
  rows: TimesheetRow[]; lines: TimesheetLine[]; checks: TimesheetCheck[]; canSubmit: boolean;
  submittedAt: string | null; submitNote: string | null; decidedByName: string | null; decidedAt: string | null;
  decisionNote: string | null; trail: TrailEvent[];
}
export interface WeekSummary {
  weekStart: string; weekEnd: string; status: TimesheetStatus; timesheetId: string | null; totalHours: number; entries: number;
  submittedAt: string | null; decidedAt: string | null; decidedByName: string | null;
}
export interface InboxItem {
  id: string; userId: string; userName: string; department: string | null; team: string | null; directReport: boolean;
  weekStart: string; status: TimesheetStatus; totalHours: number; submittedAt: string | null; submitNote: string | null;
  decidedByName: string | null; decidedAt: string | null; decisionNote: string | null; warnings: string[];
  /** The caller may approve, reject or reopen it: they manage the person, or are an administrator. */
  canDecide: boolean;
}
export interface TeamRow {
  userId: string; userName: string; department: string | null; team: string | null; manager: string | null;
  days: number[]; totalHours: number; billableHours: number; status: TimesheetStatus; timesheetId: string | null; exceptions: number;
  /** 40h less this person's days off that week; daysOff like "Mon Diwali". */
  standardHours: number; daysOff: string[];
  /** False when there is nothing to submit: the role can't submit timesheets, or off all week. */
  expected: boolean;
}
export interface TeamWeek {
  weekStart: string; weekEnd: string; standardHours: number; rows: TeamRow[]; departments: string[]; teams: string[];
}
export type Severity = 'critical' | 'warning' | 'info';
export interface TimesheetFinding {
  id: string; severity: Severity; rule: string; userId: string; userName: string; title: string; detail: string;
  date: string | null; workItemCode: string | null; timesheetId: string | null;
}

export const STATUS_CLASS: Record<TimesheetStatus, string> = {
  Draft: 'bg-slate-100 text-slate-600 border-slate-200',
  Submitted: 'bg-amber-50 text-amber-700 border-amber-200',
  Approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Rejected: 'bg-red-50 text-red-700 border-red-200'
};
export const CLASS_COLOR: Record<Classification, string> = {
  Billable: 'bg-emerald-500', CapEx: 'bg-sky-500', OpEx: 'bg-amber-500', Unclassified: 'bg-slate-300', Leave: 'bg-violet-400'
};

export const CLASSES: Classification[] = ['Billable', 'CapEx', 'OpEx', 'Unclassified', 'Leave'];

/** The week's leave as grid rows, one per leave type, with hours per day (Mon..Sun). */
export function leaveRows(w: WeekView): { type: string; days: number[]; total: number }[] {
  const byType = new Map<string, number[]>();
  for (const l of w.leave ?? []) {
    const i = w.days.findIndex(d => d.date === l.date);
    if (i < 0) continue;
    const row = byType.get(l.type) ?? Array(7).fill(0);
    row[i] += l.hours;
    byType.set(l.type, row);
  }
  return [...byType.entries()].map(([type, days]) => ({ type, days, total: days.reduce((a, b) => a + b, 0) }));
}

@Injectable({ providedIn: 'root' })
export class TimesheetsService {
  private http = inject(HttpClient);

  /** Timesheets waiting for the caller's decision, as of the last inbox() call (drives the tab badge). */
  private auth = inject(AuthService);
  readonly pendingCount = signal(0);

  /** My week containing `date` (yyyy-MM-dd; default today). */
  myWeek(date?: string): Promise<WeekView> {
    return firstValueFrom(this.http.get<WeekView>(`${API}/me/week`, { params: date ? { date } : {} }));
  }

  /** Sets my total for an item and activity on a day (0 clears). Returns the updated work item. */
  setCell(workItemId: string, activityId: string | null, date: string, hours: number): Promise<WorkItem> {
    return firstValueFrom(this.http.put<WorkItem>(`${API}/me/cell`, { workItemId, activityId, date, hours }));
  }

  /** Moves all my time on one item and activity in that week to another (one transaction). */
  moveRow(weekStart: string, from: { workItemId: string; activityId: string | null }, to: { workItemId: string; activityId: string | null }): Promise<WorkItem> {
    return firstValueFrom(this.http.post<WorkItem>(`${API}/me/row/move`, { weekStart, fromWorkItemId: from.workItemId, fromActivityId: from.activityId, toWorkItemId: to.workItemId, toActivityId: to.activityId }));
  }

  /** Deletes all my time on one item and activity in that week. */
  clearRow(weekStart: string, workItemId: string, activityId: string | null): Promise<WorkItem> {
    return firstValueFrom(this.http.post<WorkItem>(`${API}/me/row/clear`, { weekStart, workItemId, activityId }));
  }

  history(): Promise<WeekSummary[]> {
    return firstValueFrom(this.http.get<WeekSummary[]>(`${API}/me/history`));
  }

  submit(weekStart: string, note: string | null, attested: boolean): Promise<WeekView> {
    return firstValueFrom(this.http.post<WeekView>(`${API}/me/submit`, { weekStart, note, attested }));
  }

  recall(weekStart: string): Promise<WeekView> {
    return firstValueFrom(this.http.post<WeekView>(`${API}/me/recall`, { weekStart }));
  }

  async inbox(): Promise<{ pending: InboxItem[]; recent: InboxItem[] }> {
    const inbox = await firstValueFrom(this.http.get<{ pending: InboxItem[]; recent: InboxItem[] }>(`${API}/inbox`));
    this.pendingCount.set(inbox.pending.filter(i => i.canDecide).length);
    return inbox;
  }

  get(id: string): Promise<WeekView> {
    return firstValueFrom(this.http.get<WeekView>(`${API}/${id}`));
  }

  approve(id: string, note: string | null): Promise<WeekView> {
    return firstValueFrom(this.http.post<WeekView>(`${API}/${id}/approve`, { note }));
  }

  reject(id: string, note: string): Promise<WeekView> {
    return firstValueFrom(this.http.post<WeekView>(`${API}/${id}/reject`, { note }));
  }

  reopen(id: string, note: string): Promise<WeekView> {
    return firstValueFrom(this.http.post<WeekView>(`${API}/${id}/reopen`, { note }));
  }

  team(week: string, filter: { department?: string; team?: string } = {}): Promise<TeamWeek> {
    const params: Record<string, string> = { week };
    if (filter.department) params['department'] = filter.department;
    if (filter.team) params['team'] = filter.team;
    return firstValueFrom(this.http.get<TeamWeek>(`${API}/team`, { params }));
  }

  exceptions(week: string): Promise<TimesheetFinding[]> {
    return firstValueFrom(this.http.get<TimesheetFinding[]>(`${API}/exceptions`, { params: { week } }));
  }
}
