import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

const API = `${environment.apiUrl}/reports`;

export type Classification = 'Billable' | 'CapEx' | 'OpEx' | 'Unclassified';
export interface RProject {
  id: string; code: string; name: string; companyId: string | null; companyName: string | null; status: string | null; tier: string | null;
  accountingModel: string | null; classification: Classification; budget: number | null; spent: number; estimatedHours: number | null;
  startDate: string | null; endDate: string | null; createdAt: string | null;
}
export interface RItem {
  id: string; code: string; title: string; type: string; status: string; priority: string; projectId: string;
  requirementId: string | null; assigneeId: string | null; estimateHours: number | null; loggedHours: number;
  startDate: string | null; dueDate: string | null; createdAt: string | null; completedAt: string | null;
}
export interface RTime { userId: string | null; workItemId: string; projectId: string | null; date: string; hours: number; hasNote: boolean; activity: string | null; activityCategory: string | null; }
export interface RExpense { projectId: string; date: string; amount: number; category: string | null; }
export interface RRequirement { id: string; projectId: string; status: string; priority: string; targetDate: string | null; createdAt: string | null; criteria: number; verified: number; }
export interface RSheet { userId: string; weekStart: string; status: string; totalHours: number | null; submittedAt: string | null; decidedAt: string | null; }
export interface RPerson { id: string; name: string; team: string | null; department: string | null; status: string | null; region: string | null; }
/** A weekday lost: holiday/closure (userId null; region Global or a region) or personal leave (userId set). */
export interface RDayOff { date: string; title: string; type: string; region: string | null; userId: string | null; }
/** Approved part-day leave (late arrival, personal break…): the day stays a working day, minus these hours. */
export interface RPartLeave { date: string; userId: string; hours: number; type: string; }
export interface Dataset {
  from: string; to: string; today: string; weeklyCapacity: number; daysOff: RDayOff[]; partLeave: RPartLeave[];
  projects: RProject[]; workItems: RItem[]; timeEntries: RTime[]; expenses: RExpense[];
  requirements: RRequirement[]; timesheets: RSheet[]; people: RPerson[];
}

@Injectable({ providedIn: 'root' })
export class ReportsService {
  private http = inject(HttpClient);

  dataset(from: string, to: string): Promise<Dataset> {
    return firstValueFrom(this.http.get<Dataset>(`${API}/dataset`, { params: { from, to } }));
  }
}
