import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

const API = environment.apiUrl;

export const RISK_CATEGORIES = ['Schedule', 'Budget', 'Scope', 'Technical', 'Resource', 'External', 'Other'] as const;
export const RISK_STATUSES = ['Open', 'Mitigating', 'Accepted', 'Closed'] as const;
export type RiskCategory = typeof RISK_CATEGORIES[number];
export type RiskStatus = typeof RISK_STATUSES[number];
export type RiskLevel = 'High' | 'Medium' | 'Low';

export const PROBABILITY_LABELS = ['', 'Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'];
export const IMPACT_LABELS = ['', 'Negligible', 'Minor', 'Moderate', 'Major', 'Severe'];

export interface Risk {
  id: string; projectId: string; code: string; title: string; description: string | null; category: RiskCategory;
  probability: number; impact: number; score: number; level: RiskLevel; status: RiskStatus;
  ownerId: string | null; ownerName: string | null; mitigation: string | null; reviewDate: string | null; reviewOverdue: boolean;
  milestoneId: string | null; createdByName: string | null; createdAt: string | null; updatedAt: string | null; closedAt: string | null;
}
export interface RiskInput {
  title: string; description: string | null; category: RiskCategory; probability: number; impact: number; status: RiskStatus;
  ownerId: string | null; mitigation: string | null; reviewDate: string | null; milestoneId: string | null;
}
export interface PersonOption { id: string; name: string; }

export function levelOf(score: number): RiskLevel { return score >= 15 ? 'High' : score >= 8 ? 'Medium' : 'Low'; }
export const LEVEL_CLASS: Record<RiskLevel, string> = {
  High: 'bg-red-50 text-red-700 border-red-200', Medium: 'bg-amber-50 text-amber-800 border-amber-200', Low: 'bg-emerald-50 text-emerald-700 border-emerald-200'
};
export const STATUS_CLASS: Record<RiskStatus, string> = {
  Open: 'bg-red-50 text-red-700 border-red-200', Mitigating: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  Accepted: 'bg-slate-50 text-slate-600 border-slate-200', Closed: 'bg-emerald-50 text-emerald-700 border-emerald-200'
};

@Injectable({ providedIn: 'root' })
export class RisksService {
  private http = inject(HttpClient);
  private url(projectId: string) { return `${API}/projects/${projectId}/risks`; }

  list(projectId: string): Promise<Risk[]> { return firstValueFrom(this.http.get<Risk[]>(this.url(projectId))); }
  create(projectId: string, x: RiskInput): Promise<Risk> { return firstValueFrom(this.http.post<Risk>(this.url(projectId), x)); }
  update(projectId: string, id: string, x: Partial<RiskInput>): Promise<Risk> { return firstValueFrom(this.http.put<Risk>(`${this.url(projectId)}/${id}`, x)); }
  delete(projectId: string, id: string): Promise<void> { return firstValueFrom(this.http.delete<void>(`${this.url(projectId)}/${id}`)); }

  /** Active people for the owner picker. */
  async people(): Promise<PersonOption[]> {
    const page = await firstValueFrom(this.http.get<{ content: { id: string; firstName: string; lastName: string; status?: string }[] }>(`${API}/users`, { params: { size: 500 } }));
    return page.content.filter(u => (u.status ?? 'Active') !== 'Inactive')
      .map(u => ({ id: u.id, name: `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.id }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
}
