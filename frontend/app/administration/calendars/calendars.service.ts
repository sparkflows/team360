import { Injectable, signal, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface DayHours { name: string; active: boolean; start: string; end: string; }

export interface WorkingCalendar {
    id?: string;
    name: string;
    type: string;
    /** Names of the teams, departments or companies that follow this calendar. */
    linkedEntities: string[];
    /** IANA zone (e.g. Asia/Kolkata); older calendars may use UTC / EST / IST. */
    timezone: string;
    workingDays: Record<string, DayHours>;
    weekendOvertime: boolean;
    coreOverlapEnabled: boolean;
    coreOverlapStart: string;
    coreOverlapEnd: string;
    linkedHolidayPolicy?: string | null;
    allowRegionalOverrides?: boolean | null;
    createdAt?: string;
    updatedAt?: string;
}

export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

@Injectable({ providedIn: 'root' })
export class CalendarsService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/working-calendars`;

  public calendars = signal<WorkingCalendar[]>([]);

  async fetchCalendars() {
      this.calendars.set(await firstValueFrom(this.http.get<WorkingCalendar[]>(this.apiUrl)));
  }
  createCalendar(data: WorkingCalendar) { return firstValueFrom(this.http.post<WorkingCalendar>(this.apiUrl, data)); }
  updateCalendar(id: string, data: WorkingCalendar) { return firstValueFrom(this.http.put<WorkingCalendar>(`${this.apiUrl}/${id}`, data)); }
  deleteCalendar(id: string) { return firstValueFrom(this.http.delete<void>(`${this.apiUrl}/${id}`)); }
}
