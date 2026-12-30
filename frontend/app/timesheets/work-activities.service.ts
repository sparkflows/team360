import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

const API = `${environment.apiUrl}/work-activities`;

/** A kind of work time can be logged as (Coding, Bug fixing…). used: it has a project or time, so it can only be archived. */
export interface WorkActivity {
  id: string; name: string; category: string; description: string | null; active: boolean; projects: number; loggedHours: number; used: boolean;
}
export interface ActivityChoice { id: string; name: string; category: string; }

/** Activities by category, in list order. */
export function byCategory<T extends { category: string }>(list: T[]): { category: string; items: T[] }[] {
  const m = new Map<string, T[]>();
  for (const a of list) m.set(a.category, [...(m.get(a.category) ?? []), a]);
  return [...m].map(([category, items]) => ({ category, items }));
}

@Injectable({ providedIn: 'root' })
export class WorkActivitiesService {
  private http = inject(HttpClient);

  /** Project id → its activities; projects that don't use them aren't in it. Null until loaded. */
  readonly byProject = signal<Record<string, ActivityChoice[]> | null>(null);
  private loadedAt = 0;
  private loading: Promise<void> | null = null;

  /** Loads the projects' activities, at most every 15 seconds. If it fails, the server still says when one is needed. */
  load(): Promise<void> {
    if (this.loading) return this.loading;
    if (Date.now() - this.loadedAt < 15_000) return Promise.resolve();
    this.loading = firstValueFrom(this.http.get<Record<string, ActivityChoice[]>>(`${API}/by-project`))
      .then(m => { this.byProject.set(m); this.loadedAt = Date.now(); }).catch(() => {}).finally(() => { this.loading = null; });
    return this.loading;
  }
  /** What time on this project can be logged as; empty when it doesn't use activities. */
  choices(projectId: string | null | undefined): ActivityChoice[] { return (projectId && this.byProject()?.[projectId]) || []; }
  /** Problem to show before saving, or null. */
  missing(projectId: string | null | undefined, activityId: string | null | undefined): string | null {
    return !activityId && this.choices(projectId).length ? 'Choose an activity.' : null;
  }

  list(): Promise<WorkActivity[]> { return firstValueFrom(this.http.get<WorkActivity[]>(API)); }
  create(a: { name: string; category: string; description: string }) { return firstValueFrom(this.http.post<void>(API, a)); }
  update(id: string, a: { name?: string; category?: string; description?: string; active?: boolean }) { return firstValueFrom(this.http.put<void>(`${API}/${id}`, a)); }
  remove(id: string) { return firstValueFrom(this.http.delete<void>(`${API}/${id}`)); }
  /** Call after a change that affects projects' activities. */
  stale() { this.loadedAt = 0; }
}
