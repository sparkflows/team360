import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

const API = `${environment.apiUrl}/notifications`;

export interface AppNotification {
  id: string; kind: 'COMMENT' | 'ASSIGNED' | 'LEAVE_REQUEST' | 'LEAVE_APPROVED' | 'LEAVE_REJECTED' | 'LEAVE_RECORDED' | 'LEAVE_REMOVED'
    | 'TIMESHEET_SUBMITTED' | 'TIMESHEET_APPROVED' | 'TIMESHEET_REJECTED' | 'TIMESHEET_REOPENED' | 'TIMESHEET_MISSING' | 'JOB_MISSED';
  reason: 'assigned' | 'member' | 'commented' | 'lead' | 'sponsor' | 'approver' | 'owner';
  subjectType: 'requirement' | 'workItem' | 'leave' | 'timesheet' | 'job'; subjectId: string; subjectCode: string | null; subjectTitle: string; projectId: string | null;
  /** Timesheets only: that week's Monday. */
  weekStart: string | null;
  /** Above 1 when one action assigned several items; the subject is the first. */
  itemCount: number;
  actorName: string | null; preview: string | null; createdAt: string; readAt: string | null;
}

@Injectable({ providedIn: 'root' })
export class NotificationsService {
  private http = inject(HttpClient);
  /** Unread count for the sidebar badge. */
  readonly unread = signal(0);

  async list(): Promise<AppNotification[]> {
    const r = await firstValueFrom(this.http.get<{ unread: number; items: AppNotification[] }>(API));
    this.unread.set(r.unread);
    return r.items;
  }

  async refreshCount(): Promise<void> {
    try { this.unread.set((await firstValueFrom(this.http.get<{ unread: number }>(`${API}/unread`))).unread); }
    catch { /* keep the last count */ }
  }

  async markRead(id: string): Promise<void> { await firstValueFrom(this.http.post(`${API}/${id}/read`, {})); }
  async markAllRead(): Promise<void> { await firstValueFrom(this.http.post(`${API}/read-all`, {})); this.unread.set(0); }
}
