import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

const API = `${environment.apiUrl}/capacity`;

export interface CapPerson { userId: string; name: string; email: string | null; department: string | null; team: string | null; region: string | null; }
/**
 * A weekday lost. Holiday/closure: userId null, region "Global" (everyone) or a region (people with it).
 * Personal leave: type "leave", title "Leave", userId set, region null.
 */
export interface CapDayOff { date: string; title: string; type: string; region: string | null; userId: string | null; }
export interface CapItem {
  id: string; code: string; title: string; type: string; status: string; priority: string;
  projectId: string; projectCode: string | null; projectName: string | null; techTags: string[];
  assigneeId: string | null; assigneeName: string | null;
  estimateHours: number | null; loggedHours: number; remainingHours: number | null;
  startDate: string | null; dueDate: string | null; overdue: boolean;
  /** Has an estimate and a due date, so it's spread over the horizon. */
  scheduled: boolean;
  /** Hours per horizon week (index 0 = current week). */
  perWeek: number[]; beyondHorizon: number;
}
/** Arrays align with Snapshot.weeks (past weeks first). planned is 0 for past weeks; capacity is after days off. */
export interface CapLoad { userId: string; planned: number[]; logged: number[]; capacity: number[]; }
export interface CapExperience { userId: string; key: string; label: string; hours: number; lastLogged: string | null; }
export interface CapacitySnapshot {
  today: string; currentWeek: string; weeks: string[]; pastWeeks: number; weeklyCapacity: number; daysOff: CapDayOff[];
  people: CapPerson[]; items: CapItem[]; loads: CapLoad[];
  projectExperience: CapExperience[]; tagExperience: CapExperience[];
}

@Injectable({ providedIn: 'root' })
export class CapacityService {
  private http = inject(HttpClient);

  snapshot(weeks = 6, pastWeeks = 4): Promise<CapacitySnapshot> {
    return firstValueFrom(this.http.get<CapacitySnapshot>(API, { params: { weeks, pastWeeks } }));
  }
}
