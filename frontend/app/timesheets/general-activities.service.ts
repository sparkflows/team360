import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

const API = `${environment.apiUrl}/general-activities`;

/**
 * A standing non-project activity (meetings, team building, …) anyone can log time against. Server-side it's a work
 * item in the built-in "General Activities" project; archived ones keep their time but leave the pickers.
 */
export interface GeneralActivity {
  id: string; code: string; title: string; description: string | null; active: boolean; loggedHours: number; createdAt: string;
}

@Injectable({ providedIn: 'root' })
export class GeneralActivitiesService {
  private http = inject(HttpClient);

  list(all = false): Promise<GeneralActivity[]> {
    return firstValueFrom(this.http.get<GeneralActivity[]>(API, { params: all ? { all: 'true' } : {} }));
  }
  create(title: string, description: string | null): Promise<GeneralActivity> {
    return firstValueFrom(this.http.post<GeneralActivity>(API, { title, description }));
  }
  update(id: string, changes: { title?: string; description?: string | null; active?: boolean }): Promise<GeneralActivity> {
    return firstValueFrom(this.http.put<GeneralActivity>(`${API}/${id}`, changes));
  }
  delete(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/${id}`));
  }
}
