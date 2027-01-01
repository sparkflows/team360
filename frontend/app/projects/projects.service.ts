import type { SavedFile } from '../requirements/attachments/req-attachments.component';
import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

const API = `${environment.apiUrl}/projects`;

export interface ProjectTeamRef { id: string; name: string; }

/** Hours: this week, and the coming `weeks` weeks. Booked covers every project; open/late/blocked only this one. */
export interface TeamLoad {
  withAccount: number; weekBooked: number; weekHours: number; booked: number; hours: number;
  /** Open items without a due date or estimate, so not in the booked hours. */
  notPlanned: number;
  open: number; late: number; blocked: number;
}
/** `missing` means the team was deleted since; load is null then. */
export interface ProjectTeam extends ProjectTeamRef {
  missing: boolean; leadName: string | null; leadRole: string | null; department: string | null; people: number; load: TeamLoad | null;
}
export interface ProjectTeams { weeks: number; teams: ProjectTeam[]; outside: number; unassigned: number; }

export interface Project {
  id?: string;
  code?: string;
  name: string;
  companyId?: string | null;
  companyName?: string | null;
  sponsorId?: string | null;
  sponsorName?: string | null;
  tier?: 'T1' | 'T2' | 'T3';
  description?: string;
  methodology?: 'Scrum' | 'Kanban' | 'Hybrid';
  sprintWeeks?: number | null;
  startDate?: string | null;   // yyyy-MM-dd
  endDate?: string | null;     // yyyy-MM-dd
  techTags?: string[];
  budget?: number | null;
  accountingModel?: string;
  estimatedHours?: number | null;
  overrunThresholdPercent?: number | null;
  teams?: ProjectTeamRef[];
  /** Activities the team may log time as; with any, every time entry must name one. Left out of an update, they stay. */
  activityIds?: string[];
  status?: 'Draft' | 'Active';
  createdAt?: string;
  updatedAt?: string;
  /** Sum of recorded expenses; computed by the server, read-only. */
  spent?: number;
}

export type ActivityType = 'EXPENSE_CREATED' | 'EXPENSE_UPDATED' | 'EXPENSE_DELETED' | string;

export interface ExpenseSnapshot {
  date?: string | null; amount?: string | null; category?: string | null; vendor?: string | null; description?: string | null;
}

export interface ProjectActivityEntry {
  id: string;
  projectId: string;
  at: string;
  type: ActivityType;
  subjectId?: string | null;
  actor?: string | null;
  summary: string;
  details?: {
    expense?: ExpenseSnapshot;
    changes?: Record<string, { from: string | null; to: string | null }>;
  } | null;
}

export const EXPENSE_CATEGORIES = [
  'Labor', 'Contractors', 'Infrastructure', 'Software & Licenses', 'Hardware', 'Travel', 'Other'
] as const;
export type ExpenseCategory = typeof EXPENSE_CATEGORIES[number];

export interface ProjectExpense {
  id?: string;
  projectId?: string;
  date: string;            // yyyy-MM-dd
  amount: number;
  category: ExpenseCategory;
  vendor?: string | null;
  description?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

/** A comment on one of the project's requirements or work items; code, title and status are the commented thing's. */
export interface ProjectComment {
  id: string; on: 'requirement' | 'workItem'; subjectId: string; code: string; title: string; status: string;
  authorId: string | null; authorName: string | null; body: string; createdAt: string;
  files: SavedFile[];
}

@Injectable({ providedIn: 'root' })
export class ProjectsService {
  private http = inject(HttpClient);
  readonly projects = signal<Project[]>([]);
  /** The project currently open in the detail view; shared with its tabs. */
  readonly current = signal<Project | null>(null);

  async fetchProjects(): Promise<Project[]> {
    const data = await firstValueFrom(this.http.get<Project[]>(API));
    this.projects.set(data);
    return data;
  }

  /** Accepts either the project's UUID or its code (e.g. PRJ-1234). */
  async getProject(idOrCode: string): Promise<Project> {
    return firstValueFrom(this.http.get<Project>(`${API}/${encodeURIComponent(idOrCode)}`));
  }

  /** The project's teams with their people, booked hours and work on it. */
  getProjectTeams(projectId: string): Promise<ProjectTeams> {
    return firstValueFrom(this.http.get<ProjectTeams>(`${API}/${encodeURIComponent(projectId)}/teams`));
  }

  /** Number of people per team id. */
  getTeamSizes(): Promise<Record<string, number>> {
    return firstValueFrom(this.http.get<Record<string, number>>(`${environment.apiUrl}/teams/sizes`));
  }

  async createProject(payload: Project): Promise<Project> {
    const created = await firstValueFrom(this.http.post<Project>(API, payload));
    this.projects.update(list => [...list, created]);
    return created;
  }

  /** Full replacement (PUT): omitted/null fields are cleared server-side. */
  async updateProject(id: string, payload: Project): Promise<Project> {
    return this.storeUpdated(id, await firstValueFrom(this.http.put<Project>(`${API}/${id}`, payload)));
  }

  async setStatus(id: string, status: 'Draft' | 'Active'): Promise<Project> {
    return this.storeUpdated(id, await firstValueFrom(this.http.patch<Project>(`${API}/${id}/status`, { status })));
  }

  // ---------- activity log ----------

  listActivity(projectId: string, limit = 100): Promise<ProjectActivityEntry[]> {
    return firstValueFrom(this.http.get<ProjectActivityEntry[]>(`${API}/${projectId}/activity`, { params: { limit } }));
  }

  /** Comments on the project's requirements and work items, newest first (latest 300). */
  listComments(projectId: string): Promise<ProjectComment[]> {
    return firstValueFrom(this.http.get<ProjectComment[]>(`${API}/${projectId}/comments`));
  }

  // ---------- expenses ----------

  listExpenses(projectId: string): Promise<ProjectExpense[]> {
    return firstValueFrom(this.http.get<ProjectExpense[]>(`${API}/${projectId}/expenses`));
  }

  async createExpense(projectId: string, e: ProjectExpense): Promise<ProjectExpense> {
    const saved = await firstValueFrom(this.http.post<ProjectExpense>(`${API}/${projectId}/expenses`, e));
    await this.refreshSpent(projectId);
    return saved;
  }

  async updateExpense(projectId: string, expenseId: string, e: ProjectExpense): Promise<ProjectExpense> {
    const saved = await firstValueFrom(this.http.put<ProjectExpense>(`${API}/${projectId}/expenses/${expenseId}`, e));
    await this.refreshSpent(projectId);
    return saved;
  }

  async deleteExpense(projectId: string, expenseId: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${API}/${projectId}/expenses/${expenseId}`));
    await this.refreshSpent(projectId);
  }

  /** Re-reads the server-computed spend total so header/overview/portfolio stay in sync. */
  private async refreshSpent(projectId: string) {
    try {
      const fresh = await this.getProject(projectId);
      this.storeUpdated(fresh.id!, fresh);
    } catch {
      // The expense itself was saved; a stale total is corrected on next load.
    }
  }

  private storeUpdated(id: string, updated: Project): Project {
    this.projects.update(list => list.map(p => (p.id === id ? updated : p)));
    if (this.current()?.id === id) this.current.set(updated);
    return updated;
  }
}
