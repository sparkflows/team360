import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

const API = `${environment.apiUrl}/company`;

export interface Person { id: string; name: string; }
/** A user, or only a name when the person has no account. */
export interface PersonRef { id: string | null; name: string | null; }
export interface PlanArea { id: string; name: string; ownerId: string | null; ownerName: string | null; position: number; }
export interface PlanItem {
  id: string; code: string; title: string; status: string; priority: string; assigneeId: string | null; assigneeName: string | null; team: string[];
  projectCode: string; projectName: string; areaId: string | null; areaName: string | null; dueDate: string | null; completedOn: string | null;
  planWeek: string | null; weeksCarried: number;
}
export interface Plan { week: string; currentWeek: string; areas: PlanArea[]; items: PlanItem[]; }

export type Health = 'Green' | 'Yellow' | 'Red';
export type ProjectKind = 'POC' | 'Customer' | 'Internal';
export interface Tracking {
  kind: ProjectKind | null; region: string | null; managerId: string | null; managerName: string | null; leadId: string | null; leadName: string | null;
  reviewerId: string | null; reviewerName: string | null; health: Health | null; nextStep: string | null; closed: boolean | null;
  updatedAt?: string | null; updatedByName?: string | null;
}
export interface ProjectRow {
  id: string; code: string; name: string; endDate: string | null; tracking: Tracking; open: number; late: number; blocked: number;
  /** flagged: needs attention. misleading: marked Green (or nothing) although there are warnings. */
  warnings: string[]; flagged: boolean; misleading: boolean;
}

export type Unit = 'day' | 'week' | 'month';
export interface RecurringJob {
  id?: string; title: string; areaId: string | null; ownerId: string | null; ownerName: string | null; backupId: string | null; backupName: string | null;
  everyCount: number; everyUnit: Unit; link: string | null; note: string | null; active: boolean; startsOn: string | null;
  lastRunOn?: string | null; lastOk?: boolean | null;
}
export interface JobView { job: RecurringJob; areaName: string | null; nextDue: string; state: 'Missed' | 'Due today' | 'OK' | 'Paused'; daysLate: number; mine: boolean; }
export interface JobRun { id: string; date: string; ok: boolean; note: string | null; byName: string | null; at: string; }

export interface Overview {
  today: string; week: string; late: PlanItem[]; blocked: PlanItem[]; dueThisWeek: PlanItem[]; doneThisWeek: number; doneLastWeek: PlanItem[];
  projects: ProjectRow[]; projectCount: number; missedJobs: JobView[]; jobCount: number;
  areas: { id: string; name: string; ownerName: string | null; open: number; late: number; blocked: number; doneThisWeek: number }[];
}

export interface ImportBody {
  projects: { name: string; description: string | null; endDate: string | null; tracking: Tracking }[];
  items: { title: string; area: string; projectName: string | null; people: string[]; dueDate: string | null; status: string; description: string | null; week: string }[];
  jobs: { area: string | null; job: RecurringJob }[];
}
export interface Imported { projects: number; projectsUpdated: number; items: number; jobs: number; skipped: string[]; }

/** The company tracker: overview, weekly plan, projects, regular jobs and the import from Excel. */
@Injectable({ providedIn: 'root' })
export class CompanyService {
  private http = inject(HttpClient);

  overview() { return firstValueFrom(this.http.get<Overview>(`${API}/overview`)); }
  /** Emails the weekly summary to the signed-in user; answers with their address. */
  emailSummary() { return firstValueFrom(this.http.post<{ to: string }>(`${API}/summary-email`, {})); }
  people() { return firstValueFrom(this.http.get<Person[]>(`${API}/people`)); }

  areas() { return firstValueFrom(this.http.get<PlanArea[]>(`${API}/areas`)); }
  saveArea(id: string | null, name: string, ownerId: string | null) {
    const body = { name, ownerId };
    return firstValueFrom(id ? this.http.put<PlanArea>(`${API}/areas/${id}`, body) : this.http.post<PlanArea>(`${API}/areas`, body));
  }
  deleteArea(id: string) { return firstValueFrom(this.http.delete<void>(`${API}/areas/${id}`)); }

  plan(week: string | null) { return firstValueFrom(this.http.get<Plan>(`${API}/plan`, { params: week ? { week } : {} })); }
  add(item: { title: string; areaId: string; assigneeId: string | null; dueDate: string | null; week: string }) { return firstValueFrom(this.http.post<PlanItem>(`${API}/plan`, item)); }
  /** Puts an existing work item (id or code) in the plan, or moves it to another area. */
  put(item: string, areaId: string, week: string) { return firstValueFrom(this.http.put<PlanItem>(`${API}/plan/${encodeURIComponent(item)}`, { areaId, week })); }
  takeOut(itemId: string) { return firstValueFrom(this.http.delete<void>(`${API}/plan/${itemId}`)); }
  setStatus(code: string, status: string) { return firstValueFrom(this.http.patch(`${environment.apiUrl}/work-items/${encodeURIComponent(code)}/status`, { status })); }

  projects(closed: boolean) { return firstValueFrom(this.http.get<ProjectRow[]>(`${API}/projects`, { params: { closed } })); }
  track(projectId: string, t: Tracking) { return firstValueFrom(this.http.put<ProjectRow>(`${API}/projects/${projectId}`, t)); }

  jobs(mine: boolean) { return firstValueFrom(this.http.get<JobView[]>(`${API}/jobs`, { params: { mine } })); }
  saveJob(id: string | null, job: RecurringJob) { return firstValueFrom(id ? this.http.put<RecurringJob>(`${API}/jobs/${id}`, job) : this.http.post<RecurringJob>(`${API}/jobs`, job)); }
  deleteJob(id: string) { return firstValueFrom(this.http.delete<void>(`${API}/jobs/${id}`)); }
  runs(id: string) { return firstValueFrom(this.http.get<JobRun[]>(`${API}/jobs/${id}/runs`)); }
  done(id: string, ok: boolean, note: string | null, date: string | null) { return firstValueFrom(this.http.post<RecurringJob>(`${API}/jobs/${id}/runs`, { ok, note, date })); }
  undo(id: string, runId: string) { return firstValueFrom(this.http.delete<RecurringJob>(`${API}/jobs/${id}/runs/${runId}`)); }

  importAll(body: ImportBody) { return firstValueFrom(this.http.post<Imported>(`${API}/import`, body)); }
}

export function errorText(e: unknown, fallback: string): string {
  const m = (e as HttpErrorResponse)?.error?.message;
  return typeof m === 'string' && m ? m : fallback;
}

export function every(j: Pick<RecurringJob, 'everyCount' | 'everyUnit'>): string {
  if (j.everyCount === 1) return { day: 'Daily', week: 'Weekly', month: 'Monthly' }[j.everyUnit];
  return `Every ${j.everyCount} ${j.everyUnit}s`;
}

export const healthClass = (h: string | null | undefined) => h === 'Green' ? 'green' : h === 'Yellow' ? 'yellow' : h === 'Red' ? 'red' : 'none';
