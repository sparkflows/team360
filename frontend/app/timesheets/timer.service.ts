import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, map } from 'rxjs';
import { environment } from '../../environments/environment';

const API = `${environment.apiUrl}/timer`;

/** My server-side timer. elapsedSeconds/hoursToLog are as of serverNow. */
export interface WorkTimerView {
  workItemId: string; code: string | null; title: string; projectId: string | null; projectName: string | null; general: boolean; activityId: string | null;
  note: string | null; startedAt: string; logDate: string; running: boolean;
  elapsedSeconds: number; hoursToLog: number; serverNow: string;
}
export interface TimerStopResult { workItemId: string; code: string | null; title: string; date: string; hours: number; note: string | null; }

@Injectable({ providedIn: 'root' })
export class TimerService {
  private http = inject(HttpClient);

  /** null when I have no timer. */
  current(): Promise<WorkTimerView | null> {
    return firstValueFrom(this.http.get<WorkTimerView>(API, { observe: 'response' }).pipe(map(r => r.status === 204 ? null : r.body)));
  }
  start(workItemId: string, note: string | null, activityId: string | null): Promise<WorkTimerView> {
    return firstValueFrom(this.http.post<WorkTimerView>(`${API}/start`, { workItemId, note, activityId }));
  }
  pause(): Promise<WorkTimerView> { return firstValueFrom(this.http.post<WorkTimerView>(`${API}/pause`, {})); }
  resume(): Promise<WorkTimerView> { return firstValueFrom(this.http.post<WorkTimerView>(`${API}/resume`, {})); }
  setNote(note: string | null, activityId: string | null): Promise<WorkTimerView> { return firstValueFrom(this.http.put<WorkTimerView>(`${API}/note`, { note, activityId })); }
  /** Logs the time (on the day the timer started) and removes the timer. */
  stop(note: string | null, activityId: string | null): Promise<TimerStopResult> { return firstValueFrom(this.http.post<TimerStopResult>(`${API}/stop`, { note, activityId })); }
  discard(): Promise<void> { return firstValueFrom(this.http.delete<void>(API)); }
}

/** Same rule as the server: nearest minute, at least 1 minute, at most 24h. */
export function hoursFor(seconds: number) {
  const minutes = Math.min(24 * 60, Math.max(1, Math.round(seconds / 60)));
  return Math.round(minutes / 60 * 10000) / 10000;
}

/** 3725 → "1:02:05" */
export function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
