import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { WorkItemPriority, WorkItemStatus } from '../work-items/work-items.service';
import { environment } from '../../environments/environment';

const API = `${environment.apiUrl}/my-work`;

export interface MyWorkRef {
  id: string; code: string; title: string; status: WorkItemStatus; assigneeName: string | null; projectCode: string | null;
}
export interface MyWorkItem {
  id: string; code: string; title: string; description: string | null; type: string;
  status: WorkItemStatus; priority: WorkItemPriority;
  projectId: string; projectCode: string | null; projectName: string | null;
  estimateHours: number | null; loggedHours: number | null; startDate: string | null; dueDate: string | null;
  overdue: boolean;
  /** Unfinished items this one depends on. */
  waitingOn: MyWorkRef[];
  /** Unfinished items (anyone's) that depend on this one. Empty in dashboard lists that don't need it. */
  blocking: MyWorkRef[];
  createdAt: string | null; updatedAt: string | null; completedAt: string | null;
  /** I'm on this item's team (joined / added), not its assignee. */
  team: boolean;
}
export interface MyTimeEntry {
  id: string; date: string; hours: number; note: string | null; createdAt: string | null;
  workItemId: string; code: string | null; title: string; status: WorkItemStatus | null; projectId: string | null; projectCode: string | null;
  activityId: string | null; activity: string | null;
}
/** kind: TIME | COMMENT (things I did) or a project-activity type for a change to an item assigned to me. */
export interface MyWorkEvent {
  id: string; kind: string; at: string; mine: boolean;
  workItemId: string; code: string | null; title: string; projectCode: string | null;
  summary: string; hours: number | null; note: string | null;
  changes: Record<string, { from: unknown; to: unknown }> | null;
}
/** dayOff: holiday/closure title when that weekday is off for me. */
export interface MyWorkDay { date: string; hours: number; today: boolean; future: boolean; weekend: boolean; dayOff: string | null; }
export interface MyWorkDashboard {
  me: { id: string; name: string; department: string | null; team: string | null };
  today: string;
  dailyTargetHours: number;
  /** Today's holiday/closure title when today is a day off for me. */
  todayOff: string | null;
  todayHours: number;
  week: { start: string; end: string; days: MyWorkDay[]; loggedHours: number; targetHours: number };
  counts: {
    open: number; inProgress: number; inReview: number; toDo: number; blocked: number; waiting: number;
    overdue: number; dueToday: number; dueThisWeek: number; completedThisWeek: number;
    remainingEstimateHours: number; unestimated: number;
  };
  /** Open, not Blocked: In Progress, then In Review, then To Do; by priority and due date. */
  queue: MyWorkItem[];
  /** Status Blocked, or waiting on an unfinished dependency. */
  blocked: MyWorkItem[];
  standup: {
    previousDay: string;
    previousWork: { date: string; workItemId: string; code: string | null; title: string; hours: number; note: string | null }[];
    completed: MyWorkRef[];
    today: MyWorkRef[];
    blockers: MyWorkRef[];
  };
}

@Injectable({ providedIn: 'root' })
export class MyWorkService {
  private http = inject(HttpClient);

  /** For the signed-in user (401 without a session). */
  dashboard(): Promise<MyWorkDashboard> {
    return firstValueFrom(this.http.get<MyWorkDashboard>(`${API}/dashboard`));
  }

  /** Everything assigned to me, Done included, newest first. */
  items(): Promise<MyWorkItem[]> {
    return firstValueFrom(this.http.get<MyWorkItem[]>(`${API}/items`));
  }

  /** My time entries between two yyyy-MM-dd dates, inclusive. */
  timeEntries(from: string, to: string): Promise<MyTimeEntry[]> {
    return firstValueFrom(this.http.get<MyTimeEntry[]>(`${API}/time-entries`, { params: { from, to } }));
  }

  activity(days: number): Promise<MyWorkEvent[]> {
    return firstValueFrom(this.http.get<MyWorkEvent[]>(`${API}/activity`, { params: { days } }));
  }
}
