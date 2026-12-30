import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Team } from './teams.model';
import { environment } from '../../../environments/environment';

const API = `${environment.apiUrl}/teams`;

export interface TeamRow {
  id: string; name: string; badge: string; badgeColor: string; leadName: string | null; leadRole: string | null; department: string; entity: string;
  members: string[]; projects: { id: string; code: string; name: string }[];
  /** Unfinished work items assigned to its members. */
  open: number; late: number; blocked: number;
}
export interface TeamsOverview {
  teams: TeamRow[]; peopleInTeams: number; withoutTeam: string[];
  /** Suggestions for the form. */
  people: string[]; departments: string[]; companies: string[];
}
export type TeamBody = Pick<Team, 'name' | 'badge' | 'badgeColor' | 'department' | 'entity' | 'lead'>;

@Injectable({ providedIn: 'root' })
export class TeamsService {
  private http = inject(HttpClient);

  /** For pickers on other pages; filled by loadTeams. */
  readonly teams = signal<Team[]>([]);

  async loadTeams(page = 0, size = 500): Promise<void> {
    try {
      this.teams.set((await firstValueFrom(this.http.get<{ content: Team[] }>(API, { params: { page, size, sort: 'id,asc' } }))).content);
    } catch (error) {
      console.error('Failed to load teams', error);
      this.teams.set([]);
    }
  }

  overview() { return firstValueFrom(this.http.get<TeamsOverview>(`${API}/overview`)); }
  save(id: string | null, body: TeamBody) { return firstValueFrom(id ? this.http.put<Team>(`${API}/${id}`, body) : this.http.post<Team>(API, body)); }
  remove(id: string) { return firstValueFrom(this.http.delete<void>(`${API}/${id}`)); }
}
