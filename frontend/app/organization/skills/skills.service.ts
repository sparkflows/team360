import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

const API = `${environment.apiUrl}/skills`;

export interface Skill {
  id: string; name: string; category: string | null; description: string | null; active: boolean;
  /** People rated / rated 3+. */
  rated: number; proficient: number; createdAt: string | null;
}
export interface SkillRating { userId: string; skillId: string; level: number; note: string | null; ratedByName: string | null; self: boolean; updatedAt: string | null; }
export interface SkillPerson { id: string; name: string; team: string | null; department: string | null; }
export interface SkillDemand { skillId: string; openItems: number; remainingHours: number; unestimated: number; projects: string[]; }
export interface SkillEvidence { userId: string; skillId: string; hours: number; lastLogged: string | null; }
export interface SkillMatrix { skills: Skill[]; people: SkillPerson[]; ratings: SkillRating[]; demand: SkillDemand[]; evidence: SkillEvidence[]; }

export const LEVELS = [
  { level: 1, label: 'Novice' }, { level: 2, label: 'Developing' }, { level: 3, label: 'Proficient' },
  { level: 4, label: 'Advanced' }, { level: 5, label: 'Expert' }
];

export function levelClass(level: number | null | undefined) {
  switch (level) {
    case 5: return 'bg-indigo-700 text-white';
    case 4: return 'bg-indigo-500 text-white';
    case 3: return 'bg-sky-100 text-sky-800';
    case 2: return 'bg-slate-100 text-slate-600';
    case 1: return 'bg-slate-50 text-slate-400 border border-slate-200';
    default: return 'text-slate-300';
  }
}

@Injectable({ providedIn: 'root' })
export class SkillsService {
  private http = inject(HttpClient);

  catalog(): Promise<Skill[]> { return firstValueFrom(this.http.get<Skill[]>(API)); }
  matrix(): Promise<SkillMatrix> { return firstValueFrom(this.http.get<SkillMatrix>(`${API}/matrix`)); }
  create(s: { name: string; category?: string | null; description?: string | null }): Promise<Skill> { return firstValueFrom(this.http.post<Skill>(API, s)); }
  update(id: string, changes: Partial<Pick<Skill, 'name' | 'category' | 'description' | 'active'>>): Promise<Skill> { return firstValueFrom(this.http.put<Skill>(`${API}/${id}`, changes)); }
  delete(id: string): Promise<void> { return firstValueFrom(this.http.delete<void>(`${API}/${id}`)); }
  importProjectTags(): Promise<Skill[]> { return firstValueFrom(this.http.post<Skill[]>(`${API}/import-project-tags`, {})); }
  /** level 0 clears the rating. */
  rate(userId: string, skillId: string, level: number, note: string | null): Promise<SkillRating | null> {
    return firstValueFrom(this.http.put<SkillRating | null>(`${API}/ratings`, { userId, skillId, level, note }));
  }
}
