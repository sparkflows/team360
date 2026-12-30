import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

export interface LifecycleStatus { name: string; stage: 'start' | 'active' | 'waiting' | 'done' | 'stopped'; terminal: boolean; meaning: string; count: number; }
export interface LifecycleTransition { from: string; to: string; who: string; effect: string; }
export interface Lifecycle {
  key: string; entity: string; link: string; summary: string; enforced: boolean;
  statuses: LifecycleStatus[]; transitions: LifecycleTransition[]; rules: string[]; total: number;
}

export const STAGE_CLASS: Record<LifecycleStatus['stage'], string> = {
  start: 'bg-slate-100 text-slate-700 border-slate-200',
  active: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  waiting: 'bg-amber-50 text-amber-800 border-amber-200',
  done: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  stopped: 'bg-red-50 text-red-700 border-red-200'
};

/** The status lifecycles the app enforces (defined in code; read-only). */
@Injectable({ providedIn: 'root' })
export class LifecyclesService {
  private http = inject(HttpClient);
  list(): Promise<Lifecycle[]> { return firstValueFrom(this.http.get<Lifecycle[]>(`${environment.apiUrl}/admin/lifecycles`)); }
}
