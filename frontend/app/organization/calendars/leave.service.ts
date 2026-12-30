import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

const API = `${environment.apiUrl}/leave`;

export type LeaveType = 'vacation' | 'sick' | 'personal' | 'late' | 'break' | 'other';

export interface Leave {
  id: string; userId: string; userName: string; team: string | null; department: string | null; region: string | null;
  startDate: string; endDate: string; workingDays: number;
  /** Null for other people's leave unless the caller may approve it (note and decisionNote too). */
  type: LeaveType | null; note: string | null;
  /** Part-day leave: hours on startDate (= endDate); null for whole days. */
  hours: number | null;
  status: LeaveStatus; decidedByName: string | null; decidedAt: string | null; decisionNote: string | null;
  /** The caller's own leave / a pending request the caller may approve or reject. */
  mine: boolean; canDecide: boolean;
  /** Someone else's leave that the caller approves (their manager, or an administrator). */
  canApprove: boolean;
  createdByName: string | null; createdAt: string | null;
}
export type LeaveStatus = 'Pending' | 'Approved' | 'Rejected';
export const STATUS_CLASS: Record<LeaveStatus, string> = {
  Pending: 'bg-amber-50 text-amber-700 border-amber-200',
  Approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Rejected: 'bg-red-50 text-red-700 border-red-200'
};
export interface LeaveInput { userId: string; startDate: string; endDate: string; type: LeaveType; note: string | null; hours: number | null; }
export interface LeavePerson { id: string; name: string; team: string | null; region: string | null; }

export const LEAVE_TYPES: { type: LeaveType; label: string; cls: string }[] = [
  { type: 'vacation', label: 'Vacation', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  { type: 'sick', label: 'Sick', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  { type: 'personal', label: 'Personal', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
  { type: 'late', label: 'Late arrival', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  { type: 'break', label: 'Personal break', cls: 'bg-teal-50 text-teal-700 border-teal-200' },
  { type: 'other', label: 'Other', cls: 'bg-slate-50 text-slate-600 border-slate-200' }
];

@Injectable({ providedIn: 'root' })
export class LeaveService {
  private http = inject(HttpClient);

  list(from: string, to: string): Promise<Leave[]> { return firstValueFrom(this.http.get<Leave[]>(API, { params: { from, to } })); }
  people(): Promise<{ meId: string; people: LeavePerson[] }> { return firstValueFrom(this.http.get<{ meId: string; people: LeavePerson[] }>(`${API}/people`)); }
  create(x: LeaveInput): Promise<Leave> { return firstValueFrom(this.http.post<Leave>(API, x)); }
  update(id: string, x: LeaveInput): Promise<Leave> { return firstValueFrom(this.http.put<Leave>(`${API}/${id}`, x)); }
  delete(id: string): Promise<void> { return firstValueFrom(this.http.delete<void>(`${API}/${id}`)); }
  /** Pending requests the signed-in user may decide (sidebar badge). Updated whenever pending() is fetched. */
  readonly toDecideCount = signal(0);

  async pending(): Promise<Leave[]> {
    const list = await firstValueFrom(this.http.get<Leave[]>(`${API}/pending`));
    this.toDecideCount.set(list.filter(l => l.canDecide).length);
    return list;
  }

  /** Refreshes the badge; failures (signed out, backend down) just clear it. */
  async refreshCount() {
    try { await this.pending(); } catch { this.toDecideCount.set(0); }
  }
  approve(id: string, note: string | null): Promise<Leave> { return firstValueFrom(this.http.post<Leave>(`${API}/${id}/approve`, { note })); }
  reject(id: string, note: string): Promise<Leave> { return firstValueFrom(this.http.post<Leave>(`${API}/${id}/reject`, { note })); }
}
