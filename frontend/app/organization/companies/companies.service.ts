import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Work } from '../organization-page';

const API = `${environment.apiUrl}/companies`;

export interface CompanyRow {
  id: string; name: string; type: string | null; description: string | null; headName: string | null; headTitle: string | null;
  jurisdiction: string | null; taxNexus: string | null; currency: string | null; compliance: string | null;
  projects: { id: string; code: string; name: string }[]; teams: string[];
  /** Unfinished work items on its projects. */
  work: Work;
}
export interface CompaniesOverview { companies: CompanyRow[]; people: string[]; }

@Injectable({ providedIn: 'root' })
export class CompaniesService {
  private http = inject(HttpClient);

  overview() { return firstValueFrom(this.http.get<CompaniesOverview>(`${API}/overview`)); }
  save(id: string | null, body: object) { return firstValueFrom(id ? this.http.put(`${API}/${id}`, body) : this.http.post(API, body)); }
  remove(id: string) { return firstValueFrom(this.http.delete<void>(`${API}/${id}`)); }
}
