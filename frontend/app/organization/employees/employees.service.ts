import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Work } from '../organization-page';

const API = `${environment.apiUrl}/engineers`;

export interface Load { booked: number; hours: number; }
export interface EmployeeRow {
  id: string; name: string; email: string | null; role: string | null; employmentType: string | null; department: string | null; team: string | null; manager: string | null;
  /** Fields set on the user account; those can only be changed under Administration, Users. */
  fromAccount: ('department' | 'team' | 'manager')[];
  account: 'active' | 'inactive' | null;
  work: Work;
  /** This week; null without permission to see Capacity or without an active account. */
  week: Load | null;
}
export interface AccountOnly { name: string; email: string; department: string | null; team: string | null; }
export interface EmployeesOverview { employees: EmployeeRow[]; accountsOnly: AccountOnly[]; departments: string[]; teams: string[]; people: string[]; }
/** tasks, skills and weeks are null when the viewer may not see that module. */
export interface EmployeeProfile {
  employee: EmployeeRow; managerId: string | null; reports: { id: string; name: string }[];
  tasks: { id: string; code: string; title: string; status: string; priority: string | null; dueDate: string | null; late: boolean; projectName: string | null }[] | null;
  skills: { name: string; level: number }[] | null;
  weeks: (Load & { start: string })[] | null;
}

@Injectable({ providedIn: 'root' })
export class EmployeesService {
  private http = inject(HttpClient);

  overview() { return firstValueFrom(this.http.get<EmployeesOverview>(`${API}/overview`)); }
  profile(id: string) { return firstValueFrom(this.http.get<EmployeeProfile>(`${API}/${encodeURIComponent(id)}/profile`)); }
  setTeam(employeeIds: string[], squadName: string) { return firstValueFrom(this.http.put<void>(`${API}/squads`, { employeeIds, squadName })); }
  setManager(employeeIds: string[], managerName: string) { return firstValueFrom(this.http.put<void>(`${API}/manager`, { employeeIds, managerName })); }
  save(id: string | null, body: object) { return firstValueFrom(id ? this.http.put(`${API}/${id}`, body) : this.http.post(API, body)); }
  remove(id: string) { return firstValueFrom(this.http.delete<void>(`${API}/${id}`)); }
}
