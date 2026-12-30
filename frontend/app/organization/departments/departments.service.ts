import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Work } from '../organization-page';

const API = `${environment.apiUrl}/departments`;

export interface DepartmentRow {
  id: string; name: string; code: string | null; category: string | null; description: string | null; leadName: string | null; leadTitle: string | null;
  people: string[]; teams: string[];
  /** Unfinished work items assigned to its people. */
  work: Work;
}
export interface DepartmentsOverview { departments: DepartmentRow[]; peopleInDepartments: number; withoutDepartment: string[]; people: string[]; }

@Injectable({ providedIn: 'root' })
export class DepartmentsService {
  private http = inject(HttpClient);

  overview() { return firstValueFrom(this.http.get<DepartmentsOverview>(`${API}/overview`)); }
  save(id: string | null, body: object) { return firstValueFrom(id ? this.http.put(`${API}/${id}`, body) : this.http.post(API, body)); }
  remove(id: string) { return firstValueFrom(this.http.delete<void>(`${API}/${id}`)); }
}
