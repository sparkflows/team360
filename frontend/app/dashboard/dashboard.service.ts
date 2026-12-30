import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

const API = `${environment.apiUrl}/dashboard`;

export interface DashAttention {
  leaveToApprove: number; timesheetsToApprove: number; myOverdue: number; myBlocked: number; myDueThisWeek: number;
  myOpen: number; myTimesheetLastWeek: string;
}
export interface DashProject {
  id: string; code: string | null; name: string; companyName: string | null; status: string; endDate: string | null;
  budget: number | null; spent: number; openItems: number; doneItems: number; overdueItems: number; blockedItems: number;
  unassignedItems: number; remainingHours: number; flags: string[];
}
export interface DashWork {
  open: number; inProgress: number; inReview: number; toDo: number; blockedStatus: number; blocked: number; overdue: number; dueThisWeek: number;
  unassigned: number; unestimated: number; completedThisWeek: number; createdThisWeek: number; remainingHours: number;
}
export interface DashTime {
  loggedThisWeek: number; capacityThisWeek: number; capacitySoFar: number; loggedLastWeek: number; capacityLastWeek: number;
  people: number; lastWeekSubmitted: number; lastWeekApproved: number; lastWeekMissing: number;
  /** Timesheets that are in or missing; people who can't submit one don't count. */
  lastWeekDue: number;
}
export interface DashUpcoming { date: string; endDate: string; kind: string; title: string; detail: string | null; link: string | null; }
export interface DashActivity { at: string; projectId: string; projectName: string | null; type: string; summary: string; actor: string | null; }
export interface Dashboard {
  meId: string; meName: string; today: string; weekStart: string; attention: DashAttention; work: DashWork; time: DashTime;
  projects: DashProject[]; draftProjects: number; outToday: { userId: string; name: string; reason: string }[];
  upcoming: DashUpcoming[]; activity: DashActivity[];
}

@Injectable({ providedIn: 'root' })
export class DashboardService {
  private http = inject(HttpClient);
  get(): Promise<Dashboard> { return firstValueFrom(this.http.get<Dashboard>(API)); }
}
