import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

const API = environment.apiUrl;

export type EventType = 'holiday' | 'freeze' | 'sprint' | 'closure';

/** Dates come back as UTC-midnight ISO timestamps; treat the first 10 characters as the day. */
export interface CalendarEvent {
  id: string; title: string; type: EventType; startDate: string; endDate: string;
  region: string | null; impact: string | null; multiDayAllDay: boolean;
}
export interface EventInput { title: string; type: EventType; startDate: string; endDate: string; region: string; impact: string | null; }

export interface WorkingCalendar {
  id: string; name: string; type: string; timezone: string; linkedEntities: string[] | null;
  workingDays: Record<string, { start: string; end: string; active: boolean }> | null;
  coreOverlapEnabled: boolean; coreOverlapStart: string | null; coreOverlapEnd: string | null;
}

export const EVENT_TYPES: { type: EventType; label: string; icon: string; hint: string }[] = [
  { type: 'holiday', label: 'Public holiday', icon: 'pi-sun', hint: 'Day off; counts as lost working time' },
  { type: 'closure', label: 'Office closure', icon: 'pi-building', hint: 'Hubs closed; skeleton crew only' },
  { type: 'freeze', label: 'Code freeze', icon: 'pi-lock', hint: 'No production deploys' },
  { type: 'sprint', label: 'Sprint / release', icon: 'pi-flag', hint: 'Delivery cadence boundary' }
];

export function typeClass(t: string) {
  switch (t) {
    case 'holiday': return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'closure': return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'freeze': return 'bg-red-50 text-red-700 border-red-200';
    case 'sprint': return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    default: return 'bg-slate-50 text-slate-600 border-slate-200';
  }
}
export function typeIcon(t: string) { return EVENT_TYPES.find(x => x.type === t)?.icon ?? 'pi-calendar'; }
export function typeLabel(t: string) { return EVENT_TYPES.find(x => x.type === t)?.label ?? t; }

@Injectable({ providedIn: 'root' })
export class CalendarsService {
  private http = inject(HttpClient);

  events(): Promise<CalendarEvent[]> { return firstValueFrom(this.http.get<CalendarEvent[]>(`${API}/global-events`)); }
  create(e: EventInput): Promise<CalendarEvent> { return firstValueFrom(this.http.post<CalendarEvent>(`${API}/global-events`, e)); }
  update(id: string, e: EventInput): Promise<CalendarEvent> { return firstValueFrom(this.http.put<CalendarEvent>(`${API}/global-events/${id}`, e)); }
  delete(id: string): Promise<void> { return firstValueFrom(this.http.delete<void>(`${API}/global-events/${id}`)); }
  workingCalendars(): Promise<WorkingCalendar[]> { return firstValueFrom(this.http.get<WorkingCalendar[]>(`${API}/working-calendars`)); }
}
