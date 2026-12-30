import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

const API = `${environment.apiUrl}/projects`;

export type MilestoneStatus = 'Reached' | 'Missed' | 'At risk' | 'On track' | 'No work';

export interface Milestone {
  id: string; projectId: string; name: string; description: string | null; targetDate: string;
  reachedAt: string | null; reachedByName: string | null; status: MilestoneStatus; reasons: string[];
  items: number; doneItems: number; openItems: number; estimateHours: number; loggedHours: number; remainingHours: number;
  unestimated: number; lastItemDue: string | null; daysToTarget: number; createdAt: string | null;
}
export interface MilestoneInput { name: string; targetDate: string; description: string | null; }

export const MILESTONE_STATUS_CLASS: Record<MilestoneStatus, string> = {
  'Reached': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'On track': 'bg-sky-50 text-sky-700 border-sky-200',
  'At risk': 'bg-amber-50 text-amber-800 border-amber-200',
  'Missed': 'bg-red-50 text-red-700 border-red-200',
  'No work': 'bg-slate-50 text-slate-500 border-slate-200'
};

@Injectable({ providedIn: 'root' })
export class MilestonesService {
  private http = inject(HttpClient);
  private url(projectId: string) { return `${API}/${projectId}/milestones`; }

  list(projectId: string): Promise<Milestone[]> { return firstValueFrom(this.http.get<Milestone[]>(this.url(projectId))); }
  create(projectId: string, x: MilestoneInput): Promise<Milestone> { return firstValueFrom(this.http.post<Milestone>(this.url(projectId), x)); }
  update(projectId: string, id: string, x: Partial<MilestoneInput>): Promise<Milestone> { return firstValueFrom(this.http.put<Milestone>(`${this.url(projectId)}/${id}`, x)); }
  setReached(projectId: string, id: string, reached: boolean): Promise<Milestone> { return firstValueFrom(this.http.post<Milestone>(`${this.url(projectId)}/${id}/reached`, { reached })); }
  setItems(projectId: string, id: string, workItemIds: string[]): Promise<Milestone> { return firstValueFrom(this.http.put<Milestone>(`${this.url(projectId)}/${id}/items`, { workItemIds })); }
  delete(projectId: string, id: string): Promise<void> { return firstValueFrom(this.http.delete<void>(`${this.url(projectId)}/${id}`)); }
}
